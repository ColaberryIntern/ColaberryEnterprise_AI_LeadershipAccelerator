/**
 * The product demo (STORY-950) on the platform build path, 2026-12-11.
 *
 * Ali, 11 Dec: a client intake should produce "your Command Center, your Customer and Mgmt Demo".
 * Until this change only a student's build had the product demo brief; the ~$2 platform build made
 * the first two surfaces. These tests pin the four places the third surface had to be taught:
 * what may be uploaded, what the builder is told, where it is served, and what the portal links.
 */
jest.mock('../../../../config/env', () => ({ env: { jwtSecret: 'test-secret', platformBuildProductDemo: true } }));
jest.mock('../../commandCenterStory', () => ({ commandCenterPrompt: jest.fn(() => 'STUDENT CC BRIEF') }));
jest.mock('../../connectedDemoStory', () => ({ connectedDemoPrompt: jest.fn(() => 'STUDENT DEMO BRIEF') }));
jest.mock('../../productDemoStory', () => ({ productDemoPrompt: jest.fn(() => 'STUDENT PRODUCT DEMO BRIEF') }));
const mockSummary = jest.fn();
const mockRun = jest.fn();
jest.mock('../artifactStore', () => ({ activeArtifactSummary: (...a: unknown[]) => mockSummary(...a) }));
jest.mock('../runStore', () => ({ latestRunForProject: (...a: unknown[]) => mockRun(...a) }));
jest.mock('../viewToken', () => ({ mintViewToken: () => 'TOKEN', VIEW_TOKEN_TTL_SECONDS: 3600 }));

import {
  checkUpload, checkProductDemo, PLATFORM_BUILD_MAX_PRODUCT_DEMO_BYTES, PRODUCT_DEMO_UPLOAD_PATH,
} from '../uploadContract';
import { platformProductDemoPrompt, PLATFORM_BUILD_DONE } from '../prompts';
import { ENTERPRISE_LOCKUP_HTML } from '../../colaberryMark';
import { resolveServePath } from '../serveMap';
import { platformBuildForPortal } from '../portalView';

/*
 * Carries the Colaberry Enterprise lockup, because since 2026-12-12 a product demo without it is
 * refused: the brief supplies the geometry and the contract checks for it, after a page shipped
 * with an invented glyph beside our name. A fixture that still passed without the mark would be
 * testing a contract this repository no longer has.
 */
const PAGE = `<!doctype html><html><head><title>pd</title></head><body>${ENTERPRISE_LOCKUP_HTML}<svg></svg></body></html>`;
const cc = { 'index.html': '<!doctype html><html><body>cc</body></html>' };

describe('upload: the product demo is optional and judged on its own', () => {
  it('accepts a self-contained page beside the Command Center', () => {
    const r = checkUpload({ files: { ...cc, [PRODUCT_DEMO_UPLOAD_PATH]: PAGE } });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.accepted.productDemo).toBe(PAGE);
      expect(r.accepted.productDemoProblems).toEqual([]);
      expect(r.accepted.commandCenter['index.html']).toBeDefined();
    }
  });

  it('absent is not a problem: a build that was not asked for one uploads none', () => {
    const r = checkUpload({ files: cc });
    expect(r.ok && r.accepted.productDemo).toBeNull();
    expect(r.ok && r.accepted.productDemoProblems).toEqual([]);
  });

  it('refuses an <img>, keeps the Command Center, and says why', () => {
    const r = checkUpload({ files: { ...cc, [PRODUCT_DEMO_UPLOAD_PATH]: PAGE.replace('<svg></svg>', '<img src="logo.png">') } });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.accepted.productDemo).toBeNull();
      expect(r.accepted.productDemoProblems.map((p) => p.problem).join()).toMatch(/<img>/);
      expect(Object.keys(r.accepted.commandCenter)).toEqual(['index.html']);
    }
  });

  it('refuses a page that is not HTML, and one over the limit (boundary: the limit itself passes)', () => {
    expect(checkProductDemo('just text').problems.map((p) => p.problem).join()).toMatch(/not an HTML document/);
    const at = PAGE + ' '.repeat(PLATFORM_BUILD_MAX_PRODUCT_DEMO_BYTES - Buffer.byteLength(PAGE));
    expect(checkProductDemo(at).html).toBe(at);
    expect(checkProductDemo(`${at} `).problems.map((p) => p.problem).join()).toMatch(/limit is 250000/);
  });

  it('does not count "<image" inside SVG as an <img> element', () => {
    expect(checkProductDemo(PAGE.replace('<svg></svg>', '<svg><image href="#a"/></svg>')).problems).toEqual([]);
  });

  it('still refuses any other path under product-demo/, so it cannot carry extra files', () => {
    const r = checkUpload({ files: { ...cc, 'product-demo/app.js': 'x' } });
    expect(r.ok).toBe(false);
  });
});

