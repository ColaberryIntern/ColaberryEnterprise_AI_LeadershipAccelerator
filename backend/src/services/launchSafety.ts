/**
 * Launch Safety Controls
 *
 * Provides three safety mechanisms for production launch:
 *
 * 1. Agent Storm Protection — rate-limits agent executions per minute
 * 2. Global Kill Switch — pauses all campaigns + disables outbound agents
 * 3. War Room Mode — temporary high-frequency monitoring after launch
 *
 * All controls are optional and non-destructive.
 */

import AiAgent from '../models/AiAgent';
import SystemSetting from '../models/SystemSetting';
import { classifyError } from '../utils/errorClassifier';
import { logAiEvent } from './aiEventService';
import { getSetting, setSetting } from './settingsService';

// ─── 1. Agent Storm Protection ──────────────────────────────────────────────

const MAX_AGENT_EXECUTIONS_PER_MINUTE = 50;

interface ThrottleState {
  executions: number;
  windowStart: number;
  queued: (() => void)[];
  drainTimer: ReturnType<typeof setTimeout> | null;
}

const _throttle: ThrottleState = {
  executions: 0,
  windowStart: Date.now(),
  queued: [],
  drainTimer: null,
};

function resetWindowIfExpired(): void {
  const now = Date.now();
  if (now - _throttle.windowStart >= 60_000) {
    _throttle.executions = 0;
    _throttle.windowStart = now;
  }
}

function drainQueue(): void {
  resetWindowIfExpired();
  while (_throttle.queued.length > 0 && _throttle.executions < MAX_AGENT_EXECUTIONS_PER_MINUTE) {
    const next = _throttle.queued.shift();
    if (next) {
      _throttle.executions++;
      next();
    }
  }
  if (_throttle.queued.length > 0 && !_throttle.drainTimer) {
    const msUntilReset = 60_000 - (Date.now() - _throttle.windowStart);
    _throttle.drainTimer = setTimeout(() => {
      _throttle.drainTimer = null;
      drainQueue();
    }, Math.max(msUntilReset, 1000));
  }
}

/**
 * Wrap an agent runner with storm protection.
 * If the per-minute limit is exceeded, execution is queued and delayed.
 * Returns the original runner's result.
 */
export function throttledExecution<T>(runner: () => Promise<T>): Promise<T> {
  resetWindowIfExpired();

  if (_throttle.executions < MAX_AGENT_EXECUTIONS_PER_MINUTE) {
    _throttle.executions++;
    return runner();
  }

  // Rate limit exceeded — queue
  return new Promise<T>((resolve, reject) => {
    _throttle.queued.push(() => {
      runner().then(resolve).catch(reject);
    });

    logAiEvent('LaunchSafety', 'AGENT_RATE_LIMIT_TRIGGERED', 'ai_agents', undefined, {
      executions_this_minute: _throttle.executions,
      queued: _throttle.queued.length,
      limit: MAX_AGENT_EXECUTIONS_PER_MINUTE,
    }).catch(() => {});

    console.warn(`[LaunchSafety] Agent rate limit triggered (${_throttle.executions}/${MAX_AGENT_EXECUTIONS_PER_MINUTE}). Queued: ${_throttle.queued.length}`);

    drainQueue();
  });
}

/** Get current throttle metrics (for telemetry). */
export function getThrottleMetrics(): {
  executions_this_minute: number;
  queued: number;
  limit: number;
  window_start: string;
} {
  resetWindowIfExpired();
  return {
    executions_this_minute: _throttle.executions,
    queued: _throttle.queued.length,
    limit: MAX_AGENT_EXECUTIONS_PER_MINUTE,
    window_start: new Date(_throttle.windowStart).toISOString(),
  };
}

// ─── 2. Global Kill Switch ──────────────────────────────────────────────────

const KILL_SWITCH_KEY = 'system_kill_switch';
// Written by `adminSchedulerController`. Deliberately absent from settingsService DEFAULTS,
// which is what lets `readSchedulerPause` tell "never set" apart from "cannot be read".
const SCHEDULER_PAUSED_KEY = 'scheduler_paused';

