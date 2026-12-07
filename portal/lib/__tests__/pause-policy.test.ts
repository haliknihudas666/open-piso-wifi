import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_PAUSE_MINUTES_CAP,
  PausePolicy,
  PauseSessionLike,
  computePauseMetrics,
  computeResumePauseUsedSeconds,
  evaluatePausedSessionSettlement,
  parseMaxPauseMinutes,
  parsePauseLimitAction,
  parsePausePolicyFromMap,
} from '../pause-policy-core';

function makeSession(overrides: Partial<PauseSessionLike> = {}): PauseSessionLike {
  const base = new Date('2026-12-07T10:00:00.000Z');
  return {
    id: 'sess-1',
    macAddress: 'AA:BB:CC:DD:EE:FF',
    ipAddress: '192.168.1.50',
    isActive: true,
    isPaused: false,
    pausedRemainingSeconds: 0,
    pausedAt: null,
    pauseUsedSeconds: 0,
    startTime: base,
    endTime: new Date(base.getTime() + 3600 * 1000),
    updatedAt: base,
    ...overrides,
  };
}

function makePolicy(overrides: Partial<PausePolicy> = {}): PausePolicy {
  return {
    allowPauseTime: true,
    maxPauseMinutes: 60,
    maxPauseSeconds: 3600,
    pauseLimitAction: 'auto_resume',
    ...overrides,
  };
}

test('parseMaxPauseMinutes handles 0, invalid inputs, negatives, valid ints, and clamping', () => {
  assert.equal(parseMaxPauseMinutes(undefined), 0);
  assert.equal(parseMaxPauseMinutes(null), 0);
  assert.equal(parseMaxPauseMinutes(''), 0);
  assert.equal(parseMaxPauseMinutes('abc'), 0);
  assert.equal(parseMaxPauseMinutes('-15'), 0);
  assert.equal(parseMaxPauseMinutes('0'), 0);
  assert.equal(parseMaxPauseMinutes('45'), 45);
  assert.equal(parseMaxPauseMinutes(120), 120);
  assert.equal(parseMaxPauseMinutes(MAX_PAUSE_MINUTES_CAP + 500), MAX_PAUSE_MINUTES_CAP);
});

test('parsePauseLimitAction defaults to auto_resume and accepts expire', () => {
  assert.equal(parsePauseLimitAction(undefined), 'auto_resume');
  assert.equal(parsePauseLimitAction('auto_resume'), 'auto_resume');
  assert.equal(parsePauseLimitAction('something_else'), 'auto_resume');
  assert.equal(parsePauseLimitAction('expire'), 'expire');
});

test('parsePausePolicyFromMap parses Map and Record inputs accurately', () => {
  const map = new Map<string, string>([
    ['allow_pause_time', 'true'],
    ['max_pause_minutes', '30'],
    ['pause_limit_action', 'expire'],
  ]);
  const fromMap = parsePausePolicyFromMap(map);
  assert.deepEqual(fromMap, {
    allowPauseTime: true,
    maxPauseMinutes: 30,
    maxPauseSeconds: 1800,
    pauseLimitAction: 'expire',
  });

  const fromRecord = parsePausePolicyFromMap({
    allow_pause_time: 'false',
    max_pause_minutes: '90',
    pause_limit_action: 'auto_resume',
  });
  assert.deepEqual(fromRecord, {
    allowPauseTime: false,
    maxPauseMinutes: 90,
    maxPauseSeconds: 5400,
    pauseLimitAction: 'auto_resume',
  });
});

