jest.mock('../../commandCenterStory', () => ({ commandCenterPrompt: jest.fn(() => 'STUDENT CC BRIEF') }));
jest.mock('../../connectedDemoStory', () => ({ connectedDemoPrompt: jest.fn(() => 'STUDENT DEMO BRIEF') }));

import { platformCommandCenterPrompt, platformDemoPrompt, PLATFORM_BUILD_DONE } from '../prompts';
import { PLATFORM_BUILD_MAX_DEMO_BYTES } from '../uploadContract';

const plan = { project_name: 'x', releases: [], stories: [], requirements: [] } as any;

describe('platform build prompts', () => {
  it('put the unattended rules FIRST and the unchanged student brief after them', () => {
    const p = platformCommandCenterPrompt(plan, null, { projectId: 'p' });
    expect(p.startsWith('# PLATFORM BUILD MODE')).toBe(true);
    expect(p.indexOf('THIS BLOCK WINS')).toBeLessThan(p.indexOf('STUDENT CC BRIEF'));
    expect(p).toContain(PLATFORM_BUILD_DONE);
    expect(p).toMatch(/Never stop to ask/);
    expect(p).toMatch(/Do not run git/);
    expect(p).toMatch(/localStorage/);
  });

  it('limits the demo brief to the spec, and forbids a Command Center link it cannot honour', () => {
    /*
     * This asserted the brief said to set `app.command_center_href` to `../index.html`, which
     * is correct inside a student's own repository and wrong for a platform build: the demo is
     * served unauthenticated at `/api/public/demo/:token`, where that path resolves to
     * `/api/public/demo/`. The only real destination is the portal project page, behind a
     * login, so the link would send a prospect with no account to a sign-in screen.
     *
     * Ali's decision on 2026-11-29 was to drop the link here rather than point it at a door
     * the reader cannot open. A visual audit had been failing on this across all ten screens.
     */
    const d = platformDemoPrompt(plan);
    expect(d.indexOf('demo/demo-spec.json')).toBeLessThan(d.indexOf('STUDENT DEMO BRIEF'));
    expect(d).toMatch(/Do not write `demo\/index.html`/);
    expect(d).toMatch(/Do NOT set `app.command_center_href`/);
    expect(d).toContain('no account');
    // And the old instruction is gone, not merely contradicted later in the same brief.
    expect(d).not.toContain('`../index.html`');
  });

  it('names the demo spec size limit, the same number the upload enforces (Middlesex lost its demo at 204,601 bytes)', () => {
    const d = platformDemoPrompt(plan);
    expect(d).toContain(`over ${PLATFORM_BUILD_MAX_DEMO_BYTES.toLocaleString('en-US')} bytes`);
    expect(d).toMatch(/under 180 KB/);
    expect(d.indexOf('under 180 KB')).toBeLessThan(d.indexOf('STUDENT DEMO BRIEF'));
  });

  it('paints a platform build in the ENTERPRISE accent, not the student training brand', () => {
    /*
     * The scaffold defaults to the Colaberry Training cherry because it was written for a
     * student's capstone in their own repository. A platform build has the other reader: a
     * client on a first sales call. Without this line the training red reaches a prospect.
     */
    const d = platformDemoPrompt(plan);
    expect(d).toContain('#2E6A86');
    expect(d).toMatch(/Colaberry Enterprise accent/);
    expect(d).toMatch(/not a student/);
  });

  it('only ever ask for file types nginx routes to the backend', () => {
    const p = platformCommandCenterPrompt(plan, null);
    expect(p).toMatch(/Write only `\.html`, `\.css`, `\.js`, `\.json` or `\.md` files/);
  });
});