describe('the brief the builder is given', () => {
  const plan = { project_name: 'x', releases: [], stories: [], requirements: [] } as any;
  const p = platformProductDemoPrompt(plan, { setupRetired: true });

  it('puts the unattended rules first and the unchanged student brief after them', () => {
    expect(p.startsWith('# PLATFORM BUILD MODE')).toBe(true);
    expect(p.indexOf('THIS BLOCK WINS')).toBeLessThan(p.indexOf('STUDENT PRODUCT DEMO BRIEF'));
    expect(p).toContain(PLATFORM_BUILD_DONE);
  });

  it('names the one output, forbids <img>, and states the size limit', () => {
    expect(p).toContain(PRODUCT_DEMO_UPLOAD_PATH);
    expect(p).toMatch(/no `<img>` element anywhere/);
    expect(p).toContain('250,000 bytes');
  });

  it('links BOTH other surfaces, at the paths that resolve here', () => {
    // REVERSED 2026-12-12. This test used to assert the opposite, pinning Ali's 29 Nov rule that
    // a client is shown the demo but never the Command Center. He reversed it after the first
    // enterprise run: "yes link the command center too". The old rule also contradicted
    // PRODUCT_DEMO_ACCEPTANCE, which requires both links, so no platform product demo could pass
    // its own graded criterion. Kept rather than deleted so the reversal is visible in the suite.
    expect(p).toContain('`../demo/`');
    expect(p).toContain('the Command Center as `../`');
    expect(p).not.toMatch(/Do NOT link to the Command Center/);
  });

  it('wears the Enterprise chrome, never the training red, and guesses no client colors', () => {
    expect(p).toContain('#2E6A86');
    expect(p).toMatch(/do not guess theirs/);
  });
});

describe('where it is served', () => {
  it('serves product-demo/ and its index, and redirects the bare path so relative links work', () => {
    expect(resolveServePath('product-demo/')).toEqual({ kind: 'product_demo' });
    expect(resolveServePath('product-demo/index.html')).toEqual({ kind: 'product_demo' });
    expect(resolveServePath('product-demo')).toEqual({ kind: 'redirect', to: 'product-demo/' });
  });

  it('serves nothing else under product-demo/, and no traversal', () => {
    expect(resolveServePath('product-demo/app.js')).toBeNull();
    expect(resolveServePath('product-demo/../index.html')).toBeNull();
  });
});

describe('what the portal links', () => {
  beforeEach(() => { mockRun.mockResolvedValue({ status: 'uploaded' }); });

  it('links the product demo beside the other two when the build made one', async () => {
    mockSummary.mockResolvedValue({
      command_center: { version: 1, built_at: '2026-12-11T00:00:00Z' }, demo: { version: 1 }, product_demo: { version: 1 },
    });
    expect(await platformBuildForPortal('p')).toMatchObject({
      demo_url: '/api/platform-view/TOKEN/demo/', product_demo_url: '/api/platform-view/TOKEN/product-demo/', product_demo_version: 1,
    });
  });

  it('no product demo, no link (every build before this change)', async () => {
    mockSummary.mockResolvedValue({ command_center: { version: 1, built_at: '2026-12-11T00:00:00Z' }, demo: { version: 1 }, product_demo: null });
    expect(await platformBuildForPortal('p')).toMatchObject({ product_demo_url: null, product_demo_version: null });
  });
});
