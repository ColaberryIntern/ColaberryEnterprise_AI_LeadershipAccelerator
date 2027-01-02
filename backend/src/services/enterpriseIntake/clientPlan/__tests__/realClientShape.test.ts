/**
 * 2026-12-29: the whole path a client's build plan takes, shaped like the first real one that went wrong, on made-up
 * data. Stored PDF text full of split letters, one interview quote a word off, research nobody confirmed, a decision
 * from the kickoff. What must hold: the plan is written from readable sources, waits, loads nothing, shows the client
 * nothing new, and on approval puts every story on the board on a working day with no class homework.
 *
 * REAL: the PDF reader, the quote check, the sources, the checks, the claim, the publish and its client gate, the dates.
 * FAKE: the models' answers and the tables (kept in memory below).
 */
const mockChatJson = jest.fn();
const mockDecompose = jest.fn();
const mockDb: any = { intake: null, understanding: null, buildIntake: null, plans: [], board: [], materialized: [], pages: 0, classCalendar: 0 };

jest.mock('../../../runtime/runtimeAi', () => ({ chatJson: (...a: unknown[]) => mockChatJson(...a) }));
jest.mock('../../../sbp/decomposeService', () => ({ decomposeBuild: (...a: unknown[]) => mockDecompose(...a) }));
jest.mock('../../../sbp/planRepair', () => ({ gateAndRepair: async (plan: any) => ({ plan, gate: { ok: true, violations: [] } }) }));
jest.mock('../../../sbp/scopeAgents', () => ({ agentScopingEnabledFor: () => false, scopeAgents: jest.fn() }));
jest.mock('../../../alertService', () => ({ emitAlert: jest.fn(async () => undefined) }));
jest.mock('../../../../models/EnterpriseIntake', () => ({
  __esModule: true,
  default: {
    findByPk: async () => ({ ...mockDb.intake }),
    // The claim and the token are honoured, so a write that lost its claim really writes nothing.
    update: async (patch: any, { where }: any) => {
      if ('client_plan_claim_token' in where && where.client_plan_claim_token !== mockDb.intake.client_plan_claim_token) return [0];
      if (patch.client_plan_claim_token && mockDb.intake.client_plan_claim_token) return [0];
      Object.assign(mockDb.intake, patch);
      return [1];
    },
  },
}));
jest.mock('../../../../models/ProjectUnderstandingRecord', () => ({ __esModule: true, default: { findByPk: async () => mockDb.understanding } }));
jest.mock('../../../../models/StudentTask', () => ({ __esModule: true, default: { findAll: async () => mockDb.board } }));
jest.mock('../../../sbp/planStore', () => {
  const published = () => mockDb.plans.filter((p: any) => p.status === 'published').pop() ?? null;
  return {
    getIntake: async () => mockDb.buildIntake,
    saveIntake: async (i: any) => i,
    savePlanDraft: async (_p: string, plan: any) => {
      const row = { version: mockDb.plans.length + 1, status: 'draft', plan, plan_sha256: jest.requireActual('../../../sbp/planHash').hashPlan(plan), gate_violations: [], correlation_id: null, published_at: null };
      mockDb.plans.push(row);
      return row;
    },
    getPlan: async (_p: string, version?: number) => (version ? mockDb.plans.find((p: any) => p.version === version) : mockDb.plans[mockDb.plans.length - 1]) ?? null,
    getPublishedPlan: async () => published(),
    publishPlan: async (_p: string, version: number, sha: string) => {
      const row = mockDb.plans.find((p: any) => p.version === version);
      if (row.plan_sha256 !== sha) throw new Error('sha mismatch');
      const live = published();
      if (live) live.status = 'superseded';
      row.status = 'published';
      return row;
    },
    firstPublishedAt: async () => null,
    listIntakesByStatus: async () => [],
  };
});
jest.mock('../../../../config/database', () => ({
  sequelize: {
    query: async (sql: string) => (String(sql).includes('AS is_client')
      ? [{ is_client: true, has_story_tasks: mockDb.board.length > 0, published_sha: mockDb.plans.filter((p: any) => p.status === 'published').pop()?.plan_sha256 ?? null }]
      : [[], []]),
  },
}));
jest.mock('../../../sbp/materializeTasks', () => ({
  materializePlanAsTasks: async (_p: string, _e: string, plan: any, opts: any) => {
    mockDb.materialized.push(opts.schedule);
    mockDb.board = plan.stories.map((s: any) => ({ story_id: s.id, due_on: opts.schedule?.tasks.find((t: any) => t.storyId === s.id)?.dueOn ?? null }));
    return { lists: 1, tasks: plan.stories.length, preservedComplete: 0 };
  },
}));
jest.mock('../../../sbp/scheduleForEnrollment', () => ({ ...jest.requireActual('../../../sbp/scheduleForEnrollment'), scheduleForEnrollment: async () => { mockDb.classCalendar++; return null; } }));
jest.mock('../../../sbp/scheduleFromBoard', () => ({ ...jest.requireActual('../../../sbp/scheduleFromBoard'), scheduleFromBoard: async () => null }));
jest.mock('../../../sbp/platformBuild/queue', () => ({ platformBuildOn: () => true, queuePlatformBuild: async () => { mockDb.pages++; } }));
jest.mock('../../../sbp/platformBuild/runStore', () => ({ STALE_RUN_MINUTES: 120, latestRunForProject: async () => (mockDb.pages ? { status: 'uploaded', plan_version: 1, created_at: new Date() } : null) }));
jest.mock('../../../sbp/platformBuild/artifactStore', () => ({
  activePagePlanVersions: async () => [],
  activeArtifactSummary: async () => { const v = { version: 1, built_at: '2026-12-29T18:00:00Z' }; return mockDb.pages ? { command_center: v, demo: v, product_demo: v } : {}; },
}));
jest.mock('../../../sbp/workspaceRepo', () => ({ repoForProject: async () => null }));
jest.mock('../../../sbp/repoWriteAccess', () => ({ repoWriteAccessForProject: async () => 'push' }));

