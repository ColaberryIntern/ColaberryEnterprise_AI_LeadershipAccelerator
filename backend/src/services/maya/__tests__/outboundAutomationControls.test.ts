import fs from 'fs';
import path from 'path';
import { automationControls, type AutomationControlsDeps } from '../outboundAutomationControls';
import { resolveExplorerGrowthFlags } from '../../../config/explorerGrowthFlags';

/**
 * The automation controls panel.
 *
 * Ali, 2026-12-04: "Add all the controlls I would need to trust the automation", sequenced as
 * "Earn it: evidence, then shadow, then live". This is the evidence step, so what is tested is
 * that the panel is HONEST: nothing is reported as settable that is not, nothing unreadable is
 * reported as off, and the one control that would let a message go out without a person says
 * plainly that it does not exist yet and what would make it exist.
 */
const deps = (over: Partial<AutomationControlsDeps> = {}): AutomationControlsDeps => ({
  getSetting: async () => false,
  flags: () => resolveExplorerGrowthFlags({}),
  ...over,
});

const byKey = async (d: AutomationControlsDeps = deps()) =>
  new Map((await automationControls(d)).map((c) => [c.key, c]));

describe('only Explorer auto-approval can be set (Ali, 2026-12-21)', () => {
  it('reports Explorer auto-approval as the one settable control, off by default', async () => {
    const controls = await automationControls(deps());
    expect(controls.filter((c) => c.settable).map((c) => c.key)).toEqual(['explorer_auto_approve']);
    expect((await byKey()).get('explorer_auto_approve')?.state).toBe('off');
  });

  it('reports it on, with its cap, when the setting is on', async () => {
    const on = deps({
      getSetting: async (k: string) => (k === 'maya_explorer_auto_approve' ? { enabled: true, dailyCap: 4 } : false),
    });
    const c = (await byKey(on)).get('explorer_auto_approve');
    expect(c?.state).toBe('on');
    expect(c?.value).toMatch(/up to 4 a day/);
  });

  it('reports it unreadable, never off, when the setting read fails', async () => {
    const broken = deps({
      getSetting: async (k: string) => {
        if (k === 'maya_explorer_auto_approve') throw new Error('db down');
        return false;
      },
    });
    expect((await byKey(broken)).get('explorer_auto_approve')?.state).toBe('unreadable');
  });

  it('every other control reports settable: false and says what it is waiting on', async () => {
    const controls = (await automationControls(deps())).filter((c) => c.key !== 'explorer_auto_approve');
    expect(controls.length).toBeGreaterThanOrEqual(10);
    for (const c of controls) {
      expect(c.settable).toBe(false);
      // A control that cannot be set must say why, or the reader is left guessing whether it is
      // broken or deliberate.
      expect(c.blocked_until).toBeTruthy();
      expect(String(c.blocked_until).length).toBeGreaterThan(10);
      expect(c.what_it_does.length).toBeGreaterThan(20);
    }
  });
});

describe('the control that would remove the human', () => {
  it('reports auto-approve as not built, off, with no threshold', async () => {
    const auto = (await byKey()).get('auto_approve_confidence');
    expect(auto).toMatchObject({ state: 'not_built', settable: false });
    expect(auto?.value).toMatch(/off/);
    expect(auto?.value).toMatch(/no threshold/);
    // It names the thing that has to happen first, which is the shadow record.
    expect(auto?.blocked_until).toMatch(/shadow/i);
  });

  it('reports per-message human approval as enforced and not a setting', async () => {
    const human = (await byKey()).get('human_approval');
    expect(human).toMatchObject({ state: 'enforced', settable: false });
    expect(human?.blocked_until).toMatch(/not a setting/i);
  });
});

describe('the pacing numbers come from the rules, not from a second copy', () => {
  it('reports the gap, cadence, ceiling and window as enforced', async () => {
    const m = await byKey();
    expect(m.get('min_gap')).toMatchObject({ state: 'enforced', value: '5 minutes' });
    expect(m.get('per_person_cadence')?.value).toMatch(/once every 3 days, replies exempt/);
    expect(m.get('daily_ceiling')?.value).toMatch(/25 per day/);
    expect(m.get('send_window')?.value).toMatch(/8:00 to 19:00 Central/);
  });

  it('says the gap applies to a person\'s own clicks, because that is surprising', async () => {
    expect((await byKey()).get('min_gap')?.blocked_until).toMatch(/your own clicks/i);
  });
});