test('unlimited mode (maxPauseMinutes = 0) never expires and has null budget', () => {
  const policy = makePolicy({ maxPauseMinutes: 0, maxPauseSeconds: 0 });
  const pausedAt = new Date('2026-12-07T10:00:00.000Z');
  const now = new Date('2026-12-10T10:00:00.000Z'); // 3 days later

  const activeSession = makeSession({ isPaused: false, pauseUsedSeconds: 99999 });
  const activeMetrics = computePauseMetrics(activeSession, policy, now);
  assert.equal(activeMetrics.remainingPauseBudgetSeconds, null);
  assert.equal(activeMetrics.canPauseNow, true);

  const pausedSession = makeSession({
    isPaused: true,
    pausedRemainingSeconds: 1800,
    pausedAt,
  });
  const settlement = evaluatePausedSessionSettlement(pausedSession, policy, now);
  assert.equal(settlement.status, 'still_paused');
  if (settlement.status === 'still_paused') {
    assert.equal(settlement.metrics.remainingPauseBudgetSeconds, null);
    assert.equal(settlement.metrics.pauseExpiresAt, null);
    assert.equal(settlement.metrics.isPauseLimitReached, false);
  }
});

test('cumulative pause budget tracks across multiple pause/resume cycles without loophole', () => {
  const policy = makePolicy({ maxPauseMinutes: 60, maxPauseSeconds: 3600 });
  const t0 = new Date('2026-12-07T10:00:00.000Z');

  // Cycle 1: paused for 25 minutes (1500s)
  const paused1 = makeSession({
    isPaused: true,
    pausedRemainingSeconds: 3600,
    pausedAt: t0,
    pauseUsedSeconds: 0,
  });
  const tResume1 = new Date(t0.getTime() + 25 * 60 * 1000);
  const usedAfter1 = computeResumePauseUsedSeconds(paused1, tResume1);
  assert.equal(usedAfter1, 1500);

  // While active, 35 minutes (2100s) of pause budget remain
  const activeAfter1 = makeSession({
    isPaused: false,
    pauseUsedSeconds: usedAfter1,
  });
  const metricsAfter1 = computePauseMetrics(activeAfter1, policy, tResume1);
  assert.equal(metricsAfter1.remainingPauseBudgetSeconds, 2100);
  assert.equal(metricsAfter1.canPauseNow, true);

  // Cycle 2: paused 1 second later for the remaining 35 minutes
  const tPause2 = new Date(tResume1.getTime() + 1000);
  const paused2 = makeSession({
    isPaused: true,
    pausedRemainingSeconds: 3599,
    pausedAt: tPause2,
    pauseUsedSeconds: usedAfter1,
  });

  // 34m59s into cycle 2: still paused with 1s left
  const almostLimit = new Date(tPause2.getTime() + 2099 * 1000);
  const settleBefore = evaluatePausedSessionSettlement(paused2, policy, almostLimit);
  assert.equal(settleBefore.status, 'still_paused');
  if (settleBefore.status === 'still_paused') {
    assert.equal(settleBefore.metrics.remainingPauseBudgetSeconds, 1);
  }

  // At 35m into cycle 2: total 60m reached -> auto_resumed immediately
  const atLimit = new Date(tPause2.getTime() + 2100 * 1000);
  const settleAt = evaluatePausedSessionSettlement(paused2, policy, atLimit);
  assert.equal(settleAt.status, 'auto_resumed');
  if (settleAt.status === 'auto_resumed') {
    assert.equal(settleAt.pauseUsedSeconds, 3600);
    assert.equal(settleAt.remainingSeconds, 3599);
  }

  // Once budget is exhausted, user cannot pause again
  const activeExhausted = makeSession({
    isPaused: false,
    pauseUsedSeconds: 3600,
  });
  const metricsExhausted = computePauseMetrics(activeExhausted, policy, atLimit);
  assert.equal(metricsExhausted.remainingPauseBudgetSeconds, 0);
  assert.equal(metricsExhausted.canPauseNow, false);
});