import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import PDFDocument from 'pdfkit';
import { extractUnderstanding } from '../../../delivery/projectUnderstandingExtractor';
import { publishBuild } from '../../../sbp/sbpOrchestrator';
import { isWorkingDay } from '../../../sbp/scheduleHolidays';
import { hashPlan } from '../../../sbp/planHash';
import { generateClientPlan } from '../clientPlanGenerate';
import { approveClientPlan, clientPlanReview } from '../clientPlanActions';
import { portalDemoFor } from '../../enterpriseClientPortalDemo';
import { SOURCE_FENCE } from '../clientPlanSources';

const PROJECT = '41111111-1111-4111-8111-111111111111';
const SPEC_LINE = 'The quote desk must read the branch price list before it writes a quote';
const CONVO = [
  'assistant: Where does the time go today?',
  'user: Honestly we lose about nine hours every week, you know, retyping supplier prices into the quote sheet by hand.',
  'user: A branch manager signs every quote before it leaves the building.',
].join('\n');
const split = (s: string) => s.split('').map((c) => (c === ' ' ? ' ' : `${c} `)).join('');

/** Every letter placed on its own, the way design tools export a specification. */
const spacedPdf = (lines: string[]): Promise<Buffer> => new Promise((resolve, reject) => {
  const doc = new PDFDocument({ size: 'LETTER', margin: 50 });
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c)).on('end', () => resolve(Buffer.concat(chunks))).on('error', reject);
  doc.font('Helvetica').fontSize(11);
  lines.forEach((line, n) => {
    let x = 50;
    for (const ch of line) {
      if (ch !== ' ') doc.text(ch, x, 60 + n * 20, { lineBreak: false });
      x += doc.widthOfString(ch) + 0.6;
    }
  });
  doc.end();
});

const planOf = (stories: number, extra: string[] = []) => ({
  project_name: 'Quote desk', descriptor: `${stories} stories`,
  requirements: ['A branch manager signs every quote', ...Array.from({ length: 11 }, (_, n) => `The quote sheet reads supplier price ${n}`), ...extra]
    .map((statement, n) => ({ id: `REQ-${String(n + 1).padStart(3, '0')}`, statement, kind: 'FUNC', priority: 'must', cluster: 'Quotes' })),
  releases: [{ key: 'r0', name: 'First quote', goal: 'g', demo: 'd', week_start: 1, week_end: 2 }, { key: 'r1', name: 'Every branch', goal: 'g', demo: 'd', week_start: 3, week_end: 8 }],
  stories: Array.from({ length: stories }, (_, n) => ({
    id: `STORY-${String(n + 1).padStart(3, '0')}`, release: n < 5 ? 'r0' : 'r1', title: `Step ${n + 1}`, narrative: 'n', fulfills: ['REQ-001'], owner_agent: 'Quotes',
    acceptance: ['a'], task_guidance: 't', failure_paths: ['f'], blocked_by: [],
  })),
}) as any;

