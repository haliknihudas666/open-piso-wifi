import { NextRequest, NextResponse } from 'next/server';
import { prisma, ensureSqlitePragmas } from '@/lib/prisma';
import { getMacFromIp } from '@/lib/arp';
import { getTrustedClientIp } from '@/lib/client-ip';
import { authorizeClientMac, deauthorizeClientMac } from '@/lib/daemon';
import {
  computePauseMetrics,
  computeResumePauseUsedSeconds,
  loadPausePolicy,
  settlePausedSessionInDb,
} from '@/lib/pause-policy';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  await ensureSqlitePragmas();

  const ip = getTrustedClientIp(request);
  const macAddress = await getMacFromIp(ip);
  if (!macAddress) {
    return NextResponse.json({ error: 'Could not resolve device MAC address' }, { status: 400 });
  }

  try {
    const body = await request.json().catch(() => ({}));
    const { action } = body;

    const pausePolicy = await loadPausePolicy();

    if (action === 'pause') {
      if (!pausePolicy.allowPauseTime) {
        return NextResponse.json(
          { error: 'Pausing session time is currently disabled by the administrator.' },
          { status: 403 }
        );
      }

      // Find active unpaused session
      const now = new Date();
      const session = await prisma.session.findFirst({
        where: {
          macAddress,
          isActive: true,
          isPaused: false,
          endTime: { gt: now },
        },
        orderBy: { endTime: 'desc' },
      });

      if (!session) {
        return NextResponse.json({ error: 'No active session found to pause.' }, { status: 404 });
      }

      const remainingSeconds = Math.max(0, Math.floor((session.endTime.getTime() - now.getTime()) / 1000));
      if (remainingSeconds <= 10) {
        return NextResponse.json({ error: 'Session has less than 10 seconds remaining and cannot be paused.' }, { status: 400 });
      }

      const metrics = computePauseMetrics(session, pausePolicy, now);
      if (pausePolicy.maxPauseSeconds > 0 && (metrics.remainingPauseBudgetSeconds ?? 0) <= 0) {
        return NextResponse.json(
          {
            error: 'You have reached the maximum pause time allowed for this session. Insert coins to reset your pause limit.',
            code: 'PAUSE_LIMIT_REACHED',
          },
          { status: 403 }
        );
      }

      const updatedSession = await prisma.session.update({
        where: { id: session.id },
        data: {
          isPaused: true,
          pausedRemainingSeconds: remainingSeconds,
          pausedAt: now,
        },
      });

      await deauthorizeClientMac(macAddress);

      const postMetrics = computePauseMetrics(updatedSession, pausePolicy, now);

      return NextResponse.json({
        success: true,
        isPaused: true,
        pausedRemainingSeconds: remainingSeconds,
        pausedAt: updatedSession.pausedAt?.toISOString() ?? now.toISOString(),
        pauseExpiresAt: postMetrics.pauseExpiresAt ? postMetrics.pauseExpiresAt.toISOString() : null,
        pauseRemainingBudgetSeconds: postMetrics.remainingPauseBudgetSeconds,
        maxPauseMinutes: pausePolicy.maxPauseMinutes,
        pauseLimitAction: pausePolicy.pauseLimitAction,
        message: 'Time paused successfully. Reconnect and click Resume Time when you return.',
      });
    }

    if (action === 'resume') {
      const pausedSession = await prisma.session.findFirst({
        where: {
          macAddress,
          isActive: true,
          isPaused: true,
        },
        orderBy: { updatedAt: 'desc' },
      });

      if (!pausedSession) {
        return NextResponse.json({ error: 'No paused session found.' }, { status: 404 });
      }

      const now = new Date();
      const settlement = await settlePausedSessionInDb(pausedSession, pausePolicy, now, {
        syncRouter: true,
        clientIp: ip,
      });

      if (settlement.outcome === 'expired') {
        return NextResponse.json(
          {
            error: 'Your pause limit has expired and the paused session has ended. Please insert coins to reconnect.',
            code: 'PAUSE_EXPIRED',
          },
          { status: 410 }
        );
      }

      if (settlement.outcome === 'auto_resumed') {
        return NextResponse.json({
          success: true,
          isAuthenticated: true,
          remainingSeconds: settlement.remainingSeconds,
          message: 'Your pause limit was reached and your session has resumed.',
        });
      }

      if (pausedSession.pausedRemainingSeconds <= 0) {
        return NextResponse.json({ error: 'No paused session found.' }, { status: 404 });
      }

      const newEndTime = new Date(now.getTime() + pausedSession.pausedRemainingSeconds * 1000);
      const remainingMinutes = Math.max(1, Math.ceil(pausedSession.pausedRemainingSeconds / 60));
      const newPauseUsedSeconds = computeResumePauseUsedSeconds(pausedSession, now);

      await prisma.session.update({
        where: { id: pausedSession.id },
        data: {
          isPaused: false,
          startTime: now,
          endTime: newEndTime,
          pausedRemainingSeconds: 0,
          pausedAt: null,
          pauseUsedSeconds: newPauseUsedSeconds,
        },
      });

      await authorizeClientMac(macAddress, remainingMinutes, ip, {
        amount: 0,
        isNewSession: false,
        notify: false,
      });

      return NextResponse.json({
        success: true,
        isAuthenticated: true,
        remainingSeconds: pausedSession.pausedRemainingSeconds,
        message: 'Welcome back! Your time has resumed.',
      });
    }

    return NextResponse.json({ error: 'Invalid action. Must be "pause" or "resume".' }, { status: 400 });
  } catch (error: any) {
    return NextResponse.json({ error: error.message || 'Pause/resume operation failed' }, { status: 500 });
  }
}
