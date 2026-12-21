/**
 * read_curriculum_health_snapshots (CC-20261203-q7dn). The approved bar: "10 of 10 answers match
 * the Health tab, and a scan older than 10 minutes is reported stale every time".
 */
const mockFindAll = jest.fn();
jest.mock('../../../../../models/OrchestrationHealth', () => ({ __esModule: true, default: { findAll: (...a: unknown[]) => mockFindAll(...a) } }));
const mockRecorded: Array<{ agentName: string; toolName: string; surface: string }> = [];
jest.mock('../../../../agents/tools/toolInvocationRecorder', () => ({
  withToolRecording: (ctx: { agentName: string; toolName: string; surface: string }, run: () => Promise<unknown>) => { mockRecorded.push(ctx); return run(); },
}));

import * as fs from 'fs';
import * as path from 'path';
import { readCurriculumHealthSnapshots, resolveLimit, summarizeSnapshots, type SnapshotRow } from '../read_curriculum_health_snapshots.handler';
import { readCurriculumHealthSnapshotsSchema, TOOL_NAME } from '../read_curriculum_health_snapshots.schema';
import { DOMAIN_AGENT_TOOLS, domainAgentToolNames } from '../../../domainAgentTools';
import { TOOL_CAPABILITIES } from '../../../../reese/agentToolCapabilities';

const NOW = new Date('2026-12-03T18:00:00.000Z');
const ago = (min: number): Date => new Date(NOW.getTime() - min * 60000);
const row = (min: number, status = 'healthy', score = 92, findings: SnapshotRow['findings'] = []): SnapshotRow =>
  ({ scan_timestamp: ago(min), health_score: score, status, component_scores: { agents: 90 }, findings });
type Ok = Extract<ReturnType<typeof summarizeSnapshots>, { status: 'ok' }>;
const ok = (r: ReturnType<typeof summarizeSnapshots>): Ok => { expect(r).toHaveProperty('status', 'ok'); return r as Ok; };

beforeEach(() => { mockFindAll.mockReset(); mockRecorded.length = 0; });

describe('summarizeSnapshots (pure)', () => {
  it('happy path: the newest row is the answer, fresh within the schedule, no change, no gaps', () => {
    const r = ok(summarizeSnapshots([row(2), row(7), row(12)], NOW));
    expect(r.latest).toEqual(expect.objectContaining({ scanned_at: ago(2).toISOString(), health_score: 92, status: 'healthy', findings_total: 0 }));
    expect(r.freshness).toEqual({ age_minutes: 2, schedule_minutes: 5, stale_after_minutes: 10, overdue: false });
    expect(r.last_status_change).toBeNull();
    expect(r.last_status_change_note).toMatch(/healthy in all 3 scans/);
    expect(r.gaps).toEqual([]);
    expect(r.scans_examined).toBe(3);
  });

  it('stale every time: overdue strictly past 10 minutes, not at exactly 10', () => {
    expect(ok(summarizeSnapshots([row(10)], NOW)).freshness.overdue).toBe(false);
    expect(ok(summarizeSnapshots([row(10.01)], NOW)).freshness.overdue).toBe(true);
    expect(ok(summarizeSnapshots([row(600)], NOW)).freshness).toEqual(expect.objectContaining({ overdue: true, age_minutes: 600 }));
  });

  it('input order does not matter: the newest scan is used', () => {
    expect(ok(summarizeSnapshots([row(30), row(1, 'critical', 40), row(15)], NOW)).latest.status).toBe('critical');
  });

  it('reports when the status last changed, and from what', () => {
    const r = ok(summarizeSnapshots([row(1, 'degraded', 70), row(6, 'degraded', 72), row(11, 'healthy'), row(16, 'critical', 30)], NOW));
    expect(r.last_status_change).toEqual({ at: ago(6).toISOString(), from: 'healthy', to: 'degraded' });
    expect(r.last_status_change_note).toBeNull();
  });

  it('finds gaps longer than 10 minutes between scans', () => {
    const r = ok(summarizeSnapshots([row(1), row(6), row(46), row(51)], NOW));
    expect(r.gaps).toEqual([{ after: ago(46).toISOString(), before: ago(6).toISOString(), minutes: 40 }]);
  });

  it('boundary: no rows is no_data, never an invented healthy answer', () => {
    expect(summarizeSnapshots([], NOW)).toEqual(expect.objectContaining({ status: 'no_data' }));
  });

  it('boundary: findings are capped at 20 but the total is kept; null findings are treated as none', () => {
    const many = Array.from({ length: 25 }, (_, i) => ({ severity: 'warning', category: 'c', message: `m${i}` }));
    const r = ok(summarizeSnapshots([row(1, 'degraded', 60, many), { ...row(6), findings: null, component_scores: null }], NOW));
    expect(r.latest.findings).toHaveLength(20);
    expect(r.latest.findings_total).toBe(25);
    expect(r.recent[1].findings_count).toBe(0);
  });
});