const NIGHT = new Date('2027-01-06T04:00:00Z'); // 10 PM Central on January 5
let dir: string;

beforeAll(async () => {
  for (const m of ['log', 'warn', 'error'] as const) jest.spyOn(console, m).mockImplementation(() => undefined);
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'rcs-'));
  process.env.ENTERPRISE_INTAKE_UPLOAD_DIR = dir;
  await fs.mkdir(path.join(dir, 'i1'));
  await fs.writeFile(path.join(dir, 'i1', 'f1.pdf'), await spacedPdf(Array(8).fill(SPEC_LINE)));

  // The interview, read by the real extractor: one exact quote, one a few words off.
  mockChatJson.mockResolvedValue({ runtime_ms: 1, cost_usd: 0, parsed: { title: 'Quote desk', proposed_surfaces: [], items: [
    { dimension: 'requirements', value: 'A branch manager signs every quote', classification: 'FACT', provenance: 'source_message', source_quote: 'A branch manager signs every quote before it leaves the building.' },
    { dimension: 'pain_points', value: 'Nine hours a week go to retyping prices', classification: 'FACT', provenance: 'source_message', source_quote: 'we lose about nine hours every week retyping supplier prices into the quote sheet by hand' },
    { dimension: 'constraints', value: 'Which branch goes first?', classification: 'QUESTION', provenance: 'ai_inferred' },
  ] } });
  const read = await extractUnderstanding({ conversation: CONVO, source: 'chat' });
  if (!read.ok) throw new Error(read.error);
  mockDb.understanding = { title: 'Quote desk', proposed_surfaces: [], items: read.understanding.items, rejected: read.rejected, build_handoff: { project_id: PROJECT, enrollment_id: 'e1' } };
  mockDb.buildIntake = { project_id: PROJECT, setup_mode: 'platform', client_build: true, status: 'published' };
  mockDb.intake = {
    id: 'i1', company: 'Reyes Builders', full_name: 'Dana Reyes', understanding_id: 'u1', process: 'Retyping supplier prices', transcript: CONVO,
    client_files: [{ id: 'f1', ext: '.pdf', name: 'spec.pdf', size: 10, chars: 600 }],
    client_research: `--- spec.pdf ---\n${split(`${SPEC_LINE}. `).repeat(8)}`,
    research: { summary: 'Distributors often install telemetry dashboards for warehouse forecasting' },
    interviewed_at: new Date(), client_sees_command_center: false,
    client_plan: null, client_plan_attempts: 0, client_plan_claimed_at: null, client_plan_claim_token: null,
    client_plan_notes: { kickoff: 'Start with the repeat customers', decisions: [{ question: 'Who gets it first?', answer: 'The Dallas branch' }] },
  };
});
afterAll(async () => { jest.restoreAllMocks(); await fs.rm(dir, { recursive: true, force: true }); });

const publish = (sha: string) => publishBuild(PROJECT, { enrollmentId: 'e1', expectedSha: sha, repo: null });
const live = () => mockDb.plans.filter((p: any) => p.status === 'published').map((p: any) => p.plan.descriptor);
const approve = (acknowledgeFlags: string[]) => approveClientPlan('i1', { expectedSha: mockDb.intake.client_plan.sha, acknowledgeFlags, by: 'ali@colaberry.com' }, NIGHT);

/** What the client's own page answers, through the real portal code. Links are re-signed on every read, so the token is masked. */
const clientSees = async () => ({ ...(await portalDemoFor(mockDb.intake)), linkExpiresAt: null, demoUrl: (await portalDemoFor(mockDb.intake)).demoUrl?.replace(/platform-view\/[^/]+/, 'platform-view/T') });
const SAME = { state: 'ready', message: 'Your demo is ready: a presentation of how your finished product will look and work.', commandCenterUrl: null, demoUrl: expect.stringMatching(/platform-view\/T\/product-demo\/$/), videoUrl: null, linkExpiresAt: null };

