/**
 * govWorkTabStore (GV2.1): the opened work tabs of a gov contract, and the inputs govWorkTabs.ts computes from.
 *
 * Table gov_work_tabs: additive and lazy (CREATE TABLE IF NOT EXISTS on first use, like govAssignRuns.ts), read by nothing else.
 * Idempotency: UNIQUE (delivery_project_id, tab). Opening inserts ON CONFLICT DO NOTHING; a second open (a double click, a
 * retry, Ali and the intern at once) reads back the SAME row, so a tab is recorded once with the instructions it opened with.
 * Failure: a database error propagates; the route answers 500 and logs it with its error class. Nothing is retried here
 * (the caller's click is the retry, and it is safe because of the unique index).
 */
import { Op, QueryTypes } from 'sequelize';
import { PROPOSAL_STORY_IDS } from '../sbp/proposalReadinessStories';
import type { OpenedTab, StepStatus, WorkTabKey } from './govWorkTabs';

let ready: Promise<void> | null = null;
async function db() {
  const { sequelize } = await import('../../config/database');
  if (!ready) {
    ready = (async () => {
      await sequelize.query(`CREATE TABLE IF NOT EXISTS gov_work_tabs (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), delivery_project_id uuid NOT NULL, tab text NOT NULL,
        opened_by text NOT NULL, instructions text NOT NULL, opened_at timestamptz NOT NULL DEFAULT NOW())`);
      await sequelize.query(`CREATE UNIQUE INDEX IF NOT EXISTS gov_work_tabs_one_per_tab ON gov_work_tabs (delivery_project_id, tab)`);
    })().catch((err) => { ready = null; throw err; });
  }
  await ready;
  return sequelize;
}

interface Row { id: string; tab: string; opened_by: string; opened_at: Date | string; instructions: string }
const toOpened = (r: Row): OpenedTab => ({ id: String(r.id), tab: r.tab as WorkTabKey, openedBy: String(r.opened_by),
  openedAt: new Date(r.opened_at).toISOString(), instructions: String(r.instructions) });

/** The tabs this contract has opened so far (0 to 3). */
export async function openedTabs(projectId: string): Promise<OpenedTab[]> {
  const s = await db();
  const rows = await s.query<Row>(`SELECT id, tab, opened_by, opened_at, instructions FROM gov_work_tabs WHERE delivery_project_id = :p`,
    { replacements: { p: projectId }, type: QueryTypes.SELECT });
  return rows.map(toOpened);
}

/** Open one tab: the first call records it, every later call returns that same record (created: false). */
export async function openTab(projectId: string, tab: WorkTabKey, by: string, instructions: string): Promise<{ record: OpenedTab; created: boolean }> {
  const s = await db();
  const inserted = await s.query<Row>(`INSERT INTO gov_work_tabs (delivery_project_id, tab, opened_by, instructions) VALUES (:p, :t, :b, :i)
      ON CONFLICT (delivery_project_id, tab) DO NOTHING RETURNING id, tab, opened_by, opened_at, instructions`,
    { replacements: { p: projectId, t: tab, b: by.toLowerCase(), i: instructions }, type: QueryTypes.SELECT });
  if (inserted[0]) return { record: toOpened(inserted[0]), created: true };
  const existing = await s.query<Row>(`SELECT id, tab, opened_by, opened_at, instructions FROM gov_work_tabs WHERE delivery_project_id = :p AND tab = :t LIMIT 1`,
    { replacements: { p: projectId, t: tab }, type: QueryTypes.SELECT });
  if (!existing[0]) throw Object.assign(new Error('Could not record or find the work tab.'), { error_class: 'ContractViolation' });
  return { record: toOpened(existing[0]), created: false };
}

/**
 * The contract's title and its P1-P8 statuses (the student_tasks rows of its solution_build project). Null when the delivery
 * project does not exist. A contract with no story project yet returns no steps (every tab then says its steps are not on file).
 */
export async function contractSteps(projectId: string): Promise<{ title: string; steps: StepStatus[] } | null> {
  const { default: DeliveryProject } = await import('../../models/DeliveryProject');
  const project = await DeliveryProject.findByPk(projectId, { attributes: ['id', 'name'] });
  if (!project) return null;
  const { storyProjectsFor } = await import('./boardGovWork');
  const sp = (await storyProjectsFor([projectId])).get(projectId);
  if (!sp) return { title: project.name, steps: [] };
  const { default: StudentTask } = await import('../../models/StudentTask');
  // `any[]`: only the three attributes selected below are read, each coerced.
  const rows: any[] = await StudentTask.findAll({
    where: { project_id: sp, story_id: { [Op.in]: [...PROPOSAL_STORY_IDS] } },
    attributes: ['story_id', 'title', 'verified_at'],
  });
  return { title: project.name, steps: rows.map((r) => ({ storyId: String(r.story_id), title: String(r.title || ''), verified: r.verified_at != null })) };
}

/** Tests only. */
export function resetWorkTabSchema(): void { ready = null; }
