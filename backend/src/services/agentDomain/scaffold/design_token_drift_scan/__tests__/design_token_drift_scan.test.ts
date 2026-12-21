/**
 * design_token_drift_scan (CC-20261218-cd73): the handler and a full scan on the in-memory fixture.
 * Replaces the emitted scaffold test. The tool returns its report as a JSON string and never throws.
 */
const mockRecorded: Array<{ agentName: string; toolName: string; surface: string }> = [];
jest.mock('../../../../agents/tools/toolInvocationRecorder', () => ({
  withToolRecording: (ctx: { agentName: string; toolName: string; surface: string }, run: () => Promise<unknown>) => { mockRecorded.push(ctx); return run(); },
}));

import { designTokenDriftScan, resolveArgs, AGENT_NAME, type SourceProvider } from '../design_token_drift_scan.handler';
import { ARG_COMMIT, ARG_EXCEPTIONS, ARG_SCOPE, TOOL_NAME, designTokenDriftScanSchema } from '../design_token_drift_scan.schema';
import { RepoReadError, type SourceTree } from '../engine/repoRead';
import { runAudit } from '../engine/runAudit';
import { renderReport } from '../engine/reportRenderer';
import { DecisionIndex } from '../engine/decisions';
import { DOMAIN_AGENT_TOOLS } from '../../../domainAgentTools';
import { DOMAIN_TOOL_EXECUTORS } from '../../../domainToolRunService';
import { TOOL_CAPABILITIES } from '../../../../reese/agentToolCapabilities';
import { ADMIN, CHILD, COMMIT, FILES, FIXTURE_DECISIONS, fixtureLedger, memoryTree } from './fixtureTree';

const NOW = new Date('2026-12-18T15:00:00.000Z');
const args = (over: Record<string, unknown> = {}): Record<string, unknown> =>
  ({ [ARG_COMMIT]: COMMIT, [ARG_SCOPE]: 'whole', [ARG_EXCEPTIONS]: 'L1-48fb4906', ...over });
const from = (tree: SourceTree): SourceProvider => async (_commit, use) => use(tree);
const scan = async (a: Record<string, unknown>, source: SourceProvider = from(memoryTree())): Promise<Record<string, any>> =>
  JSON.parse(await designTokenDriftScan(a, () => NOW, source));
const audit = (files = FILES, scope: Parameters<typeof runAudit>[1] = { kind: 'whole' }) =>
  runAudit(memoryTree(files), scope, new DecisionIndex(fixtureLedger(FIXTURE_DECISIONS, files)));

beforeEach(() => { mockRecorded.length = 0; jest.spyOn(console, 'warn').mockImplementation(() => undefined); });
afterEach(() => jest.restoreAllMocks());

describe('registration', () => {
  it('is on Maru\'s list, has an executor and a capabilities entry that reads code only', () => {
    expect(DOMAIN_AGENT_TOOLS[AGENT_NAME]).toContain(designTokenDriftScanSchema);
    expect(typeof DOMAIN_TOOL_EXECUTORS[TOOL_NAME]).toBe('function');
    expect(TOOL_CAPABILITIES[TOOL_NAME].produces).toEqual([]);
  });
  it('requires all three inputs and limits the exception list to the known one', () => {
    if (designTokenDriftScanSchema.type !== 'function') throw new Error('not a function tool');
    const p = designTokenDriftScanSchema.function.parameters as { required: string[]; properties: Record<string, { enum?: string[] }> };
    expect(p.required).toEqual([ARG_COMMIT, ARG_SCOPE, ARG_EXCEPTIONS]);
    expect(p.properties[ARG_EXCEPTIONS].enum).toEqual(['L1-48fb4906']);
  });
});

describe('resolveArgs (nothing is read for bad input)', () => {
  it.each([
    [{ [ARG_COMMIT]: '48fb4906' }, /40-character/],
    [{ [ARG_COMMIT]: undefined }, /40-character/],
    [{ [ARG_SCOPE]: 'page:../../etc/passwd.ts' }, /must be "whole"/],
    [{ [ARG_SCOPE]: 'page:backend/src/server.ts' }, /must be "whole"/],
    [{ [ARG_SCOPE]: '' }, /must be "whole"/],
    [{ [ARG_EXCEPTIONS]: 'mine' }, /must be one of: L1-48fb4906/],
  ])('%j is refused', async (over, why) => {
    const source = jest.fn();
    const r = await scan(args(over), source as unknown as SourceProvider);
    expect(r).toEqual({ error: 'invalid_input', message: expect.stringMatching(why) });
    expect(source).not.toHaveBeenCalled();
  });
  it('accepts the three scope forms and an upper-case commit', () => {
    expect(resolveArgs(args({ [ARG_COMMIT]: COMMIT.toUpperCase() }))).toEqual(expect.objectContaining({ commit: COMMIT, scope: { kind: 'whole' } }));
    expect(resolveArgs(args({ [ARG_SCOPE]: `page:${ADMIN}` }))).toEqual(expect.objectContaining({ scope: { kind: 'page', path: ADMIN } }));
    expect(resolveArgs(args({ [ARG_SCOPE]: `component:${CHILD}` }))).toEqual(expect.objectContaining({ scope: { kind: 'component', path: CHILD } }));
  });
});