// One story told in order: each step starts from what the one before it left.
describe('a client like the first real one', () => {
  it('their quick demo goes live by itself, with no task on the board', async () => {
    const demo = planOf(5);
    mockDb.plans.push({ version: 1, status: 'draft', plan: demo, plan_sha256: hashPlan(demo), gate_violations: [], correlation_id: null, published_at: null });
    await publish(hashPlan(demo));
    expect(live()).toEqual(['5 stories']);
    expect([mockDb.pages, mockDb.board, mockDb.materialized]).toEqual([1, [], []]);
    expect(await clientSees()).toEqual(SAME);
  });

  it('the full plan is written from the readable file, the decision and the labelled research', async () => {
    mockDecompose.mockResolvedValue({ plan: planOf(20, ['Install telemetry dashboards for warehouse forecasting']), attempts: 1, model: 'm', client: {} });
    await expect(generateClientPlan('i1')).resolves.toBe('ready');
    const { brief, document } = mockDecompose.mock.calls[0][0];
    expect(document.replace(/\s+/g, ' ')).toContain(SPEC_LINE);
    expect(document).not.toContain(split('quote desk').trim());
    expect(brief).toContain('The Dallas branch');
    expect(brief).toContain('Nine hours a week go to retyping prices'); // the near-miss point is kept
    expect(brief).not.toContain('telemetry');
    const research = document.split(SOURCE_FENCE).findIndex((part: string) => part.includes('telemetry dashboards'));
    expect(document.split(SOURCE_FENCE)[research - 1]).toContain('The client did not say this');
  }, 60_000);

  it('it waits: Ali sees what to check, the client sees the demo plan, and nothing is on the board', async () => {
    const review = await clientPlanReview('i1');
    expect(review.plan?.flags?.map((f) => f.code).sort()).toEqual(['held_back', 'open_questions', 'research_only']);
    expect(review.plan).toMatchObject({ status: 'ready', stories: 20, requirements: 13 });
    expect(review.plan?.sources?.every((s) => s.readable && s.used === s.chars)).toBe(true);
    expect(live()).toEqual(['5 stories']);
    expect([mockDb.board, mockDb.materialized]).toEqual([[], []]);
    expect(await clientSees()).toEqual(SAME);
  });

  it('no other publish gets it through, and approval needs every point read', async () => {
    await expect(publish(mockDb.intake.client_plan.sha)).rejects.toMatchObject({ status: 409, error_class: 'ClientPlanNotApproved' });
    await expect(approve(['held_back', 'open_questions'])).rejects.toMatchObject({ code: 'flags' });
    expect(live()).toEqual(['5 stories']);
    expect(mockDb.board).toEqual([]);
    expect(await clientSees()).toEqual(SAME);
  });

  it('approved: every story is on the board on a working day within about eight weeks, and no class homework', async () => {
    await expect(approve(['held_back', 'open_questions', 'research_only'])).resolves.toEqual({ status: 'approved', stories: 20 });
    expect(live()).toEqual(['20 stories']);
    const dates = mockDb.board.map((t: any) => t.due_on as Date);
    expect(dates).toHaveLength(20);
    expect(dates.every((d: Date) => d instanceof Date && isWorkingDay(d))).toBe(true);
    expect(dates[0].toISOString().slice(0, 10)).toBe('2027-01-06');
    expect([...dates].sort((a: Date, b: Date) => a.getTime() - b.getTime())).toEqual(dates);
    expect(dates[19].getTime() - dates[0].getTime()).toBeLessThan(70 * 86_400_000);
    expect(mockDb.materialized).toHaveLength(1);
    expect(mockDb.materialized[0].prep).toEqual([]);
    expect(mockDb.classCalendar).toBe(0);
    expect(await clientSees()).toEqual(SAME); // the pages change only when someone rebuilds them
  });

  it('approving again changes nothing, and the plan is never written over', async () => {
    await expect(approve([])).rejects.toMatchObject({ code: 'flags' });
    await expect(approve(['held_back', 'open_questions', 'research_only'])).resolves.toMatchObject({ status: 'already_done' });
    await expect(generateClientPlan('i1', { auto: false })).resolves.toBe('tasks_loaded');
    expect(mockDb.materialized).toHaveLength(1);
    expect(mockDb.plans).toHaveLength(2);
  });
});