// Outbound messaging agent categories that should be disabled on kill switch
// (exported for the registry's own pin: an agent that may contact people must sit in one of these)
export const OUTBOUND_AGENT_CATEGORIES = [
  'email', 'sms', 'voice', 'outbound', 'messaging',
  'admissions_email', 'admissions_sms', 'admissions_voice',
];

/**
 * Check if the global kill switch is active.
 */
export async function isKillSwitchActive(): Promise<boolean> {
  try {
    const val = await getSetting(KILL_SWITCH_KEY);
    return val === true || val === 'true';
  } catch {
    return false;
  }
}

/**
 * The same switch, read STRICTLY: an unreadable switch THROWS rather than
 * answering "off" (Phase 5 T504).
 *
 * `isKillSwitchActive` above swallows a read error and returns false, which is
 * right where it has always been used — pausing campaigns, gating agents — and
 * where a database blip must not stop ordinary work. Governed execution needs
 * the opposite bias: the switch that decides whether a person may be contacted
 * must not read as "off" because a query failed, so its caller treats a throw
 * as ON. Same key, same semantics, one switch; only the failure mode differs.
 */
export async function isKillSwitchActiveStrict(): Promise<boolean> {
  const val = await getSetting(KILL_SWITCH_KEY);
  return val === true || val === 'true';
}

/** Why a send may not proceed, or that the pause does not block it. */
export type SchedulerPauseVerdict =
  | { blocked: false }
  | { blocked: true; reason: 'scheduler_paused' | 'scheduler_pause_unreadable' };

/**
 * The global scheduler pause, read so that an UNREADABLE flag refuses the send (AF12.5).
 *
 * It lives here beside the kill-switch readers because it is the same kind of thing - a global
 * safety flag in `system_settings` - and because the interesting part of both is the failure
 * mode rather than the happy path.
 *
 * THE BUG THIS REPLACES. `evaluateSend` read this key inside a bare `catch {}` commented "fail
 * open for pause check - if DB is down, other checks will catch it". Neither half held. The
 * other checks do NOT catch it: `checkLeadSendable` and `checkCampaignSendable` fail closed on
 * THEIR OWN errors, but a pause is not a lead fact or a campaign fact, so a readable lead plus
 * a readable campaign sent the mail with the pause never examined. And a safety flag that fails
 * open stops working exactly when the system is already in trouble, which is the moment it
 * exists for. Found by Quincy Ninying on 4 Nov 2026 while building the emergency stop.
 *
 * FAILING CLOSED IS SAFE HERE, AND THAT IS MEASURED RATHER THAN HOPED. `getSetting` returns
 * `DEFAULTS[key] ?? null` for a key with no row, and `scheduler_paused` is absent from DEFAULTS
 * - so "never paused" is a SUCCESSFUL read returning null, and only a genuine database failure
 * throws. Refusing on `catch` therefore cannot block mail merely because nobody has ever
 * touched the flag; it blocks only when the answer is genuinely unknown.
 *
 * The two reasons are deliberately DIFFERENT strings: "we are paused" and "we cannot tell
 * whether we are paused" are different operational facts, and only the second one needs
 * somebody to go and look at the database.
 *
 * NOT the same bias as `isKillSwitchActive` directly above, and that asymmetry is the point.
 * That reader answers "off" on a read error because it also gates ordinary background work
 * where a blip must not stop everything. This one is consulted at the send chokepoint only,
 * where the cost of guessing wrong is an outbound message that someone had asked to stop.
 */
export async function readSchedulerPause(
  context: Record<string, unknown> = {},
): Promise<SchedulerPauseVerdict> {
  try {
    const paused = await getSetting(SCHEDULER_PAUSED_KEY);
    return paused === true || paused === 'true'
      ? { blocked: true, reason: 'scheduler_paused' }
      : { blocked: false };
  } catch (err: unknown) {
    console.error(
      '[LaunchSafety] Scheduler pause unreadable, refusing the send:',
      JSON.stringify({
        event: 'scheduler_pause_unreadable',
        outcome: 'failure',
        // The repo's canonical classifier, because CLAUDE.md names a bare 'Error' as an
        // unacceptable classification and this refusal is the only trace an operator gets.
        error_class: classifyError(err),
        message: (err as { message?: string })?.message,
        ...context,
      }),
    );
    return { blocked: true, reason: 'scheduler_pause_unreadable' };
  }
}

