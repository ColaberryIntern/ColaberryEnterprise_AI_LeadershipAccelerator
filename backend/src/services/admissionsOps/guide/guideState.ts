/**
 * Guide mode state (AO9.1): the agent's mode per person and the global on/off switch, with the rules.
 *
 *   setting a person ABOVE Answer is a permission: only an owner or admin may put anyone (themselves included) in Guide
 *   Stop: anyone may drop THEMSELVES to Answer at any time; it bumps the run and the browser hears it as the next event
 *   the global switch: an owner or admin turns the agent off (or on) for everyone; while off every agent intent is
 *                      refused and audited (intentService), and every open screen is told
 * Every mode change and switch flip writes an audit row (settingAudit). Operate is not built (M0 Q10).
 */
import AdmissionsOpsAgentMode, { type AgentModeValue } from '../../../models/AdmissionsOpsAgentMode';
import { getSetting, setSetting } from '../../settingsService';
import { auditedSave, recordSettingChange } from '../alerts/settingAudit';
import { publish, publishAll } from './guideChannel';
import { registerGuideHooks } from './guideHooks';

export const ENABLED_SETTING = 'admissions_ops_agent_enabled';
const key = (p: string) => p.trim().toLowerCase();

export async function modeFor(person: string): Promise<AgentModeValue> {
  const row = await AdmissionsOpsAgentMode.findByPk(key(person));
  return row?.mode === 'guide' ? 'guide' : 'answer';
}

export async function modeRow(person: string): Promise<{ mode: AgentModeValue; run: number; set_by: string | null; updated_at: string | null }> {
  const row = await AdmissionsOpsAgentMode.findByPk(key(person));
  return row ? { mode: row.mode, run: row.run, set_by: row.set_by, updated_at: new Date(row.updated_at).toISOString() } : { mode: 'answer', run: 0, set_by: null, updated_at: null };
}

export type SetModeResult = { ok: true; mode: AgentModeValue; run: number } | { ok: false; reason: 'needs_permission' };

/** may: the caller may raise a mode (owner or admin). Dropping to Answer never needs it. */
async function write(person: string, mode: AgentModeValue, by: string, reason: string): Promise<{ mode: AgentModeValue; run: number }> {
  const p = key(person);
  const before = await modeRow(p);
  const run = before.run + 1;
  const prior = await AdmissionsOpsAgentMode.findByPk(p);
  await AdmissionsOpsAgentMode.upsert({ person: p, mode, run, set_by: by, updated_at: new Date() });
  try { await recordSettingChange(`agent_mode:${p}`, { mode: before.mode, run: before.run }, { mode, run }, by); }
  catch (err) {
    // A mode never changes without its audit row: put the row back as it was (or remove it), then fail.
    await (prior ? AdmissionsOpsAgentMode.upsert({ person: p, mode: prior.mode, run: prior.run, set_by: prior.set_by, updated_at: prior.updated_at }) : AdmissionsOpsAgentMode.destroy({ where: { person: p } }))
      .catch((restoreErr: unknown) => console.error(JSON.stringify({ timestamp: new Date().toISOString(), level: 'error', service: 'backend', event: 'admissions_ops_agent_mode_restore_failed',
        outcome: 'failure', error_class: (restoreErr as { name?: string })?.name ?? 'DatabaseError', context: { person: p } })));
    throw err;
  }
  publish(p, { type: 'mode', mode, reason });
  return { mode, run };
}

export async function setMode(person: string, mode: AgentModeValue, by: string, may: boolean): Promise<SetModeResult> {
  if (mode !== 'answer' && !may) return { ok: false, reason: 'needs_permission' };
  // Setting the mode a person already has changes nothing and records nothing (Stop always records and tells every tab).
  const now = await modeRow(person);
  if (now.mode === mode && now.run > 0) return { ok: true, mode, run: now.run };
  return { ok: true, ...(await write(person, mode, by, mode === 'guide' ? 'Guide mode turned on' : 'Answer mode')) };
}

/** Stop: the person drops themselves to Answer; the next event their screen receives says so. */
export async function stop(person: string): Promise<{ mode: AgentModeValue; run: number }> {
  return write(person, 'answer', key(person), 'Stopped');
}

export async function agentEnabled(): Promise<boolean> {
  const v: unknown = await getSetting(ENABLED_SETTING);
  return v === false ? false : true;
}

export async function setAgentEnabled(enabled: boolean, by: string): Promise<boolean> {
  const before = await agentEnabled();
  await auditedSave(ENABLED_SETTING, before, enabled, by, (v) => setSetting(ENABLED_SETTING, v));
  publishAll({ type: 'agent', enabled });
  return enabled;
}

/** Called once at boot: the intent service now reads real modes and the switch, and pushes Guide events. */
export function registerGuide(): void {
  registerGuideHooks({ modeFor, agentEnabled, publish: (p, e) => { publish(p, e); }, publishAll });
}