test('auto_resume settlement deducts elapsed post-deadline time and expires if exceeded', () => {
  const policy = makePolicy({
    maxPauseMinutes: 30,
    maxPauseSeconds: 1800,
    pauseLimitAction: 'auto_resume',
  });
  const pausedAt = new Date('2026-12-07T10:00:00.000Z');
  const session = makeSession({
    isPaused: true,
    pausedRemainingSeconds: 3600,
    pausedAt,
    pauseUsedSeconds: 0,
  });

  // Deadline is 10:30:00. Check 10s after deadline (10:30:10) -> 3590s remaining
  const tenSecPast = new Date(pausedAt.getTime() + 1810 * 1000);
  const resumed = evaluatePausedSessionSettlement(session, policy, tenSecPast);
  assert.equal(resumed.status, 'auto_resumed');
  if (resumed.status === 'auto_resumed') {
    assert.equal(resumed.newStartTime.getTime(), pausedAt.getTime() + 1800 * 1000);
    assert.equal(resumed.newEndTime.getTime(), pausedAt.getTime() + (1800 + 3600) * 1000);
    assert.equal(resumed.remainingSeconds, 3590);
    assert.equal(resumed.pauseUsedSeconds, 1800);
  }

  // Check 2 hours after deadline (12:30:00) -> auto-resumed 3600s already elapsed -> expired
  const twoHoursPast = new Date(pausedAt.getTime() + (1800 + 7200) * 1000);
  const expired = evaluatePausedSessionSettlement(session, policy, twoHoursPast);
  assert.equal(expired.status, 'expired');
  if (expired.status === 'expired') {
    assert.equal(expired.reason, 'pause_limit_auto_resumed_then_expired');
    assert.equal(expired.pauseUsedSeconds, 1800);
  }
});

test('expire settlement forfeits remaining time at or after pause deadline', () => {
  const policy = makePolicy({
    maxPauseMinutes: 15,
    maxPauseSeconds: 900,
    pauseLimitAction: 'expire',
  });
  const pausedAt = new Date('2026-12-07T10:00:00.000Z');
  const session = makeSession({
    isPaused: true,
    pausedRemainingSeconds: 7200,
    pausedAt,
    pauseUsedSeconds: 0,
  });

  const before = new Date(pausedAt.getTime() + 899 * 1000);
  const settleBefore = evaluatePausedSessionSettlement(session, policy, before);
  assert.equal(settleBefore.status, 'still_paused');
  if (settleBefore.status === 'still_paused') {
    assert.equal(
      settleBefore.metrics.pauseExpiresAt?.getTime(),
      pausedAt.getTime() + 900 * 1000
    );
    assert.equal(settleBefore.metrics.remainingPauseBudgetSeconds, 1);
  }

  const atDeadline = new Date(pausedAt.getTime() + 900 * 1000);
  const settleAt = evaluatePausedSessionSettlement(session, policy, atDeadline);
  assert.equal(settleAt.status, 'expired');
  if (settleAt.status === 'expired') {
    assert.equal(settleAt.reason, 'pause_limit_forfeit');
    assert.equal(settleAt.newEndTime.getTime(), atDeadline.getTime());
    assert.equal(settleAt.pauseUsedSeconds, 900);
  }
});

test('legacy paused session without pausedAt falls back to updatedAt', () => {
  const policy = makePolicy({
    maxPauseMinutes: 10,
    maxPauseSeconds: 600,
    pauseLimitAction: 'expire',
  });
  const updatedAt = new Date('2026-12-07T10:00:00.000Z');
  const legacySession = makeSession({
    isPaused: true,
    pausedRemainingSeconds: 1800,
    pausedAt: null,
    updatedAt,
  });

  const at11Mins = new Date(updatedAt.getTime() + 660 * 1000);
  const settlement = evaluatePausedSessionSettlement(legacySession, policy, at11Mins);
  assert.equal(settlement.status, 'expired');
  if (settlement.status === 'expired') {
    assert.equal(settlement.reason, 'pause_limit_forfeit');
    assert.equal(settlement.newEndTime.getTime(), updatedAt.getTime() + 600 * 1000);
  }
});
