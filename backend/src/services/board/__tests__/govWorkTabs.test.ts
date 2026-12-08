/** GV2.1: the three gated work tabs. Pure: each gate, the reasons, stored instructions on reopen, boundaries. */
import { centralTime, computeWorkTabs, isWorkTabKey, workTabInstructions, WORK_TABS, type StepStatus } from '../govWorkTabs';

const CTX = { projectId: '11111111-2222-4333-8444-555555555555', title: 'City of Herriman ERP' };
const ALL = ['STORY-P1', 'STORY-P2', 'STORY-P3', 'STORY-P4', 'STORY-P5', 'STORY-P6', 'STORY-P7', 'STORY-P8'];
const steps = (verified: string[]): StepStatus[] => ALL.map((id) => ({ storyId: id, verified: verified.includes(id) }));
const states = (t: ReturnType<typeof computeWorkTabs>) => t.map((x) => x.state);

describe('computeWorkTabs gates', () => {
  it('nothing verified: Orient open, Draft and Package locked with the reason', () => {
    const t = computeWorkTabs(CTX, steps([]), []);
    expect(states(t)).toEqual(['open', 'locked', 'locked']);
    expect(t[1].lockedReason).toBe("Opens when Orient's steps verify: P1 is not verified yet.");
    expect(t[2].lockedReason).toBe("Opens when Draft's steps verify: P3 is not verified yet.");
    expect(t[0].instructions).toContain('Gov contract work tab 1 of 3: Orient (P1-P2)');
    expect(t[1].instructions).toBeNull();
  });
  it('Draft cannot open before Orient verifies: P1 alone is not enough', () => {
    const t = computeWorkTabs(CTX, steps(['STORY-P1']), []);
    expect(states(t)).toEqual(['open', 'locked', 'locked']);
    expect(t[1].lockedReason).toContain('P2 is not verified yet');
  });
  it('Orient verified: Orient done, Draft open, Package locked', () => {
    expect(states(computeWorkTabs(CTX, steps(['STORY-P1', 'STORY-P2']), []))).toEqual(['done', 'open', 'locked']);
  });
  it('Draft verified: Package open; all of P5-P7 verified: all done (P8 is never needed)', () => {
    expect(states(computeWorkTabs(CTX, steps(['STORY-P1', 'STORY-P2', 'STORY-P3', 'STORY-P4']), []))).toEqual(['done', 'done', 'open']);
    expect(states(computeWorkTabs(CTX, steps(ALL.slice(0, 7)), []))).toEqual(['done', 'done', 'done']);
  });
  it('a later step verified out of order never opens a tab early (P3 + P4 without P2)', () => {
    expect(states(computeWorkTabs(CTX, steps(['STORY-P1', 'STORY-P3', 'STORY-P4']), []))).toEqual(['open', 'locked', 'locked']);
  });
});

describe('boundaries', () => {
  it('no steps on file: every tab locked; Orient says which steps are missing', () => {
    const t = computeWorkTabs(CTX, [], []);
    expect(states(t)).toEqual(['locked', 'locked', 'locked']);
    expect(t[0].lockedReason).toBe("This contract's P1, P2 steps are not on file yet. Ask Ali to rebuild the contract's project.");
    expect(t.every((x) => x.instructions === null)).toBe(true);
  });
  it('one step missing is not "done": the next tab stays locked', () => {
    const s = steps(['STORY-P1']).filter((x) => x.storyId !== 'STORY-P2');
    const t = computeWorkTabs(CTX, s, []);
    expect(t[0].state).toBe('locked'); expect(t[0].lockedReason).toContain('P2 step is not on file');
    expect(t[1].state).toBe('locked');
  });
  it('extra rows (other stories, duplicates) are ignored; many steps in any order give the same answer', () => {
    const noisy = [...steps(['STORY-P1', 'STORY-P2']).reverse(), { storyId: 'STORY-000', verified: true }, { storyId: 'STORY-900', verified: false }];
    expect(states(computeWorkTabs(CTX, noisy, []))).toEqual(['done', 'open', 'locked']);
  });
  it('exactly three tabs, in order, with their step ranges', () => {
    const t = computeWorkTabs(CTX, steps([]), []);
    expect(t.map((x) => [x.key, x.range, x.steps.map((s) => s.storyId)])).toEqual([
      ['orient', 'P1-P2', ['STORY-P1', 'STORY-P2']], ['draft', 'P3-P4', ['STORY-P3', 'STORY-P4']], ['package', 'P5-P7', ['STORY-P5', 'STORY-P6', 'STORY-P7']]]);
  });
});

describe('opened tabs and instructions', () => {
  const rec = { id: 'r1', tab: 'orient' as const, openedBy: 'omolola@gmail.com', openedAt: '2026-12-08T15:40:00.000Z', instructions: 'THE STORED PROMPT' };
  it('an opened tab reopens with the instructions it was opened with, and when (Central)', () => {
    const t = computeWorkTabs(CTX, steps(['STORY-P1']), [rec]);
    expect(t[0].instructions).toBe('THE STORED PROMPT');
    expect(t[0].opened).toEqual({ id: 'r1', openedBy: 'omolola@gmail.com', openedAt: rec.openedAt, openedAtCt: 'Dec 8, 9:40 AM CT' });
  });
  it('the instructions name each step, the done rule, what opens next, and P8 as Ali\'s on the last tab', () => {
    const o = workTabInstructions(WORK_TABS[0], CTX, steps(['STORY-P1']));
    expect(o).toContain('STORY-P1: P1 - Orient to the pursuit (already verified)');
    expect(o).toContain('City of Herriman ERP');
    expect(o).toContain('the Draft tab opens');
    expect(o).toContain('DRAFT sent to Ali');
    const p = workTabInstructions(WORK_TABS[2], CTX, steps([]));
    expect(p).toContain('STORY-P7'); expect(p).not.toContain('STORY-P8:'); expect(p).toContain("P8 (mark submitted) is Ali's");
  });
  it('isWorkTabKey and centralTime refuse junk', () => {
    expect(['orient', 'draft', 'package', 'submit', '', null].map(isWorkTabKey)).toEqual([true, true, true, false, false, false]);
    expect(centralTime('not a date')).toBe('');
  });
});