export type KillSwitchStep = 'set_flag' | 'record_flag_change' | 'pause_campaigns' | 'disable_agents' | 'record_event';

export interface KillSwitchActivation {
  /** The flag as read back afterwards. null = it could not be read, so nobody knows. */
  active: boolean | null;
  campaigns_paused: number;
  agents_disabled: number;
  /** Steps that failed. The others still ran; activating again retries all of them. */
  failed_steps: KillSwitchStep[];
}

/**
 * Activate the global kill switch.
 * - Sets the flag, pauses all active campaigns, disables agents in OUTBOUND_AGENT_CATEGORIES
 * - Logs CRITICAL_SYSTEM_EVENT
 *
 * EVERY STEP IS ATTEMPTED, whatever happened to the ones before it, and each is committed on its
 * own. One transaction would be wrong here: a failed agent update would also undo the flag and the
 * campaign pause, which are exactly what the operator asked for. Nothing retries automatically;
 * the caller is told which steps failed, and activating again is safe.
 */
export async function activateKillSwitch(reason: string, activatedBy: string): Promise<KillSwitchActivation> {
  const failed: KillSwitchStep[] = [];
  const stepFailed = (step: KillSwitchStep, err: unknown): void => {
    failed.push(step);
    console.error(JSON.stringify({
      timestamp: new Date().toISOString(), service: 'launch-safety', level: 'error', event: 'kill_switch.step_failed',
      outcome: 'failure', step, error_class: classifyError(err),
    }));
  };
  const update = async (step: KillSwitchStep, sql: string, replacements: Record<string, unknown> = {}): Promise<number> => {
    try {
      const [, result] = await AiAgent.sequelize!.query(sql, { replacements }) as [unknown, { rowCount?: number | null } | undefined];
      return result?.rowCount ?? 0;
    } catch (err: unknown) {
      stepFailed(step, err);
      return 0;
    }
  };

  let flagError: unknown = null;
  try { await setSetting(KILL_SWITCH_KEY, true); } catch (err: unknown) { flagError = err ?? new Error('set_flag failed'); }

  const campaignsPaused = await update('pause_campaigns',
    `UPDATE campaigns SET status = 'paused', updated_at = NOW() WHERE status = 'active'`);

  // IN, never = ANY(:categories): Sequelize expands an array replacement to a list ('a', 'b'), and
  // Postgres rejects ANY('a', 'b') as a syntax error, so this step used to fail every time.
  const agentsDisabled = await update('disable_agents',
    `UPDATE ai_agents SET enabled = false, updated_at = NOW() WHERE category IN (:categories) AND enabled = true`,
    { categories: OUTBOUND_AGENT_CATEGORIES });

  let active: boolean | null = null;
  try {
    active = await isKillSwitchActiveStrict();
  } catch (err: unknown) {
    console.error(JSON.stringify({
      timestamp: new Date().toISOString(), service: 'launch-safety', level: 'error', event: 'kill_switch.readback_failed',
      outcome: 'failure', error_class: classifyError(err),
    }));
  }
  // setSetting writes the flag and THEN its history row, so it can throw with the flag already on.
  if (flagError) stepFailed(active === true ? 'record_flag_change' : 'set_flag', flagError);

  try {
    await logAiEvent('LaunchSafety', 'CRITICAL_SYSTEM_EVENT', 'system', undefined, {
      action: 'kill_switch_activated',
      reason,
      activated_by: activatedBy,
      active,
      campaigns_paused: campaignsPaused,
      agents_disabled: agentsDisabled,
      failed_steps: [...failed],
    });
  } catch (err: unknown) {
    stepFailed('record_event', err);
  }

  console.error(`[KILL SWITCH] Activation by ${activatedBy}: ${reason}. Flag on: ${active ?? 'unknown'}. Paused ${campaignsPaused} campaigns, disabled ${agentsDisabled} agents. Failed steps: ${failed.join(', ') || 'none'}.`);

  return { active, campaigns_paused: campaignsPaused, agents_disabled: agentsDisabled, failed_steps: failed };
}

/**
 * The admin route's answer to an activation. 500 when a part that STOPS something is not confirmed.
 * A missing history or event record is reported in failed_steps, but everything was stopped, so
 * that alone is a 200.
 */
