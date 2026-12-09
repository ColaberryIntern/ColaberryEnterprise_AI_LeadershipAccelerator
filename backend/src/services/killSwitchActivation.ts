/**
 * Activating the global kill switch. Reading and deactivating it stay in launchSafety.ts.
 *
 * FAILURE BEHAVIOR
 * - The three steps that stop things (flag, campaigns, agents) start together, each in its own
 *   transaction. One that fails or hangs cannot hold back another, or undo it.
 * - Every step, including the read-back and the records, is limited twice: by Postgres
 *   (lock_timeout and statement_timeout, so a blocked statement is cancelled) and by a deadline
 *   here, which also covers waiting for a connection and a connection that stops answering.
 * - A step past its deadline is rolled back, not finished later. If it only gets a connection
 *   afterwards, it does no work. Otherwise a late write could undo a deactivation made since.
 * - Nothing retries by itself. The caller is told what was not confirmed. Activating again is safe.
 * NOT HANDLED: a COMMIT already sent when the deadline passes may still take effect, so a step in
 * failed_steps means "not confirmed", not "did not happen". Nothing orders an activation against a
 * deactivation made at the same moment. Sends already in progress are not stopped.
 */
import { randomUUID } from 'crypto';
import type { Transaction } from 'sequelize';
import { sequelize } from '../config/database';
import AiSystemEvent from '../models/AiSystemEvent';
import EventLedger from '../models/EventLedger';
import SystemSetting from '../models/SystemSetting';
import { classifyError } from '../utils/errorClassifier';
import { KILL_SWITCH_KEY, OUTBOUND_AGENT_CATEGORIES } from './launchSafety';
import { KS_EVENTS } from './scheduling/killSwitchHeld';

export type KillSwitchStep = 'set_flag' | 'pause_campaigns' | 'disable_agents' | 'record_flag_change' | 'record_event';

export interface KillSwitchActivation {
  /** The flag as read back afterwards. null = it could not be read, so nobody knows. */
  active: boolean | null;
  campaigns_paused: number;
  agents_disabled: number;
  /** Steps that failed or could not be confirmed in time. Activating again retries the stop steps. */
  failed_steps: KillSwitchStep[];
}

export interface KillSwitchLimits { lockMs: number; statementMs: number; deadlineMs: number }

/** Three rounds (stop, read back, record), so the caller has an answer within about 3 x deadlineMs. */
export const KILL_SWITCH_LIMITS: Readonly<KillSwitchLimits> = Object.freeze({ lockMs: 3_000, statementMs: 5_000, deadlineMs: 8_000 });

class StepDeadlineError extends Error {
  readonly code = 'ETIMEDOUT';
  constructor() {
    super('kill switch step passed its deadline');
    this.name = 'StepDeadlineError';
  }
}

