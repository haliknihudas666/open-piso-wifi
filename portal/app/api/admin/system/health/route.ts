import { NextRequest, NextResponse } from 'next/server';
import { exec } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import os from 'node:os';
import { getRouterTelemetry, daemonHeaders } from '@/lib/daemon';
import { requireAdmin } from '@/lib/admin-auth';
import { prisma } from '@/lib/prisma';

const execAsync = promisify(exec);
export const dynamic = 'force-dynamic';

const DAEMON_URL = process.env.DAEMON_URL || 'http://127.0.0.1:4000';

export async function GET(request: NextRequest) {
  const unauthorized = await requireAdmin(request);
  if (unauthorized) return unauthorized;

  // 1. Host SBC Board Model & CPU Temperature
  let boardModel = '';
  try {
    for (const p of ['/proc/device-tree/model', '/sys/firmware/devicetree/base/model']) {
      if (fs.existsSync(/*turbopackIgnore: true*/ p)) {
        boardModel = fs.readFileSync(/*turbopackIgnore: true*/ p, 'utf-8').replace(/\0/g, '').trim();
        if (boardModel) break;
      }
    }
  } catch {}

  let cpuTempC = 42.5;
  try {
    if (fs.existsSync('/sys/class/thermal/thermal_zone0/temp')) {
      const raw = fs.readFileSync('/sys/class/thermal/thermal_zone0/temp', 'utf-8');
      cpuTempC = Math.round((parseInt(raw.trim(), 10) / 1000) * 10) / 10;
    } else {
      const { stdout } = await execAsync('vcgencmd measure_temp');
      const match = stdout.match(/temp=([0-9.]+)'C/);
      if (match && match[1]) {
        cpuTempC = parseFloat(match[1]);
      }
    }
  } catch {}

  // 2. Host SBC Memory Usage
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const usedMem = totalMem - freeMem;
  const memUsagePercent = Math.round((usedMem / totalMem) * 100);

  // 3. Disk Space Usage
  let diskTotalGb = 32;
  let diskUsedGb = 4.2;
  let diskPercent = 14;
  try {
    const { stdout } = await execAsync('df -k /');
    const lines = stdout.trim().split('\n');
    if (lines.length >= 2) {
      const parts = lines[1].trim().split(/\s+/);
      const totalKb = parseInt(parts[1], 10);
      const usedKb = parseInt(parts[2], 10);
      diskTotalGb = Math.round((totalKb / (1024 * 1024)) * 10) / 10;
      diskUsedGb = Math.round((usedKb / (1024 * 1024)) * 10) / 10;
      diskPercent = Math.round((usedKb / totalKb) * 100);
    }
  } catch {}

  // 4. Load Average & Uptime
  const loadAvg = os.loadavg().map((n) => Math.round(n * 100) / 100).join(', ');
  const rpiUptimeSeconds = Math.floor(os.uptime());

  // 5. Gateway Capabilities & Router Telemetry
  let gatewayType: 'openwrt_ssh' | 'local_linux' | 'simulation' = 'openwrt_ssh';
  try {
    const capRes = await fetch(`${DAEMON_URL}/api/gateway/capabilities`, {
      headers: daemonHeaders(),
      cache: 'no-store',
      signal: AbortSignal.timeout(1500),
    });
    if (capRes.ok) {
      const cap = await capRes.json();
      if (cap?.gatewayType) gatewayType = cap.gatewayType;
    }
  } catch {}

  let routerIp = process.env.ROUTER_IP || '192.168.1.1';
  let lanIface = process.env.LAN_IFACE || 'eth1';
  let wanIface = process.env.WAN_IFACE || 'eth0';
  try {
    const rows = await prisma.setting.findMany({
      where: { key: { in: ['router_ip', 'router_mode', 'lan_iface', 'wan_iface'] } },
    });
    const sMap = new Map(rows.map((r) => [r.key, r.value]));
    if (sMap.get('router_ip')) routerIp = sMap.get('router_ip')!;
    if (sMap.get('lan_iface')) lanIface = sMap.get('lan_iface')!;
    if (sMap.get('wan_iface')) wanIface = sMap.get('wan_iface')!;
    const mode = sMap.get('router_mode') || process.env.ROUTER_MODE;
    if (mode === 'local_linux' || mode === 'local') {
      gatewayType = 'local_linux';
    }
  } catch {}

  let routerStats = {
    uptimeSeconds: 0,
    loadAvg: '0.00, 0.00, 0.00',
    memTotalMb: 128,
    memFreeMb: 64,
    clients2g: 0,
    clients5g: 0,
    totalClients: 0,
    dhcpLeasesCount: 0,
  };

  try {
    routerStats = await getRouterTelemetry();
  } catch {}

  return NextResponse.json({
    gatewayType,
    routerIp,
    lanIface,
    wanIface,
    rpi: {
      boardModel: boardModel || `${os.type()} ${os.arch()}`,
      cpuTempC,
      memTotalMb: Math.round(totalMem / (1024 * 1024)),
      memUsedMb: Math.round(usedMem / (1024 * 1024)),
      memUsagePercent,
      diskTotalGb,
      diskUsedGb,
      diskPercent,
      loadAvg,
      uptimeSeconds: rpiUptimeSeconds,
      platform: `${os.type()} ${os.arch()}`,
    },
    router: routerStats,
  });
}
