import { NextRequest, NextResponse } from 'next/server';
import { prisma, ensureSqlitePragmas } from '@/lib/prisma';
import {
  isAdminRequest,
  isInternalDaemonRequest,
  requireAdmin,
} from '@/lib/admin-auth';
import { daemonHeaders } from '@/lib/daemon';

export const dynamic = 'force-dynamic';

const DAEMON_URL = process.env.DAEMON_URL || 'http://127.0.0.1:4000';
const DEFAULT_REPORT_TIMEZONE = 'Asia/Manila';
const DRAWER_FLOAT_KEY = 'cash_box_float';

function resolveReportTimeZone(): string {
  const candidate = (process.env.EOD_REPORT_TIMEZONE || process.env.TZ || DEFAULT_REPORT_TIMEZONE).trim();
  if (!candidate) return DEFAULT_REPORT_TIMEZONE;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: candidate });
    return candidate;
  } catch {
    return DEFAULT_REPORT_TIMEZONE;
  }
}

function getZonedDateParts(date: Date, timeZone: string) {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const parts = formatter.formatToParts(date);
  const pick = (type: string) => parseInt(parts.find((p) => p.type === type)?.value || '0', 10) || 0;
  const year = pick('year');
  const month = pick('month');
  const day = pick('day');
  const rawHour = pick('hour');
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = pick('minute');
  const second = pick('second');
  const pad2 = (n: number) => String(n).padStart(2, '0');
  return {
    year,
    month,
    day,
    hour,
    minute,
    second,
    dateStr: `${year}-${pad2(month)}-${pad2(day)}`,
  };
}

function shiftDateStr(dateStr: string, deltaDays: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!match) return dateStr;
  const shifted = new Date(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12, 0, 0) + deltaDays * 86_400_000
  );
  const pad2 = (n: number) => String(n).padStart(2, '0');
  return `${shifted.getUTCFullYear()}-${pad2(shifted.getUTCMonth() + 1)}-${pad2(shifted.getUTCDate())}`;
}

function getZonedMidnightUtc(dateStr: string, timeZone: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!match) return new Date();
  const targetWallUtc = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 0, 0, 0);

  let guess = targetWallUtc;
  for (let i = 0; i < 2; i++) {
    const p = getZonedDateParts(new Date(guess), timeZone);
    const observedWallUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    const diff = observedWallUtc - targetWallUtc;
    if (diff === 0) break;
    guess -= diff;
  }
  return new Date(guess);
}

export async function GET(request: NextRequest) {
  const isAdmin = await isAdminRequest(request);
  const isDaemon = isInternalDaemonRequest(request);

  if (!isAdmin && !isDaemon) {
    return NextResponse.json(
      { success: false, error: 'Unauthorized' },
      { status: 401 }
    );
  }

  await ensureSqlitePragmas();

  try {
    const timeZone = resolveReportTimeZone();
    const now = new Date();
    const todayStr = getZonedDateParts(now, timeZone).dateStr;

    const rawDate = request.nextUrl.searchParams.get('date')?.trim() || '';
    const period = request.nextUrl.searchParams.get('period')?.trim().toLowerCase() || '';

    let targetDateStr = todayStr;
    if (rawDate) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) {
        return NextResponse.json(
          { success: false, error: 'Invalid date format. Expected YYYY-MM-DD.' },
          { status: 400 }
        );
      }
      targetDateStr = rawDate;
    } else if (period === 'yesterday') {
      targetDateStr = shiftDateStr(todayStr, -1);
    }

    const nextDateStr = shiftDateStr(targetDateStr, 1);
    const startUtc = getZonedMidnightUtc(targetDateStr, timeZone);
    const endUtc = getZonedMidnightUtc(nextDateStr, timeZone);

    const [
      totalAgg,
      coinAgg,
      voucherAgg,
      dayMacs,
      lastCollectionRaw,
      floatSetting,
      activeSessions,
    ] = await Promise.all([
      prisma.sale.aggregate({
        where: { createdAt: { gte: startUtc, lt: endUtc } },
        _sum: { amount: true },
        _count: { id: true },
      }),
      prisma.sale.aggregate({
        where: { source: 'COIN', createdAt: { gte: startUtc, lt: endUtc } },
        _sum: { amount: true },
        _count: { id: true },
      }),
      prisma.sale.aggregate({
        where: { source: 'VOUCHER', createdAt: { gte: startUtc, lt: endUtc } },
        _sum: { amount: true },
        _count: { id: true },
      }),
      prisma.sale.findMany({
        where: {
          macAddress: { not: null },
          createdAt: { gte: startUtc, lt: endUtc },
        },
        select: { macAddress: true },
        distinct: ['macAddress'],
      }),
      prisma.cashCollection.findFirst({
        orderBy: { createdAt: 'desc' },
      }),
      prisma.setting.findUnique({
        where: { key: DRAWER_FLOAT_KEY },
      }),
      prisma.session.count({
        where: {
          isActive: true,
          endTime: { gt: now },
        },
      }),
    ]);

    const parsedFloat = floatSetting ? parseFloat(floatSetting.value) : 0;
    const drawerFloat = Number.isFinite(parsedFloat) && parsedFloat > 0 ? parsedFloat : 0;
    const lastCollectedAt = lastCollectionRaw?.createdAt || new Date(0);

    const uncollectedSalesAgg = await prisma.sale.aggregate({
      where: {
        source: 'COIN',
        createdAt: { gt: lastCollectedAt },
      },
      _sum: { amount: true },
    });

    const uncollectedCashBox = Number(
      ((uncollectedSalesAgg._sum.amount || 0) + drawerFloat).toFixed(2)
    );

    const uniqueMacSet = new Set<string>();
    for (const row of dayMacs) {
      if (row.macAddress) uniqueMacSet.add(row.macAddress.toLowerCase());
    }

    return NextResponse.json({
      success: true,
      report: {
        date: targetDateStr,
        totalRevenue: Number((totalAgg._sum.amount || 0).toFixed(2)),
        totalTransactions: totalAgg._count.id || 0,
        coinRevenue: Number((coinAgg._sum.amount || 0).toFixed(2)),
        coinTransactions: coinAgg._count.id || 0,
        voucherRevenue: Number((voucherAgg._sum.amount || 0).toFixed(2)),
        voucherTransactions: voucherAgg._count.id || 0,
        uniqueCustomers: uniqueMacSet.size,
        uncollectedCashBox,
        activeSessions,
        source: 'database' as const,
      },
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to generate EOD sales report';
    return NextResponse.json(
      { success: false, message },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  const unauthorized = await requireAdmin(request);
  if (unauthorized) return unauthorized;

  try {
    const body = await request.json().catch(() => ({}));
    const payload: { period?: 'today' | 'yesterday'; date?: string } = {};
    if (body?.period === 'yesterday' || body?.period === 'today') {
      payload.period = body.period;
    }
    if (typeof body?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.date.trim())) {
      payload.date = body.date.trim();
    }

    const res = await fetch(`${DAEMON_URL}/api/telegram/eod-report`, {
      method: 'POST',
      headers: daemonHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(6000),
    });
    const data = await res.json().catch(() => ({}));
    return NextResponse.json(data, { status: res.status });
  } catch {
    return NextResponse.json(
      { success: false, message: 'Hardware daemon unreachable. Ensure daemon is running on port 4000.' },
      { status: 503 }
    );
  }
}
