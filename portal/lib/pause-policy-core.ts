export type PauseLimitAction = 'auto_resume' | 'expire';

export const MAX_PAUSE_MINUTES_CAP = 43200; // 30 days
export const PRESET_MAX_PAUSE_OPTIONS = [
  '0',
  '15',
  '30',
  '60',
  '120',
  '240',
  '360',
  '720',
  '1440',
] as const;

export interface PausePolicy {
  allowPauseTime: boolean;
  maxPauseMinutes: number;
  maxPauseSeconds: number;
  pauseLimitAction: PauseLimitAction;
}

export interface PauseSessionLike {
  id: string;
  macAddress: string;
  ipAddress?: string | null;
  isActive: boolean;
  isPaused: boolean;
  pausedRemainingSeconds: number;
  pausedAt?: Date | null;
  pauseUsedSeconds?: number | null;
  startTime: Date;
  endTime: Date;
  updatedAt: Date;
}

export interface PauseMetrics {
  maxPauseSeconds: number;
  pauseLimitAction: PauseLimitAction;
  pauseUsedSeconds: number;
  remainingPauseBudgetSeconds: number | null;
  pauseExpiresAt: Date | null;
  isPauseLimitReached: boolean;
  canPauseNow: boolean;
}

export type PausedSessionSettlement =
  | { status: 'not_paused' }
  | { status: 'still_paused'; metrics: PauseMetrics }
  | {
      status: 'expired';
      reason: 'pause_limit_forfeit' | 'pause_limit_auto_resumed_then_expired';
      newEndTime: Date;
      pauseUsedSeconds: number;
    }
  | {
      status: 'auto_resumed';
      newStartTime: Date;
      newEndTime: Date;
      remainingSeconds: number;
      pauseUsedSeconds: number;
    };

