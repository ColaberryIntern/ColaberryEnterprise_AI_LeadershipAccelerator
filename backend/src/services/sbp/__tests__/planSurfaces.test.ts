/**
 * planSurfaces - reading what a plan describes, and refusing to invent what it does not.
 *
 * The defect this pins: on 2026-12-13 Kahn Mechanical Contractors' deck still told the client
 * nothing about what they were getting, because their plan carries no `form_factor` and the brief
 * said only "Not established." The plan describes eight workspaces and a headless job. Reading
 * that is not guessing, and this suite is the line between the two.
 *
 * Ali: "This doesn't show what we are building for them."
 */
import type { BuildPlan, PlanStory } from '../planContract';
import {
  deriveSurfaces, describeSurfaces, headlessStories, placeNames, workspaceStories,
} from '../planSurfaces';

const story = (id: string, kind: 'workspace' | 'headless' | null, ref: string, title = id): PlanStory => ({
  id,
  title,
  release: 'r0',
  acceptance: ['Given a thing, when it happens, then it works.'],
  ...(kind === null ? {} : { workspace: { kind, ref, action: null } }),
} as unknown as PlanStory);

const planOf = (stories: PlanStory[]): BuildPlan => ({
  project_name: 'Maintenance Agreement Automation System',
  descriptor: 'service contract operations',
  requirements: [],
  releases: [],
  stories,
} as unknown as BuildPlan);

/** Kahn's real shape: 7 distinct dashboards across several stories each, plus one headless job. */
const kahn = (): BuildPlan => planOf([
  story('STORY-001', 'workspace', 'Dispatcher Dashboard'),
  story('STORY-002', 'workspace', 'Dispatcher Dashboard'),
  story('STORY-003', 'workspace', 'Invoice Management'),
  story('STORY-004', 'workspace', 'Service Manager Dashboard'),
  story('STORY-005', 'workspace', 'Call Intake Dashboard'),
  story('STORY-006', 'workspace', 'Call Tracking Dashboard'),
  story('STORY-007', 'workspace', 'Response Time Tracker'),
  story('STORY-008', 'workspace', 'User Interface'),
  story('STORY-009', 'headless', 'invoice-dispatch', 'Invoice Dispatch Job'),
]);

describe('the two predicates, which are the definition of a surface', () => {
  it('a story with no workspace at all is headless, not a screen', () => {
    const p = planOf([story('STORY-001', null, ''), story('STORY-002', 'workspace', 'Desk')]);
    expect(workspaceStories(p).map((s) => s.id)).toEqual(['STORY-002']);
    expect(headlessStories(p).map((s) => s.id)).toEqual(['STORY-001']);
  });

  it('every story is accounted for by exactly one of the two', () => {
    const p = kahn();
    expect(workspaceStories(p).length + headlessStories(p).length).toBe((p.stories ?? []).length);
  });

  it('an empty plan yields no stories of either kind', () => {
    const p = planOf([]);
    expect(workspaceStories(p)).toEqual([]);
    expect(headlessStories(p)).toEqual([]);
  });
});

describe('placeNames collapses stories to the screens they happen in', () => {
  it('counts distinct places, not stories', () => {
    const p = kahn();
    expect((p.stories ?? []).length).toBe(9);
    expect(placeNames(p)).toHaveLength(7);
  });

  it('keeps the order the plan first mentions each place', () => {
    expect(placeNames(kahn())[0]).toBe('Dispatcher Dashboard');
  });

  it('names an unnamed workspace rather than dropping it', () => {
    expect(placeNames(planOf([story('STORY-001', 'workspace', '   ')]))).toEqual(['Unnamed workspace']);
  });
});

describe('deriveSurfaces reads the plan and nothing more', () => {
  it('finds the screens and the no-screen work separately', () => {
    const s = deriveSurfaces(kahn());
    expect(s.map((x) => x.kind)).toEqual(['web_app', 'headless_service']);
    expect(s[0].places).toHaveLength(7);
    expect(s[1].places).toEqual(['Invoice Dispatch Job']);
  });

  it('NEVER claims a device or platform the plan did not name', () => {
    const kinds = deriveSurfaces(kahn()).map((x) => x.kind);
    expect(kinds).not.toContain('mobile_app');
    expect(kinds).not.toContain('portal');
    expect(kinds).not.toContain('browser_extension');
    expect(kinds).not.toContain('embedded_widget');
  });

  it('a plan with only headless work yields no web app', () => {
    const s = deriveSurfaces(planOf([story('STORY-001', 'headless', 'sweep', 'Nightly sweep')]));
    expect(s.map((x) => x.kind)).toEqual(['headless_service']);
  });

  it('an empty plan derives NOTHING rather than a default', () => {
    expect(deriveSurfaces(planOf([]))).toEqual([]);
  });
});

describe('describeSurfaces says it in words a client can repeat', () => {
  it('names both parts with their real counts', () => {
    const d = describeSurfaces(kahn());
    expect(d).toContain('7 screens your team opens in a browser');
    expect(d).toContain('1 piece of work that runs with no screen at all');
  });

  it('uses no vocabulary from the form-factor enum', () => {
    const d = describeSurfaces(kahn()) ?? '';
    expect(d).not.toMatch(/web_app|headless_service|form.?factor/i);
  });

  it('is singular when there is one of a thing', () => {
    const d = describeSurfaces(planOf([
      story('STORY-001', 'workspace', 'Desk'),
      story('STORY-002', 'headless', 'job', 'A job'),
    ])) ?? '';
    expect(d).toContain('1 screen your team opens');
    expect(d).toContain('1 piece of work');
    expect(d).not.toContain('screens');
    expect(d).not.toContain('pieces');
  });

  it('returns null for an empty plan, so no caller can print a sentence about zero things', () => {
    expect(describeSurfaces(planOf([]))).toBeNull();
  });
});