export function killSwitchResponse(r: KillSwitchActivation): { status: 200 | 500; body: KillSwitchActivation & { success: boolean; error?: string } } {
  const stopped = r.active === true && !r.failed_steps.includes('pause_campaigns') && !r.failed_steps.includes('disable_agents');
  if (stopped) return { status: 200, body: { success: true, ...r } };
  const flag = r.active === true ? 'The flag is ON' : r.active === false ? 'The flag is OFF' : 'The flag could not be read';
  const steps = r.failed_steps.length ? ` Failed steps: ${r.failed_steps.join(', ')}.` : '';
  return { status: 500, body: { success: false, error: `Kill switch activation is incomplete. ${flag}.${steps} Activating again is safe and retries every step.`, ...r } };
}

/**
 * Deactivate the global kill switch.
 * Does NOT automatically re-enable campaigns or agents — that requires manual action.
 */
export async function deactivateKillSwitch(deactivatedBy: string): Promise<void> {
  await setSetting(KILL_SWITCH_KEY, false);

  await logAiEvent('LaunchSafety', 'KILL_SWITCH_DEACTIVATED', 'system', undefined, {
    deactivated_by: deactivatedBy,
  }).catch(() => {});

  console.log(`[KILL SWITCH] Deactivated by ${deactivatedBy}. Campaigns and agents must be manually re-enabled.`);
}

export type KillSwitchRowResult = { created: boolean } | { created: false; error_class: string };

/**
 * The switch as a ROW (Growth Journey Phase 6, T602).
 *
 * Until this ran, production had no `system_kill_switch` row at all: both
 * readers above answered "off" from an ABSENT row - the right answer, but an
 * inferred one. A readiness check, a `production-activate` dry run or a person
 * reading the table could not tell "off" from "never set". Seeded once at boot
 * (from `ensureGrowthJourneySchema`), `false`, through the model - `findOrCreate`
 * on the unique key, so the model supplies the id the raw table has no default
 * for (`models/SystemSetting.ts`), and two containers booting at once resolve
 * to the one row. A PRESENT row, on or off, is never touched: a switch somebody
 * turned on is not something boot may turn off. Best effort, like every other
 * boot ensure: a failure is one warning line and `{ created: false }`, never
 * a boot failure - the readers keep answering as they always have.
 */
export async function ensureKillSwitchRow(): Promise<KillSwitchRowResult> {
  try {
    const [, created] = await SystemSetting.findOrCreate({ where: { key: KILL_SWITCH_KEY }, defaults: { value: false } as never });
    return { created };
  } catch (err: unknown) {
    const error_class = classifyError(err);
    console.warn(JSON.stringify({ service: 'launch-safety', level: 'warn', outcome: 'failure', event: 'kill_switch.row_seed_failed', key: KILL_SWITCH_KEY, error_class }));
    return { created: false, error_class };
  }
}

// ─── 3. War Room Mode ───────────────────────────────────────────────────────

const WAR_ROOM_DURATION_MS = 10 * 60 * 1000; // 10 minutes

interface WarRoomState {
  active: boolean;
  started_at: number | null;
  auto_disable_timer: ReturnType<typeof setTimeout> | null;
  intervals: ReturnType<typeof setInterval>[];
}

const _warRoom: WarRoomState = {
  active: false,
  started_at: null,
  auto_disable_timer: null,
  intervals: [],
};

/**
 * Activate War Room Mode.
 * Runs strategic cycle + super agent checks at elevated frequency.
 * Auto-disables after 10 minutes.
 */