describe('failure paths (the handler never throws)', () => {
  it.each(['UpstreamUnavailable', 'CommitNotFound', 'CommitMismatch'] as const)('%s comes back as repo_unreadable with its class', async (cls) => {
    const r = await scan(args(), async () => { throw new RepoReadError(cls, 'nope'); });
    expect(r).toEqual({ error: 'repo_unreadable', error_class: cls, message: 'nope' });
    expect(String((console.warn as jest.Mock).mock.calls[0][0])).toContain(`"error_class":"${cls}"`);
  });
  it('a defect is "Tool execution failed", without its message', async () => {
    const r = await scan(args(), async () => { throw new TypeError('secret detail'); });
    expect(r.error).toBe('Tool execution failed');
    expect(JSON.stringify(r)).not.toContain('secret detail');
  });
  it('a changed contract stops the scan: every check, no counts', async () => {
    const r = await scan(args(), from(memoryTree({ ...FILES, 'frontend/src/styles/colaberry-platform-tokens.css': ':root { --pf-1: 1; }' })));
    expect(r.status).toBe('stopped');
    expect(r.totals).toBeUndefined();
    expect(r.contract_checks.find((c: { pass: boolean }) => !c.pass).found).toBe('101 / 210 / 1 / 43');
  });
  it('an unreadable in-scope file makes the run incomplete and names it', () => {
    const tree = memoryTree();
    // Readable while the file set is built (first read), unreadable when it is scanned.
    let reads = 0;
    const once: SourceTree = { ...tree, readText: (p) => (p === CHILD && ++reads > 1 ? null : tree.readText(p)) };
    const a = runAudit(once, { kind: 'whole' }, new DecisionIndex(fixtureLedger(FIXTURE_DECISIONS)));
    expect(a.status).toBe('incomplete');
    if (a.status !== 'stopped') expect(a.notScanned).toEqual([CHILD]);
  });
  it('a scope path outside the signed scope is a stop, not an empty report', async () => {
    const r = await scan(args({ [ARG_SCOPE]: 'component:frontend/src/pages/Public.tsx' }));
    expect(r).toEqual(expect.objectContaining({ status: 'stopped', reason: expect.stringMatching(/not inside the signed scope/) }));
  });
});

describe('a full scan of the fixture', () => {
  const report = renderReport(audit(), NOW) as Record<string, any>;
  it('reports the four parts with the recorded decisions applied', () => {
    expect(report.status).toBe('complete');
    expect(report.totals.confirmed_drift).toEqual({ exact: 2, exact_ambiguous: 1, total: 3 });
    expect(report.totals.near_for_review).toBe(1);
    expect(report.totals.gaps).toBe(1);
    expect(report.totals.open_exceptions).toEqual({ total: 1, by_id: { 'EX-2': 1 } });
    expect(report.totals.reported_only.dataviz_A1).toEqual({ total: 1, exact: 0, gap: 1 });
  });
  it('an occurrence nobody decided is reported as no-record, never classified', () => {
    expect(report.totals.no_recorded_decision).toBe(1);
    expect(report.needs_a_person.no_recorded_decision[0].value).toBe('#ABCDEF');
  });
  it('gives file and line for every finding, gaps first', () => {
    expect(report.files[report.gaps_first[0].at[0].split(':')[0]]).toBe(ADMIN);
    expect(report.gaps_first[0]).toEqual(expect.objectContaining({ value: '#123456', at: [expect.stringMatching(/:6$/)] }));
  });
  it('counts spacing by value, the D9 legacy reads, and the fallbacks', () => {
    expect(report.spacing.by_value).toEqual([
      { px: 13, count: 2, shared: 1, outcome: 'gap', token: null },
      { px: 16, count: 2, shared: 1, outcome: 'exact', token: '--space-4' },
    ]);
    expect(report.totals.reported_only.legacy_references_D9).toEqual({ reads: 1, names_declared: 101, names_read: 1, files: 1 });
    expect(report.totals.reported_only.fallbacks).toEqual(expect.objectContaining({ pairs: 1, equal: 1 }));
  });
  it('suggests changes only for exact admin-only matches, and says it applied none', () => {
    expect(report.suggested_changes.changes).toEqual([{ file: ADMIN, line: 3, raw: '#111111', token: 'var(--text-primary)' }]);
    expect(report.judgment).toMatch(/Nothing in the product was changed/);
  });
  it('page scope is the page and what it imports; component scope is one file', () => {
    const page = audit(FILES, { kind: 'page', path: ADMIN });
    const one = audit(FILES, { kind: 'component', path: CHILD });
    if (page.status === 'stopped' || one.status === 'stopped') throw new Error('stopped');
    expect(page.filesInScope).toBe(3);
    expect(one.filesInScope).toBe(1);
    expect(one.colours.map((c) => c.kind)).toEqual(['dataviz', 'unresolved']);
  });
});

describe('through the handler', () => {
  it('with the L1 list on a commit it was not decided for, nothing is guessed: every colour is no-record', async () => {
    const r = await scan(args());
    expect(r.status).toBe('complete');
    expect(r.totals.no_recorded_decision).toBe(r.totals.colour_occurrences);
    expect(r.totals.confirmed_drift.total).toBe(0);
    expect(mockRecorded).toEqual([{ agentName: AGENT_NAME, toolName: TOOL_NAME, surface: 'agent_domain_tool' }]);
  });
  it('is idempotent: the same commit and inputs give the same report', async () => {
    expect(await designTokenDriftScan(args(), () => NOW, from(memoryTree()))).toBe(await designTokenDriftScan(args(), () => NOW, from(memoryTree())));
  });
});
