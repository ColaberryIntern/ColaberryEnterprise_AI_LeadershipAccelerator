/**
 * Global Jest setup. react-scripts picks this file up automatically when it exists
 * (`setupFilesAfterEnv`), which is why there is no config change beside it.
 *
 * ── WHY IT EXISTS: react-markdown is ESM and this repo cannot transform it ───────
 *
 * `react-markdown` v10 and `remark-gfm` v4 are pure ESM with a large transitive tree
 * (unified, remark, micromark, vfile). CRA's default Jest config does not transform
 * anything in `node_modules`, and this repo has **no `transformIgnorePatterns` override**,
 * so any test that renders a component importing them dies with
 * `SyntaxError: Unexpected token 'export'` before a single assertion runs.
 *
 * `AgentTalkTab.test.tsx` already names this: *"a real, pre-existing gap RecordProse.tsx's
 * own untested consumers never surfaced"*. On 2026-11-13 `ProjectWorkspacePage` became such
 * a consumer -- it now renders the story brief through `RecordProse`, because the brief is
 * generated Markdown and a bare `<p>` showed every `**` literally -- and the gap surfaced
 * as five whole suites failing to load.
 *
 * Mocking here rather than in each suite: `jest.mock` is hoisted per file, so a shared
 * helper module would only work when its import happened to precede the component's. A
 * setup file has no ordering to get wrong, and it covers suites written later that would
 * otherwise rediscover this the same way.
 *
 * ── WHAT THIS DOES NOT FIX ──────────────────────────────────────────────────────
 *
 * The real remedy is a `transformIgnorePatterns` override so the ESM is transformed and
 * Markdown genuinely renders under test. That is a wider change -- it pulls a large
 * dependency tree through Babel on every run -- and it is deliberately NOT bundled into a
 * fix for the story brief. **So Markdown rendering remains unverified by tests**: bold,
 * lists and preserved line breaks are checked in production, the same as any other purely
 * visual behaviour this suite cannot assert on. The passthrough below keeps the text
 * itself assertable, which is what the brief tests actually need.
 */

jest.mock('react-markdown', () => ({
  __esModule: true,
  default: ({ children }: { children: string }) => children,
}));

jest.mock('remark-gfm', () => ({ __esModule: true, default: () => {} }));

// RecordProse also loads this local plugin, which imports from the same ESM tree.
jest.mock('./utils/remarkPreserveGeneratedLineBreaks', () => ({
  __esModule: true,
  remarkPreserveGeneratedLineBreaks: () => {},
}));

/*
 * ── NO LIVE CAMPUS NETWORK READS UNDER TEST ─────────────────────────────────────
 *
 * About forty campus suites render the map, phone, board or arrival panel without mocking
 * the reads behind them: Colaberry TV's on-air list (`useTvPeek` -> `getTv`) and the arrival
 * facts (`campusFacts` -> `getNextSession`, `fetchPublicEvents`). Each one fired a REAL axios
 * request that failed (no server) only after its suite had finished, so the failure's
 * console.warn landed as "Cannot log after tests are done": 16 of them per CI run.
 *
 * That is not just noise. Jest's frozen console sets `process.exitCode = 1` when something
 * logs after teardown, and on 2026-12-09 the Frontend unit tests job exited 1 three times
 * with every suite passing (PR #4802 runs 48376824056 x2 and 48382142618).
 *
 * The stub never settles, which is exactly what those suites saw before: the request was
 * still in flight while every assertion ran. Nothing reaches the network, and nothing settles
 * after teardown. Plain functions, not jest.fn: CRA's `resetMocks` would strip a jest.fn's
 * implementation before each test. A suite that cares about these reads keeps mocking them
 * itself (colaberryNow, auditorium, cubicles, pathAhead, EventsPage.hubCard), and its own
 * jest.mock replaces this one.
 *
 * A suite that needs these to resolve must jest.mock them itself; an unmocked await of these
 * will hang, by design.
 */
jest.mock('./services/colaberryTvApi', () => ({
  ...jest.requireActual('./services/colaberryTvApi'),
  getTv: () => new Promise(() => {}),
}));

jest.mock('./services/onboardingApi', () => ({
  ...jest.requireActual('./services/onboardingApi'),
  getNextSession: () => new Promise(() => {}),
  fetchPublicEvents: () => new Promise(() => {}),
}));

export {};