describe('resolveLimit', () => {
  it.each([
    [undefined, 20, null], [5, 5, null], ['7', 7, null], [100, 100, null],
    [0, 1, 'at least 1'], [-3, 1, 'at least 1'], [500, 100, 'capped at 100'], [2.5, 20, 'whole number'], ['abc', 20, 'whole number'],
  ])('%p -> %p', (raw, limit, note) => {
    const r = resolveLimit(raw);
    expect(r.limit).toBe(limit);
    if (note) expect(r.note).toContain(note); else expect(r.note).toBeNull();
  });
});

describe('readCurriculumHealthSnapshots (the tool)', () => {
  it('reads the newest N scans, read only, and is recorded against PlatformDomainAgent', async () => {
    mockFindAll.mockResolvedValue([row(3)]);
    const out = JSON.parse(await readCurriculumHealthSnapshots({ limit: 5 }, () => NOW));
    expect(out.status).toBe('ok');
    expect(mockFindAll).toHaveBeenCalledWith(expect.objectContaining({ order: [['scan_timestamp', 'DESC']], limit: 5, raw: true }));
    expect(mockRecorded).toEqual([{ agentName: 'PlatformDomainAgent', toolName: TOOL_NAME, surface: 'agent_domain_tool' }]);
  });

  it('failure path: a database error becomes an error payload, never a throw', async () => {
    mockFindAll.mockRejectedValue(new Error('connection terminated'));
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const out = JSON.parse(await readCurriculumHealthSnapshots({}, () => NOW));
    expect(out).toEqual({ error: 'Tool execution failed', message: expect.stringContaining('could not be read') });
    expect(warn.mock.calls[0][0]).toContain('"error_class":"Error"');
    warn.mockRestore();
  });

  it('idempotent: the same scans give the same answer twice, and nothing is written', async () => {
    mockFindAll.mockResolvedValue([row(3), row(8, 'degraded')]);
    const a = await readCurriculumHealthSnapshots({}, () => NOW);
    const b = await readCurriculumHealthSnapshots({}, () => NOW);
    expect(a).toBe(b);
    const src = fs.readFileSync(path.join(__dirname, '..', 'read_curriculum_health_snapshots.handler.ts'), 'utf8');
    expect(src).not.toMatch(/\.(create|update|destroy|upsert|bulkCreate|save)\(/);
  });
});

describe('registration', () => {
  it('is on PlatformDomainAgent\'s compiled tool list, and only there', () => {
    // read_timer_registry_entry joined it on 2026-12-10 (CC-20261210-b9e0); this one stays first.
    expect(domainAgentToolNames('PlatformDomainAgent')).toEqual([TOOL_NAME, 'read_timer_registry_entry', 'read_timer_run_history', 'read_run_failure']);
    expect(domainAgentToolNames('SalesDomainAgent')).toEqual([]);
    expect(domainAgentToolNames('constructor')).toEqual([]);
    expect(DOMAIN_AGENT_TOOLS.PlatformDomainAgent).toContain(readCurriculumHealthSnapshotsSchema);
  });

  it('it is documented (the grant gate check lives in registeredTools.test.ts, which loads the real models)', () => {
    expect(TOOL_CAPABILITIES[TOOL_NAME]).toEqual(expect.objectContaining({ produces: [] }));
  });

  it('the schema module has no runtime imports, so registries stay light', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'read_curriculum_health_snapshots.schema.ts'), 'utf8');
    expect(src.match(/^import (?!type ).*$/gm) ?? []).toEqual([]);
  });
});
