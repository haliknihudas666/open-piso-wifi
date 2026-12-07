import { prisma } from './prisma';
import { authorizeClientMac, deauthorizeClientMac } from './daemon';
import {
  PausePolicy,
  PauseSessionLike,
  PauseMetrics,
  parsePausePolicyFromMap,
  evaluatePausedSessionSettlement,
  computePauseMetrics,
} from './pause-policy-core';

export * from './pause-policy-core';

export async function loadPausePolicy(): Promise<PausePolicy> {
  const rows = await prisma.setting.findMany({
    where: {
      key: {
        in: ['allow_pause_time', 'max_pause_minutes', 'pause_limit_action'],
      },
    },
  });
  const map = new Map(rows.map((r) => [r.key, r.value]));
  return parsePausePolicyFromMap(map);
}

export async function settlePausedSessionInDb<T extends PauseSessionLike>(
  session: T,
  policy: PausePolicy,
  now: Date = new Date(),
  options?: { syncRouter?: boolean; clientIp?: string | null }
): Promise<
  | { outcome: 'still_paused'; session: T; metrics: PauseMetrics }
  | {
      outcome: 'expired';
      session: T;
      reason: 'pause_limit_forfeit' | 'pause_limit_auto_resumed_then_expired';
    }
  | { outcome: 'auto_resumed'; session: T; remainingSeconds: number }
> {
  const decision = evaluatePausedSessionSettlement(session, policy, now);
  const syncRouter = options?.syncRouter !== false;

  if (decision.status === 'not_paused') {
    return {
      outcome: 'still_paused',
      session,
      metrics: computePauseMetrics(session, policy, now),
    };
  }

  if (decision.status === 'still_paused') {
    return {
      outcome: 'still_paused',
      session,
      metrics: decision.metrics,
    };
  }

  if (decision.status === 'expired') {
    const updated = (await prisma.session.update({
      where: { id: session.id },
      data: {
        isActive: false,
        isPaused: false,
        pausedRemainingSeconds: 0,
        pausedAt: null,
        pauseUsedSeconds: decision.pauseUsedSeconds,
        endTime: decision.newEndTime,
      },
    })) as unknown as T;

    if (syncRouter) {
      deauthorizeClientMac(session.macAddress).catch((err) => {
        console.warn('[PAUSE LIMIT EXPIRED] Notice deauthorizing client MAC:', err);
      });
    }

    console.log(
      `[PAUSE LIMIT EXPIRED] Session ${session.id} (${session.macAddress}) ended (${decision.reason}).`
    );

    return {
      outcome: 'expired',
      session: updated,
      reason: decision.reason,
    };
  }

  // Auto-resumed after reaching pause limit
  const updated = (await prisma.session.update({
    where: { id: session.id },
    data: {
      isPaused: false,
      pausedRemainingSeconds: 0,
      pausedAt: null,
      pauseUsedSeconds: decision.pauseUsedSeconds,
      startTime: decision.newStartTime,
      endTime: decision.newEndTime,
    },
  })) as unknown as T;

  if (syncRouter) {
    const remainingMinutes = Math.max(1, Math.ceil(decision.remainingSeconds / 60));
    authorizeClientMac(
      session.macAddress,
      remainingMinutes,
      options?.clientIp ?? session.ipAddress ?? undefined,
      { amount: 0, isNewSession: false, notify: false }
    ).catch((err) => {
      console.warn('[PAUSE LIMIT AUTO-RESUME] Notice authorizing client MAC:', err);
    });
  }

  console.log(
    `[PAUSE LIMIT AUTO-RESUME] Session ${session.id} (${session.macAddress}) auto-resumed with ${decision.remainingSeconds}s remaining.`
  );

  return {
    outcome: 'auto_resumed',
    session: updated,
    remainingSeconds: decision.remainingSeconds,
  };
}
