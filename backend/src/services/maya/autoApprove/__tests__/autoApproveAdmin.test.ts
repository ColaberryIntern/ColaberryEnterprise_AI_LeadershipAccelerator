import { flagAutoSend, readAutoApproveStatus, updateAutoApprove, type AutoApproveAdminDeps } from '../autoApproveAdmin';
import { AUTO_APPROVE_DEFAULTS, type AutoApproveSettings } from '../autoApproveSettings';
import type { EvidenceStanding } from '../../sendEmailEvidenceFloor';

/**
 * The admin writes. Ali's option A (2026-12-21): the switch stays locked until the evidence floor
 * (20 decisions, 5 rejections) is met. Loosening is Ali's; tightening and stopping are anyone's.
 */

const NOW = new Date('2026-12-21T16:00:00Z');
const SHORT: EvidenceStanding = {
  decisions: 9, rejections: 2, decisionsShort: 11, rejectionsShort: 3, meetsFloor: false,
  floor: { decisions: 20, rejections: 5 },
} as EvidenceStanding;
const MET: EvidenceStanding = { ...SHORT, decisions: 20, rejections: 5, decisionsShort: 0, rejectionsShort: 0, meetsFloor: true };

function deps(over: Partial<AutoApproveAdminDeps> = {}, start: AutoApproveSettings = AUTO_APPROVE_DEFAULTS) {
  let current = start;
  const d: AutoApproveAdminDeps = {
    now: () => NOW,
    settings: async () => current,
    saveSettings: async (s) => { current = s; },
    standing: async () => MET,
    killSwitchOn: async () => false,
    explorerSendOn: async () => true,
    autoSentToday: async () => 0,
    recent: async () => [],
    isAutoDecided: async () => true,
    ...over,
  };
  return { d, get: () => current };
}

describe('switching on', () => {
  it('Ali can switch it on once the floor is met', async () => {
    const { d, get } = deps();
    const r = await updateAutoApprove({ enabled: true }, 'ali@colaberry.com', true, d);
    expect(r.ok).toBe(true);
    expect(get()).toMatchObject({ enabled: true, enabledAt: NOW.toISOString() });
  });

  it('is refused while the floor is short, and says how far', async () => {
    const { d, get } = deps({ standing: async () => SHORT });
    const r = await updateAutoApprove({ enabled: true }, 'ali@colaberry.com', true, d);
    expect(r).toMatchObject({ ok: false, refusal: 'floor_not_met' });
    expect(!r.ok && r.message).toMatch(/9 of 20 decisions and 2 of 5 rejections/);
    expect(get().enabled).toBe(false);
  });

  it('is refused with the kill switch on, or Explorer sending off', async () => {
    expect(await updateAutoApprove({ enabled: true }, 'a', true, deps({ killSwitchOn: async () => true }).d))
      .toMatchObject({ ok: false, refusal: 'kill_switch_on' });
    expect(await updateAutoApprove({ enabled: true }, 'a', true, deps({ explorerSendOn: async () => false }).d))
      .toMatchObject({ ok: false, refusal: 'explorer_send_off' });
  });

  it('is refused for an admin who is not Ali', async () => {
    const { d } = deps();
    expect(await updateAutoApprove({ enabled: true }, 'staff@colaberry.com', false, d)).toMatchObject({ ok: false, refusal: 'needs_ali' });
  });
});

describe('tightening and stopping are anyone\'s', () => {
  const on = { ...AUTO_APPROVE_DEFAULTS, enabled: true, dailyCap: 5 };

  it('any admin can switch it off or lower the cap, even below the floor', async () => {
    const { d, get } = deps({ standing: async () => SHORT }, on);
    expect((await updateAutoApprove({ dailyCap: 2 }, 'staff@colaberry.com', false, d)).ok).toBe(true);
    expect((await updateAutoApprove({ enabled: false }, 'staff@colaberry.com', false, d)).ok).toBe(true);
    expect(get()).toMatchObject({ enabled: false, dailyCap: 2 });
  });

  it('a non-Ali admin cannot raise the cap', async () => {
    const { d } = deps({}, on);
    expect(await updateAutoApprove({ dailyCap: 6 }, 'staff@colaberry.com', false, d)).toMatchObject({ ok: false, refusal: 'needs_ali' });
  });
});

describe('flagging an auto-sent message', () => {
  it('switches it off and records who flagged what', async () => {
    const { d, get } = deps({}, { ...AUTO_APPROVE_DEFAULTS, enabled: true });
    expect((await flagAutoSend('row-1', 'ali@colaberry.com', d)).ok).toBe(true);
    expect(get()).toMatchObject({ enabled: false, tripped: { reason: 'flagged_by_reviewer', detail: 'approval row-1, flagged by ali@colaberry.com' } });
  });

  it('refuses a message auto-approval did not send', async () => {
    const { d } = deps({ isAutoDecided: async () => false });
    expect(await flagAutoSend('row-1', 'a', d)).toMatchObject({ ok: false, refusal: 'not_an_auto_send' });
  });
});

describe('status', () => {
  it('explains why the switch is locked', async () => {
    const s = await readAutoApproveStatus(deps({ standing: async () => SHORT }).d);
    expect(s.locked_reason).toMatch(/evidence floor/);
    expect((await readAutoApproveStatus(deps().d)).locked_reason).toBeNull();
  });

  it('shows the day\'s planned send times from the saved dials', async () => {
    const s = await readAutoApproveStatus(deps().d);
    expect(s.planned_send_times).toHaveLength(s.settings.dailyCap);
    expect(s.planned_send_times[0]).toBe(`${((s.settings.windowStartHour + 11) % 12) + 1}:00 ${s.settings.windowStartHour < 12 ? 'AM' : 'PM'}`);
  });
});
