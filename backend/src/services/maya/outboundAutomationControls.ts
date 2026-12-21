import {
  enabledExplorerFeatures, isExplorerFeatureEnabled, resolveExplorerGrowthFlags,
} from '../../config/explorerGrowthFlags';
import {
  DAILY_CEILING, MIN_GAP_MINUTES, PER_PERSON_COOLDOWN_DAYS,
  SEND_WINDOW_END_HOUR, SEND_WINDOW_START_HOUR,
} from './outboundPacing';
import { AUTO_APPROVE_SETTING, normalizeSettings } from './autoApprove/autoApproveSettings';

/**
 * Every control that governs whether a message Maya composed reaches a real person, reported
 * honestly, in one place.
 *
 * ── WHAT WAS ASKED FOR ──────────────────────────────────────────────────────────────────────
 *
 * Ali, 2026-12-04: *"I want to be able to setup the automation controls here where I can set the
 * score on a slider to where you don't need approval to send the emails. How far they are spaced
 * a part. The velocity of the queue... Add all the controlls I would need to trust the
 * automation."* Asked how to sequence it, he chose *"Earn it: evidence, then shadow, then live"*.
 *
 * This is the first of those three. Every control is NAMED and its real state REPORTED. The ones
 * that are live say what they are set to. The ones that are not live say that they are not, and
 * what has to be true before they are. Nothing here can be set.
 *
 * ── WHY A CONTROL IS REPORTED BEFORE IT IS SETTABLE ─────────────────────────────────────────
 *
 * Because the alternative is a panel that lies. A slider drawn as adjustable before anything
 * reads it teaches a reviewer that the panel is decoration, and the next real control they see
 * inherits that distrust. Worse, an auto-approve threshold wired before there is any evidence
 * that the confidence score predicts Ali's own decisions would be a number chosen blind: as of
 * 2026-12-04 the score has five human decisions to learn from, which predicts nothing.
 *
 * So the slider appears, with its value, greyed, and with the sentence that says what would make
 * it real. The evidence it is waiting for is the history this build also adds.
 *
 * ── READ ONLY, AND STRUCTURALLY SO ──────────────────────────────────────────────────────────
 *
 * There is no setter in this module and none may be added here; a write path for auto-approve
 * arrives with the sender that honours it, under its own gate and its own tests, or not at all.
 * `outboundAutomationControls.test.ts` reads this file to assert that.
 */

/** Whether a control is actually doing something right now. */
export type ControlState =
  /** Live and enforced; the value is real. */
  | 'enforced'
  /** Live and currently permitting; the value is real. */
  | 'on'
  /** Deliberately not in effect. */
  | 'off'
  /** Built but not yet wired to anything. The value is a proposal, not a setting. */
  | 'not_built'
  /** Could not be read. Never guessed as off. */
  | 'unreadable';

export interface AutomationControl {
  key: string;
  label: string;
  /** What this control does, in one sentence a reader can act on. */
  what_it_does: string;
  state: ControlState;
  /** The current setting as text, or null when there is nothing to show. */
  value: string | null;
  /** True only when a person can change it today. */
  settable: boolean;
  /** When `settable` is false, what would have to be true. Null when it is settable. */
  blocked_until: string | null;
}

export interface AutomationControlsDeps {
  getSetting: (key: string) => Promise<unknown>;
  flags: () => ReturnType<typeof resolveExplorerGrowthFlags>;
}

function defaultDeps(): AutomationControlsDeps {
  return {
    getSetting: async (key) => (await import('../settingsService')).getSetting(key),
    flags: () => resolveExplorerGrowthFlags(),
  };
}

const truthy = (v: unknown) => v === true || v === 'true';

/** Each setting read on its own, so one unreadable key cannot blank the whole panel. */
async function settle<T>(fn: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false }> {
  try { return { ok: true, value: await fn() }; } catch { return { ok: false }; }
}