export async function activateWarRoom(): Promise<{
  active: boolean;
  duration_ms: number;
  auto_disable_at: string;
}> {
  if (_warRoom.active) {
    return {
      active: true,
      duration_ms: WAR_ROOM_DURATION_MS,
      auto_disable_at: new Date((_warRoom.started_at || Date.now()) + WAR_ROOM_DURATION_MS).toISOString(),
    };
  }

  _warRoom.active = true;
  _warRoom.started_at = Date.now();

  // Strategic cycle every 2 minutes
  const strategicInterval = setInterval(async () => {
    if (!_warRoom.active) return;
    try {
      const { runCoryStrategicCycle } = await import('./cory/coryBrain');
      await runCoryStrategicCycle();
      console.log('[WAR ROOM] Strategic cycle completed');
    } catch (err) {
      console.error('[WAR ROOM] Strategic cycle error:', (err as Error).message);
    }
  }, 2 * 60 * 1000);

  // Super agent health every 2 minutes (staggered 1 min from strategic)
  const superAgentInterval = setInterval(async () => {
    if (!_warRoom.active) return;
    try {
      const { runSuperAgentCycle } = await import('./agents/departments/superAgents/superAgentBase');
      const groups = [
        { group: 'campaign_ops', dept: 'Marketing', name: 'CampaignOpsSuperAgent' },
        { group: 'system_resilience', dept: 'Infrastructure', name: 'SystemResilienceSuperAgent' },
      ];
      for (const g of groups) {
        await runSuperAgentCycle(g.group, g.dept, g.name);
      }
      console.log('[WAR ROOM] Super agent health checks completed');
    } catch (err) {
      console.error('[WAR ROOM] Super agent check error:', (err as Error).message);
    }
  }, 2 * 60 * 1000 + 60_000);

  // Campaign activity monitor every minute (raw SQL to avoid model type issues)
  const campaignInterval = setInterval(async () => {
    if (!_warRoom.active) return;
    try {
      const { sequelize: db } = await import('../config/database');
      const oneMinAgo = new Date(Date.now() - 60_000).toISOString();

      const [rows] = await db.query(`
        SELECT
          (SELECT COUNT(*) FROM scheduled_emails WHERE status = 'sent' AND updated_at >= :since) as sent,
          (SELECT COUNT(*) FROM scheduled_emails WHERE status = 'failed' AND updated_at >= :since) as failed,
          (SELECT COUNT(*) FROM campaigns WHERE status = 'active') as active
      `, { replacements: { since: oneMinAgo }, raw: true }) as any;

      const r = rows?.[0] || {};
      console.log(`[WAR ROOM] Campaigns: ${r.active || 0} active | Last min: ${r.sent || 0} sent, ${r.failed || 0} failed`);
    } catch (err) {
      console.error('[WAR ROOM] Campaign monitor error:', (err as Error).message);
    }
  }, 60_000);

  _warRoom.intervals.push(strategicInterval, superAgentInterval, campaignInterval);

  // Auto-disable after 10 minutes
  _warRoom.auto_disable_timer = setTimeout(() => {
    deactivateWarRoom();
    console.log('[WAR ROOM] Auto-disabled after 10 minutes');
  }, WAR_ROOM_DURATION_MS);

  await logAiEvent('LaunchSafety', 'WAR_ROOM_ACTIVATED', 'system', undefined, {
    duration_ms: WAR_ROOM_DURATION_MS,
    auto_disable_at: new Date(Date.now() + WAR_ROOM_DURATION_MS).toISOString(),
  }).catch(() => {});

  console.log(`[WAR ROOM] Activated. Auto-disables in ${WAR_ROOM_DURATION_MS / 60_000} minutes.`);

  return {
    active: true,
    duration_ms: WAR_ROOM_DURATION_MS,
    auto_disable_at: new Date(Date.now() + WAR_ROOM_DURATION_MS).toISOString(),
  };
}

/**
 * Deactivate War Room Mode.
 */
export function deactivateWarRoom(): void {
  _warRoom.active = false;
  for (const interval of _warRoom.intervals) {
    clearInterval(interval);
  }
  _warRoom.intervals = [];
  if (_warRoom.auto_disable_timer) {
    clearTimeout(_warRoom.auto_disable_timer);
    _warRoom.auto_disable_timer = null;
  }
  _warRoom.started_at = null;
}

/** Get War Room status. */
export function getWarRoomStatus(): {
  active: boolean;
  started_at: string | null;
  remaining_ms: number | null;
} {
  if (!_warRoom.active || !_warRoom.started_at) {
    return { active: false, started_at: null, remaining_ms: null };
  }
  const elapsed = Date.now() - _warRoom.started_at;
  return {
    active: true,
    started_at: new Date(_warRoom.started_at).toISOString(),
    remaining_ms: Math.max(0, WAR_ROOM_DURATION_MS - elapsed),
  };
}