describe('a setting that cannot be read is never reported as off', () => {
  it('CONTROL - a readable false really does report off', async () => {
    // Without this, the unreadable case below would pass against a panel that reports
    // `unreadable` for everything.
    const m = await byKey(deps({ getSetting: async () => false }));
    expect(m.get('kill_switch')).toMatchObject({ state: 'off', value: 'not active' });
  });

  it('a throwing read reports unreadable with a null value', async () => {
    const m = await byKey(deps({ getSetting: async () => { throw new Error('db down'); } }));
    expect(m.get('kill_switch')).toMatchObject({ state: 'unreadable', value: null });
    expect(m.get('explorer_growth_send')).toMatchObject({ state: 'unreadable', value: null });
  });

  it('one unreadable setting does not blank the rest of the panel', async () => {
    const controls = await automationControls(
      deps({ getSetting: async () => { throw new Error('db down'); } }),
    );
    expect(controls.filter((c) => c.state === 'enforced').length).toBeGreaterThanOrEqual(5);
  });

  it('reports the kill switch as ACTIVE when it is on, in words a reader cannot misread', async () => {
    const m = await byKey(deps({ getSetting: async () => 'true' }));
    expect(m.get('kill_switch')?.state).toBe('on');
    expect(m.get('kill_switch')?.value).toMatch(/ACTIVE, everything is stopped/);
  });
});

describe('the flag-gated controls', () => {
  it('report off when the master switch is off, whatever the sub-flag says', async () => {
    // The dark-launch rule: a sub-flag on with the master off is still off. Reporting it as on
    // would tell Ali the brain is running when it is not.
    const m = await byKey(deps({
      flags: () => resolveExplorerGrowthFlags({
        EXPLORER_JOURNEY_GOVERNOR_ENABLED: 'true',
        EXPLORER_DRAFT_RENDER_ENABLED: 'true',
      }),
    }));
    expect(m.get('governor')?.state).toBe('off');
    expect(m.get('nightly_render')?.state).toBe('off');
  });

  it('report on when both the master and the sub-flag are on', async () => {
    const m = await byKey(deps({
      flags: () => resolveExplorerGrowthFlags({
        EXPLORER_GROWTH_OS_ENABLED: 'true',
        EXPLORER_JOURNEY_GOVERNOR_ENABLED: 'true',
        EXPLORER_DRAFT_RENDER_ENABLED: 'true',
      }),
    }));
    expect(m.get('governor')?.state).toBe('on');
    expect(m.get('nightly_render')?.state).toBe('on');
  });

  it('says what an off nightly render means for the queue', async () => {
    expect((await byKey()).get('nightly_render')?.value).toMatch(/only fills when a draft is made by hand/);
  });
});

describe('this module cannot set anything', () => {
  const SOURCE = fs.readFileSync(path.join(__dirname, '..', 'outboundAutomationControls.ts'), 'utf8');
  const code = SOURCE.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/.*$/gm, ' ');

  it('CONTROL - the prose really does discuss setting, so the stripping is load-bearing', () => {
    expect(SOURCE).toMatch(/settable/);
    // `settable` is a field name in the code too, so the control is that the WORD "setter" and
    // the write calls below are what the prose discusses and the code does not do.
    expect(SOURCE).toMatch(/no setter in this module/);
    expect(code).not.toMatch(/no setter in this module/);
  });

  it('has no write path of any kind', () => {
    // A threshold that can be set before anything reads it is the first half of a mechanism whose
    // second half is a sender that does not wait for a person.
    expect(code).not.toMatch(/setSetting|updateSetting|\.update\(|\.create\(|\.destroy\(|\.save\(/);
  });

  it('reads sub-flags only through the sanctioned helpers', () => {
    // Reading a sub-flag property straight off the flags object is how a capability activates
    // while the master switch is off, and the dark-launch guard in `config/__tests__` catches it
    // across the whole backend. Asserted here too so the reason sits next to the code it governs.
    //
    // This comment deliberately does NOT spell out one of those property names. That guard is a
    // raw text scan that reads comments as well as code, so naming the property here would trip
    // it from a file that does nothing wrong - and the right response to that is to stop naming
    // it, not to add this file to the guard's exemption list. An exemption is only ever safe for
    // a file that genuinely has no other way to say what it means.
    expect(code).toMatch(/isExplorerFeatureEnabled/);
    expect(code).not.toMatch(/flags\.[a-z]+Enabled\b/);
  });
});