export async function automationControls(
  deps: AutomationControlsDeps = defaultDeps(),
): Promise<AutomationControl[]> {
  const [kill, explorerSend, auto] = await Promise.all([
    settle(() => deps.getSetting('system_kill_switch')),
    settle(() => deps.getSetting('explorer_growth_send_enabled')),
    settle(() => deps.getSetting(AUTO_APPROVE_SETTING)),
  ]);
  const autoSettings = auto.ok ? normalizeSettings(auto.value) : null;
  const autoOn = autoSettings?.enabled === true;

  const flags = deps.flags();
  // Read through the sanctioned helpers rather than off the flags object. A direct sub-flag
  // property read is caught by the dark-launch guard in `config/__tests__/explorerGrowthFlags
  // .test.ts`, and the guard is right: a direct read is how a capability activates while the
  // master switch is off.
  const renderOn = isExplorerFeatureEnabled('draftRender', flags);
  const governorOn = isExplorerFeatureEnabled('journeyGovernor', flags);
  const liveFeatures = enabledExplorerFeatures(flags);

  return [
    {
      key: 'human_approval',
      label: 'A person approves every message',
      what_it_does: 'Nothing Maya writes for a real person leaves until somebody reads that exact message and clicks send, except Explorer Growth email while Explorer auto-approval is on.',
      state: 'enforced',
      value: autoOn ? 'on for everything except Explorer Growth email, which auto-approval is sending' : 'on, one message at a time',
      settable: false,
      blocked_until: 'Not a setting. The one exception is Explorer auto-approval below (Ali, 2026-12-21), which has its own switch and rules.',
    },
    {
      key: 'explorer_auto_approve',
      label: 'Explorer Growth auto-approval',
      what_it_does: 'Every 5 minutes, approves at most one Explorer Growth email that passes every rule, under a daily cap, and sends you a copy.',
      state: !auto.ok ? 'unreadable' : autoOn ? 'on' : 'off',
      value: !autoSettings ? null
        : autoOn ? `on, up to ${autoSettings.dailyCap} a day, messages under ${autoSettings.maxAgeHours}h old`
          : autoSettings.tripped ? `off, switched off by a tripwire (${autoSettings.tripped.reason})` : 'off',
      settable: true,
      blocked_until: null,
    },
    {
      key: 'auto_approve_confidence',
      label: 'Send without approval above a confidence score',
      what_it_does: 'Would let a message above a chosen confidence percentage go out without a click, on the score alone.',
      state: 'not_built',
      value: 'off, no threshold',
      settable: false,
      blocked_until: 'No score alone sends anything. Explorer auto-approval above has an optional minimum score, but only as one more rule a message must pass. Every message is still scored in shadow mode as it enters the queue; read it at /api/admin/maya/outbound-shadow-record, which shows, for each candidate threshold, how many messages it would have sent that you rejected. The floor for taking the question seriously is 100 decisions including 20 rejections.',
    },
    {
      key: 'min_gap',
      label: 'Minimum gap between two sends',
      what_it_does: 'Refuses any send that would follow the previous one too closely. It refuses; it never holds and sends later.',
      state: 'enforced',
      value: `${MIN_GAP_MINUTES} minutes`,
      settable: false,
      blocked_until: 'Set in code, deliberately, while the rule is new. It applies to your own clicks too.',
    },
    {
      key: 'per_person_cadence',
      label: 'How often one person can hear from us',
      what_it_does: 'Refuses a second message to the same person inside the window, unless the message is a reply to something they sent.',
      state: 'enforced',
      value: `once every ${PER_PERSON_COOLDOWN_DAYS} days, replies exempt`,
      settable: false,
      blocked_until: 'Set in code while the rule is new.',
    },
    {
      key: 'daily_ceiling',
      label: 'Most messages in one day',
      what_it_does: 'Refuses any send once the day has reached its ceiling, counted on the Central calendar day.',
      state: 'enforced',
      value: `${DAILY_CEILING} per day`,
      settable: false,
      blocked_until: 'Set in code. This number was chosen so it binds only when something has gone wrong, not during normal review.',
    },
    {
      key: 'send_window',
      label: 'Hours a message may go out',
      what_it_does: 'Refuses a send outside these hours, so an approval at 1 AM does not reach somebody at 1 AM.',
      state: 'enforced',
      value: `${SEND_WINDOW_START_HOUR}:00 to ${SEND_WINDOW_END_HOUR}:00 Central`,
      settable: false,
      blocked_until: 'Set in code while the rule is new.',
    },
    {
      key: 'kill_switch',
      label: 'Global kill switch',
      what_it_does: 'Stops every outbound send across the whole system, not just Maya.',
      state: kill.ok ? (truthy(kill.value) ? 'on' : 'off') : 'unreadable',
      value: kill.ok ? (truthy(kill.value) ? 'ACTIVE, everything is stopped' : 'not active') : null,
      settable: false,
      blocked_until: 'Set on the Explorer Growth controls page, which already owns this switch.',
    },
    {
      key: 'explorer_growth_send',
      label: 'Explorer Growth may queue messages for approval',
      what_it_does: 'When off, the brain still decides and still drafts, but nothing reaches the approval queue.',
      state: explorerSend.ok ? (truthy(explorerSend.value) ? 'on' : 'off') : 'unreadable',
      value: explorerSend.ok ? (truthy(explorerSend.value) ? 'on' : 'off') : null,
      settable: false,
      blocked_until: 'Set on the Explorer Growth controls page.',
    },
    {
      key: 'nightly_render',
      label: 'Render tomorrow\'s messages overnight, unattended',
      what_it_does: 'Writes the draft each nightly decision would send, so the queue has something to review in the morning. Renders only; a draft written here is in a status the sender never claims.',
      state: renderOn ? 'on' : 'off',
      value: renderOn ? 'on' : 'off, so the queue only fills when a draft is made by hand',
      settable: false,
      blocked_until: 'An environment flag on the production host, not a screen control.',
    },
    {
      key: 'governor',
      label: 'The brain decides who to contact',
      what_it_does: 'Runs the nightly Governor that chooses the person and the action behind each message.',
      state: governorOn ? 'on' : 'off',
      value: governorOn
        ? `on, with ${liveFeatures.length} Explorer capabilit${liveFeatures.length === 1 ? 'y' : 'ies'} live`
        : 'off',
      settable: false,
      blocked_until: 'An environment flag on the production host.',
    },
  ];
}