export function parseMaxPauseMinutes(raw: unknown): number {
  if (raw === undefined || raw === null || raw === '') return 0;
  const parsed = Number.parseInt(String(raw).trim(), 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return 0;
  return Math.min(parsed, MAX_PAUSE_MINUTES_CAP);
}

export function parsePauseLimitAction(raw: unknown): PauseLimitAction {
  return raw === 'expire' ? 'expire' : 'auto_resume';
}

export function parsePausePolicyFromMap(
  settings: Map<string, string> | Record<string, string | undefined>
): PausePolicy {
  const getVal = (key: string): string | undefined =>
    settings instanceof Map ? settings.get(key) : settings[key];

  const allowPauseTime = getVal('allow_pause_time') !== 'false';
  const maxPauseMinutes = parseMaxPauseMinutes(getVal('max_pause_minutes'));
  const pauseLimitAction = parsePauseLimitAction(getVal('pause_limit_action'));

  return {
    allowPauseTime,
    maxPauseMinutes,
    maxPauseSeconds: maxPauseMinutes * 60,
    pauseLimitAction,
  };
}

export function getPauseStartTime(
  session: Pick<PauseSessionLike, 'pausedAt' | 'updatedAt'>
): Date {
  return session.pausedAt ?? session.updatedAt;
}

export function computeResumePauseUsedSeconds(
  session: Pick<PauseSessionLike, 'pausedAt' | 'updatedAt' | 'pauseUsedSeconds'>,
  now: Date = new Date()
): number {
  const baseUsed = Math.max(0, session.pauseUsedSeconds ?? 0);
  const pauseStartMs = getPauseStartTime(session).getTime();
  const elapsedSeconds = Math.max(0, Math.floor((now.getTime() - pauseStartMs) / 1000));
  return baseUsed + elapsedSeconds;
}

export function computePauseMetrics(
  session: PauseSessionLike,
  policy: PausePolicy,
  now: Date = new Date()
): PauseMetrics {
  const baseUsed = Math.max(0, session.pauseUsedSeconds ?? 0);
  const nowMs = now.getTime();

  if (!session.isPaused) {
    const remainingPauseBudgetSeconds =
      policy.maxPauseSeconds > 0 ? Math.max(0, policy.maxPauseSeconds - baseUsed) : null;
    const canPauseNow =
      policy.allowPauseTime &&
      (policy.maxPauseSeconds === 0 || (remainingPauseBudgetSeconds ?? 0) > 0);

    return {
      maxPauseSeconds: policy.maxPauseSeconds,
      pauseLimitAction: policy.pauseLimitAction,
      pauseUsedSeconds: baseUsed,
      remainingPauseBudgetSeconds,
      pauseExpiresAt: null,
      isPauseLimitReached: false,
      canPauseNow,
    };
  }

  const pauseStartMs = getPauseStartTime(session).getTime();
  const elapsedCurrent = Math.max(0, Math.floor((nowMs - pauseStartMs) / 1000));
  const pauseUsedSeconds = baseUsed + elapsedCurrent;

  if (policy.maxPauseSeconds === 0) {
    return {
      maxPauseSeconds: 0,
      pauseLimitAction: policy.pauseLimitAction,
      pauseUsedSeconds,
      remainingPauseBudgetSeconds: null,
      pauseExpiresAt: null,
      isPauseLimitReached: false,
      canPauseNow: false,
    };
  }

  const budgetAtPauseStart = Math.max(0, policy.maxPauseSeconds - baseUsed);
  const pauseDeadlineMs = pauseStartMs + budgetAtPauseStart * 1000;
  const pauseExpiresAt = new Date(pauseDeadlineMs);
  const isPauseLimitReached = nowMs >= pauseDeadlineMs;
  const remainingPauseBudgetSeconds = isPauseLimitReached
    ? 0
    : Math.max(1, Math.ceil((pauseDeadlineMs - nowMs) / 1000));

  return {
    maxPauseSeconds: policy.maxPauseSeconds,
    pauseLimitAction: policy.pauseLimitAction,
    pauseUsedSeconds,
    remainingPauseBudgetSeconds,
    pauseExpiresAt,
    isPauseLimitReached,
    canPauseNow: false,
  };
}

export function evaluatePausedSessionSettlement(
  session: PauseSessionLike,
  policy: PausePolicy,
  now: Date = new Date()
): PausedSessionSettlement {
  if (!session.isPaused) {
    return { status: 'not_paused' };
  }

  if (session.pausedRemainingSeconds <= 0) {
    return {
      status: 'expired',
      reason: 'pause_limit_forfeit',
      newEndTime: now,
      pauseUsedSeconds: Math.max(0, session.pauseUsedSeconds ?? 0),
    };
  }

  const metrics = computePauseMetrics(session, policy, now);
  if (!metrics.isPauseLimitReached || !metrics.pauseExpiresAt) {
    return { status: 'still_paused', metrics };
  }

  const deadlineMs = metrics.pauseExpiresAt.getTime();
  const finalPauseUsed = Math.max(policy.maxPauseSeconds, session.pauseUsedSeconds ?? 0);

  if (policy.pauseLimitAction === 'expire') {
    return {
      status: 'expired',
      reason: 'pause_limit_forfeit',
      newEndTime: new Date(deadlineMs),
      pauseUsedSeconds: finalPauseUsed,
    };
  }

  const resumedEndMs = deadlineMs + session.pausedRemainingSeconds * 1000;
  const remainingSeconds = Math.floor((resumedEndMs - now.getTime()) / 1000);

  if (remainingSeconds <= 0) {
    return {
      status: 'expired',
      reason: 'pause_limit_auto_resumed_then_expired',
      newEndTime: new Date(resumedEndMs),
      pauseUsedSeconds: finalPauseUsed,
    };
  }

  return {
    status: 'auto_resumed',
    newStartTime: new Date(deadlineMs),
    newEndTime: new Date(resumedEndMs),
    remainingSeconds,
    pauseUsedSeconds: finalPauseUsed,
  };
}