/** Run `work` in its own transaction, within the limits. Throws if it was not confirmed in time. */
async function limited<T>(limits: KillSwitchLimits, work: (t: Transaction) => Promise<T>): Promise<T> {
  let expired = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => { expired = true; reject(new StepDeadlineError()); }, limits.deadlineMs);
  });
  const stillInTime = (): void => { if (expired) throw new StepDeadlineError(); };
  const run = sequelize.transaction(async (transaction) => {
    stillInTime(); // the wait for a connection may have used up the time
    await sequelize.query(
      `SET LOCAL lock_timeout = ${Math.trunc(limits.lockMs)}; SET LOCAL statement_timeout = ${Math.trunc(limits.statementMs)}`,
      { transaction },
    );
    stillInTime();
    const value = await work(transaction);
    stillInTime(); // throwing here rolls the work back instead of committing it late
    return value;
  });
  try {
    // race() also handles a late rejection of `run`, so it cannot become an unhandled rejection.
    return await Promise.race([run, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

function logFailure(event: string, err: unknown, extra: Record<string, unknown> = {}): void {
  // The class only: a raw database message can carry row contents.
  console.error(JSON.stringify({
    timestamp: new Date().toISOString(), service: 'launch-safety', level: 'error', event, outcome: 'failure', ...extra, error_class: classifyError(err),
  }));
}

/** Write the flag. Returns its previous value for the history record. */
async function writeFlag(transaction: Transaction): Promise<{ existed: boolean; oldValue: unknown }> {
  const row = await SystemSetting.findOne({ where: { key: KILL_SWITCH_KEY }, transaction });
  if (!row) {
    await SystemSetting.create({ key: KILL_SWITCH_KEY, value: true, updated_by: null } as never, { transaction });
    return { existed: false, oldValue: null };
  }
  const oldValue: unknown = row.value;
  await row.update({ value: true, updated_by: null, updated_at: new Date() }, { transaction });
  return { existed: true, oldValue };
}

async function updateCount(transaction: Transaction, sql: string, replacements: Record<string, unknown> = {}): Promise<number> {
  const [, result] = await sequelize.query(sql, { replacements, transaction }) as [unknown, { rowCount?: number | null } | undefined];
  return result?.rowCount ?? 0;
}

/**
 * Stop guard R2 (trace 2.1, D21): pause the active campaigns AND record which ones, in ONE
 * transaction. The snapshot is what lets a person restore exactly the campaigns the switch
 * paused (and nothing a person paused). Both commit or neither does: a crash or a locked ledger
 * cannot leave a pause with no record. The ledger write is a single INSERT, within the step's
 * existing lock/statement limits. Rows of `scheduled_emails` are NOT held here (thousands of
 * JSONB writes inside an 8-second stop step could make the pause itself fail); the queue holds
 * them on its first pass after the stop (scheduling/killSwitchQueueHold.ts).
 */
async function pauseCampaignsWithSnapshot(transaction: Transaction, activationId: string): Promise<number> {
  const [rows, result] = await sequelize.query(
    `UPDATE campaigns SET status = 'paused', updated_at = NOW() WHERE status = 'active' RETURNING id, updated_at`,
    { transaction },
  ) as [Array<{ id: unknown; updated_at: unknown }> | undefined, { rowCount?: number | null } | undefined];
  const campaigns = (rows ?? []).map((r) => ({
    id: String(r.id), updated_at: r.updated_at instanceof Date ? r.updated_at.toISOString() : String(r.updated_at),
  }));
  await EventLedger.create({
    event_type: KS_EVENTS.snapshot, actor: 'system', entity_type: 'system', entity_id: activationId,
    payload: { activation_id: activationId, kind: 'activation', activated_at: new Date().toISOString(), campaigns },
  } as never, { transaction });
  return result?.rowCount ?? campaigns.length;
}

/**
 * Activate the global kill switch: set the flag, pause all active campaigns, disable agents in
 * OUTBOUND_AGENT_CATEGORIES, then record it. See the header for what happens when a step fails.
 */
export async function activateKillSwitch(
  reason: string,
  activatedBy: string,
  limits: KillSwitchLimits = KILL_SWITCH_LIMITS,
): Promise<KillSwitchActivation> {
  const failed: KillSwitchStep[] = [];
  const activationId = randomUUID();
  const step = async <T>(name: KillSwitchStep, work: (t: Transaction) => Promise<T>): Promise<T | null> => {
    try {
      return await limited(limits, work);
    } catch (err: unknown) {
      failed.push(name);
      logFailure('kill_switch.step_failed', err, { step: name });
      return null;
    }
  };

  const [flag, paused, disabled] = await Promise.all([
    step('set_flag', writeFlag),
    step('pause_campaigns', (t) => pauseCampaignsWithSnapshot(t, activationId)),
    // IN, never = ANY(:categories): Sequelize expands an array replacement to a list ('a', 'b'), and
    // Postgres rejects ANY('a', 'b') as a syntax error, so this step used to fail every time.
    step('disable_agents', (t) => updateCount(t,
      `UPDATE ai_agents SET enabled = false, updated_at = NOW() WHERE category IN (:categories) AND enabled = true`,
      { categories: OUTBOUND_AGENT_CATEGORIES })),
  ]);

  let active: boolean | null = null;
  try {
    const row = await limited(limits, (transaction) => SystemSetting.findOne({ where: { key: KILL_SWITCH_KEY }, transaction }));
    active = row?.value === true || row?.value === 'true';
  } catch (err: unknown) {
    logFailure('kill_switch.readback_failed', err);
  }

  const result = { active, campaigns_paused: paused ?? 0, agents_disabled: disabled ?? 0 };
  const stopFailures = [...failed];
  await Promise.all([
    // Only after a confirmed write: otherwise there is no known change to record.
    flag && step('record_flag_change', (transaction) => EventLedger.create({
      event_type: flag.existed ? 'setting_changed' : 'setting_created', actor: 'system', entity_type: 'setting', entity_id: KILL_SWITCH_KEY,
      payload: flag.existed ? { old_value: flag.oldValue, new_value: true } : { value: true },
    } as never, { transaction })),
    step('record_event', (transaction) => AiSystemEvent.create({
      source: 'LaunchSafety', event_type: 'CRITICAL_SYSTEM_EVENT', entity_type: 'system',
      details: { action: 'kill_switch_activated', reason, activated_by: activatedBy, activation_id: activationId, ...result, failed_steps: stopFailures },
    }, { transaction })),
  ]);

  console.error(`[KILL SWITCH] Activation by ${activatedBy}: ${reason}. Flag on: ${active ?? 'unknown'}. Paused ${result.campaigns_paused} campaigns, disabled ${result.agents_disabled} agents. Not confirmed: ${failed.join(', ') || 'none'}.`);

  return { ...result, failed_steps: failed };
}

/**
 * The admin route's answer to an activation: 500 unless the flag reads as on and both the campaign
 * and agent steps were confirmed. If only a record is missing, everything was stopped, so that is a
 * 200 that still lists it.
 */
export function killSwitchResponse(r: KillSwitchActivation): { status: 200 | 500; body: KillSwitchActivation & { success: boolean; error?: string } } {
  const stopped = r.active === true && !r.failed_steps.includes('pause_campaigns') && !r.failed_steps.includes('disable_agents');
  if (stopped) return { status: 200, body: { success: true, ...r } };
  const flag = r.active === true ? 'The flag is ON' : r.active === false ? 'The flag is OFF' : 'The flag could not be read';
  const steps = r.failed_steps.length ? ` Not confirmed: ${r.failed_steps.join(', ')}.` : '';
  return { status: 500, body: { success: false, error: `Kill switch activation is incomplete. ${flag}.${steps} Activating again is safe.`, ...r } };
}
