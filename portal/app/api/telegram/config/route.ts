import { NextRequest, NextResponse } from 'next/server';
import { prisma, ensureSqlitePragmas } from '@/lib/prisma';
import {
  isAdminRequest,
  isInternalDaemonRequest,
  requireAdmin,
  maskSecret,
  isBlankOrMaskedSecret,
} from '@/lib/admin-auth';
import { daemonHeaders } from '@/lib/daemon';

export const dynamic = 'force-dynamic';

const DAEMON_URL = process.env.DAEMON_URL || 'http://127.0.0.1:4000';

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
    const [tokenSetting, chatSetting, locationSetting, eodSetting] = await Promise.all([
      prisma.setting.findUnique({ where: { key: 'telegram_bot_token' } }),
      prisma.setting.findUnique({ where: { key: 'telegram_admin_chat_id' } }),
      prisma.setting.findUnique({ where: { key: 'telegram_location_name' } }),
      prisma.setting.findUnique({ where: { key: 'telegram_eod_report_enabled' } }),
    ]);

    const token = tokenSetting?.value || '';
    const adminChatId = chatSetting?.value || '';
    const locationName = locationSetting?.value || '';
    const eodReportEnabled = eodSetting ? eodSetting.value !== 'false' : true;

    // Check daemon status
    let daemonStatus: Record<string, unknown> | null = null;
    let daemonOnline = false;
    try {
      const daemonRes = await fetch(`${DAEMON_URL}/api/telegram/status`, {
        headers: daemonHeaders(),
        cache: 'no-store',
        signal: AbortSignal.timeout(1500),
      });
      if (daemonRes.ok) {
        const dData = await daemonRes.json();
        daemonStatus = dData.status || null;
        daemonOnline = true;
      }
    } catch {}

    return NextResponse.json({
      success: true,
      token: isDaemon ? token : '',
      adminChatId,
      locationName,
      eodReportEnabled,
      hasToken: Boolean(token),
      tokenMasked: maskSecret(token),
      daemonOnline,
      isPolling: Boolean(daemonStatus?.isPolling),
      lastEodReportDate: typeof daemonStatus?.lastEodReportDate === 'string' ? daemonStatus.lastEodReportDate : null,
      nextEodReportAt: typeof daemonStatus?.nextEodReportAt === 'string' ? daemonStatus.nextEodReportAt : null,
      reportTimeZone: typeof daemonStatus?.reportTimeZone === 'string' ? daemonStatus.reportTimeZone : 'Asia/Manila',
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, message: error.message || 'Failed to fetch Telegram config' },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  const unauthorized = await requireAdmin(request);
  if (unauthorized) return unauthorized;

  await ensureSqlitePragmas();

  try {
    const body = await request.json().catch(() => ({}));
    const rawToken = typeof body.token === 'string' ? body.token.trim() : '';
    const adminChatId = typeof body.adminChatId === 'string' ? body.adminChatId.trim() : '';
    const hasLocationField = typeof body.locationName === 'string';
    const locationName = hasLocationField
      ? body.locationName.replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 64)
      : undefined;
    const hasEodField = typeof body.eodReportEnabled === 'boolean';
    const eodReportEnabled = hasEodField ? Boolean(body.eodReportEnabled) : undefined;

    let effectiveToken = '';
    if (body.clearToken === true || body.clear_telegram_token === true) {
      effectiveToken = '';
      await prisma.setting.upsert({
        where: { key: 'telegram_bot_token' },
        update: { value: '' },
        create: { key: 'telegram_bot_token', value: '' },
      });
    } else if (!isBlankOrMaskedSecret(rawToken)) {
      effectiveToken = rawToken;
      await prisma.setting.upsert({
        where: { key: 'telegram_bot_token' },
        update: { value: effectiveToken },
        create: { key: 'telegram_bot_token', value: effectiveToken },
      });
    } else {
      const existing = await prisma.setting.findUnique({ where: { key: 'telegram_bot_token' } });
      effectiveToken = existing?.value || '';
    }

    await prisma.setting.upsert({
      where: { key: 'telegram_admin_chat_id' },
      update: { value: adminChatId },
      create: { key: 'telegram_admin_chat_id', value: adminChatId },
    });

    let effectiveLocationName = locationName;
    if (hasLocationField) {
      await prisma.setting.upsert({
        where: { key: 'telegram_location_name' },
        update: { value: locationName || '' },
        create: { key: 'telegram_location_name', value: locationName || '' },
      });
    } else {
      const existingLoc = await prisma.setting.findUnique({ where: { key: 'telegram_location_name' } });
      effectiveLocationName = existingLoc?.value || '';
    }

    let effectiveEodEnabled = eodReportEnabled;
    if (hasEodField) {
      await prisma.setting.upsert({
        where: { key: 'telegram_eod_report_enabled' },
        update: { value: eodReportEnabled ? 'true' : 'false' },
        create: { key: 'telegram_eod_report_enabled', value: eodReportEnabled ? 'true' : 'false' },
      });
    } else {
      const existingEod = await prisma.setting.findUnique({ where: { key: 'telegram_eod_report_enabled' } });
      effectiveEodEnabled = existingEod ? existingEod.value !== 'false' : true;
    }

    // Notify daemon of live hot-reload
    let daemonNotified = false;
    try {
      const daemonRes = await fetch(`${DAEMON_URL}/api/telegram/config`, {
        method: 'POST',
        headers: daemonHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          token: effectiveToken,
          adminChatId,
          locationName: effectiveLocationName,
          eodReportEnabled: effectiveEodEnabled,
        }),
        signal: AbortSignal.timeout(2000),
      });
      if (daemonRes.ok) {
        daemonNotified = true;
      }
    } catch (daemonErr) {
      console.warn('[TELEGRAM] Daemon hot-reload unreachable:', daemonErr);
    }

    return NextResponse.json({
      success: true,
      hasToken: Boolean(effectiveToken),
      tokenMasked: maskSecret(effectiveToken),
      locationName: effectiveLocationName || '',
      eodReportEnabled: effectiveEodEnabled,
      message: 'Telegram configuration saved successfully.',
      daemonNotified,
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, message: error.message || 'Failed to save Telegram credentials' },
      { status: 500 }
    );
  }
}
