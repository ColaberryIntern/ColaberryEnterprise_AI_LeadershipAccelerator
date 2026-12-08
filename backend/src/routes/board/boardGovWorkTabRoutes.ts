import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { fail, govDeciders } from './boardRouteKit';
import { sendValidated } from '../campusRoutes';
import { centralTime, computeWorkTabs, isWorkTabKey, WORK_TAB_KEYS } from '../../services/board/govWorkTabs';

/**
 * A gov contract's three gated work tabs (GV2.1, Gov Contracts process Release 2). Behind the board sign-in (boardRoutes mounts
 * requireBoard on /api/board) AND requireWorkTabUser: the intern ASSIGNED to the contract (govAssigned.ts: a working role, not
 * a reviewer) or the gov decider (GOV_DECIDERS, default Ali). Every other signed-in person is a 403, before anything is read.
 *
 *   GET  /api/board/gov/contracts/:projectId/work-tabs              200 { projectId, title, tabs[3] }   404 no such project
 *   POST /api/board/gov/contracts/:projectId/work-tabs/:tab/open    tab = orient | draft | package
 *        201 { tab, record, already_open: false }   first open: recorded with its instructions
 *        200 { tab, record, already_open: true }    every later open: the SAME record and instructions
 *        409 { error, error_class: 'TabLocked' }    the previous tab's steps are not all verified (the reason is the error)
 *   400 bad project id or tab   403 not the assigned intern or the decider   500 logged with its error class
 */
const router = Router();
const ProjectId = z.string().uuid();
const Tab = z.enum(WORK_TAB_KEYS);

/** The assigned intern or the gov decider. 400 on a malformed id; 403 for anyone else (another intern, Kes, Sharath). */
export async function requireWorkTabUser(req: Request, res: Response, next: NextFunction): Promise<void> {
  const id = ProjectId.safeParse(req.params.projectId);
  if (!id.success) { res.status(400).json({ error: 'Which contract?', error_class: 'ValidationError' }); return; }
  const who = req.board!;
  if (govDeciders().includes(who.email.trim().toLowerCase())) { next(); return; }
  try {
    if (who.govProjects.includes(id.data)) {
      const { assignedGovProjects } = await import('../../services/board/govAssigned');
      if ((await assignedGovProjects(who.email, [id.data])).includes(id.data)) { next(); return; }
    }
    res.status(403).json({ error: 'Only the intern assigned to this contract (or Ali) opens its work tabs.', error_class: 'NotYourContract' });
  } catch (err) { fail(res, err, 'board_gov_work_tabs_access_failed'); }
}

const TabOut = z.object({
  key: Tab, number: z.number(), label: z.string(), range: z.string(), state: z.enum(['locked', 'open', 'done']), lockedReason: z.string().nullable(),
  steps: z.array(z.object({ storyId: z.string(), title: z.string(), verified: z.boolean(), onFile: z.boolean() }).strict()),
  opened: z.object({ id: z.string(), openedBy: z.string(), openedAt: z.string(), openedAtCt: z.string() }).strict().nullable(),
  instructions: z.string().nullable(),
}).strict();
const TabsOut = z.object({ projectId: z.string(), title: z.string(), tabs: z.array(TabOut).length(3) }).strict();
const OpenOut = z.object({ tab: TabOut, already_open: z.boolean(),
  record: z.object({ id: z.string(), tab: Tab, openedBy: z.string(), openedAt: z.string(), openedAtCt: z.string(), instructions: z.string() }).strict() }).strict();

async function tabsOf(projectId: string) {
  const { contractSteps, openedTabs } = await import('../../services/board/govWorkTabStore');
  const c = await contractSteps(projectId);
  if (!c) return null;
  const tabs = computeWorkTabs({ projectId, title: c.title }, c.steps, await openedTabs(projectId));
  // GV3.3: a tab whose steps all verified hands its phase to Basecamp (one comment + Brief). Never throws, not awaited.
  void import('../../services/factory/govLiveEvents').then((m) => m.emitPhaseEnds(projectId, c.title, tabs))
    .catch((err: unknown) => console.log(JSON.stringify({ timestamp: new Date().toISOString(), level: 'error', service: 'gov-basecamp',
      event: 'gov_phase_end_emit_failed', outcome: 'failure', error_class: (err as Error)?.constructor?.name || 'UnknownError', context: { project_id: projectId } })));
  return { title: c.title, tabs };
}

router.get('/api/board/gov/contracts/:projectId/work-tabs', requireWorkTabUser, async (req, res) => {
  const projectId = String(req.params.projectId);
  try {
    const t = await tabsOf(projectId);
    if (!t) { res.status(404).json({ error: 'That contract is not on file.', error_class: 'NotFound' }); return; }
    sendValidated(res, TabsOut, { projectId, title: t.title, tabs: t.tabs }, 'board_gov_work_tabs');
  } catch (err) { fail(res, err, 'board_gov_work_tabs_failed'); }
});

router.post('/api/board/gov/contracts/:projectId/work-tabs/:tab/open', requireWorkTabUser, async (req, res) => {
  const projectId = String(req.params.projectId);
  if (!isWorkTabKey(req.params.tab)) { res.status(400).json({ error: 'The tab is orient, draft or package.', error_class: 'ValidationError' }); return; }
  const key = req.params.tab;
  try {
    const t = await tabsOf(projectId);
    if (!t) { res.status(404).json({ error: 'That contract is not on file.', error_class: 'NotFound' }); return; }
    const view = t.tabs.find((x) => x.key === key)!;
    // An opened tab always reopens (the same record), even if a later change locked it; a never-opened locked tab does not.
    if (view.state === 'locked' && !view.opened) {
      res.status(409).json({ error: view.lockedReason, error_class: 'TabLocked' }); return;
    }
    const { openTab } = await import('../../services/board/govWorkTabStore');
    const { record, created } = await openTab(projectId, key, req.board!.email, view.instructions ?? '');
    const openedAtCt = centralTime(record.openedAt);
    console.log(JSON.stringify({ timestamp: new Date().toISOString(), level: 'info', service: 'backend', event: 'board_gov_work_tab_open',
      outcome: 'success', context: { project_id: projectId, tab: key, created } }));
    res.status(created ? 201 : 200);
    sendValidated(res, OpenOut, {
      tab: { ...view, opened: { id: record.id, openedBy: record.openedBy, openedAt: record.openedAt, openedAtCt }, instructions: record.instructions },
      record: { ...record, openedAtCt }, already_open: !created,
    }, 'board_gov_work_tab_open');
  } catch (err) { fail(res, err, 'board_gov_work_tab_open_failed'); }
});

export default router;
