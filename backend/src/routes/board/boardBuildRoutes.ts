import { Router, type Response } from 'express';
import { z } from 'zod';
import { fail } from './boardRouteKit';
import { DOMAINS_WITHOUT_ROLE } from '../../services/board/roleTabs';
import { actorFor } from '../../services/board/roleService';
import { sqlProposalStore, type ProposalStore } from '../../services/agentDomain/capabilityProposalStore';
import { HANDOVER_VERDICTS, ProposalRefused, firstStop, handoverTransition, pauseAllowed } from '../../services/agentDomain/capabilityProposals';
import { loadBuildFacts, type BuildFacts } from '../../services/board/roleBuild';
import { l4Verified, trackerFor } from '../../services/board/workTabs';
import { viewAsReadOnly } from './viewAsReadOnly';

/**
 * The build half of the role tab (Release 2/3 of the Agent Builder list, CC-20261205-sch1). Behind requireBoard.
 *
 *   POST /api/board/role/proposals/:id/handover       AB4.3 manager (or Ali): {verdict: confirm|not_yet, note}. Only once L4
 *                                                     verified. confirm -> Delivered; not_yet -> stays at L4 with the note
 *                                                     (the same note twice is one decision).
 *   POST /api/board/role/proposals/:id/pause          AB3.2 manager or Ali: {pause: true, note} or {pause: false}
 *   POST /api/board/role/already-started              AB1.2 the intern: {domainKey, capabilityKey, title} for a capability whose
 *                                                     L0-L4 stories already exist in their build. It enters the chain as
 *                                                     source already_started, straight at the manager (Ali where no role).
 *   POST /api/board/role/tool-requests/:id/decide     AB4.1 manager: {verdict: approve|decline, note} on a tool request filed
 *                                                     against a capability of their domain. Either answer sends it on to Ali.
 * Idempotent: every write is status-guarded (see capabilityProposalStore, capabilityRequests); a repeat answers changed:false.
 * Refusals: 400 bad input, 403 not yours, 404 unknown id, 409 not at that step (e.g. L4 not verified).
 * View as is READ ONLY (AB1.1): a write carrying `as` is 403 ViewAsIsReadOnly before it reaches a handler.
 */
export interface BuildRouteDeps { store: ProposalStore; facts: (domains: string[]) => Promise<BuildFacts> }
const Id = z.string().uuid();

function refused(res: Response, err: unknown, event: string): void {
  if (err instanceof ProposalRefused) { res.status(err.status).json({ error: err.message, error_class: err.errorClass }); return; }
  fail(res, err, event);
}

export function buildRoutes(deps: BuildRouteDeps = { store: sqlProposalStore, facts: (d) => loadBuildFacts(d, DOMAINS_WITHOUT_ROLE) }): Router {
  const router = Router();
  const { store } = deps;
  router.use('/api/board/role', viewAsReadOnly);

  const Handover = z.object({ verdict: z.enum(HANDOVER_VERDICTS), note: z.string().max(2000).default('') }).strict();
  router.post('/api/board/role/proposals/:id/handover', async (req, res) => {
    const id = Id.safeParse(req.params.id), b = Handover.safeParse(req.body);
    if (!id.success || !b.success) { res.status(400).json({ error: 'Confirm, or Not yet with a note.' }); return; }
    try {
      const p = await store.get(id.data);
      if (!p) { res.status(404).json({ error: 'No such capability.' }); return; }
      const actor = actorFor(req.board!);
      const facts = await deps.facts([p.domainKey]);
      const t = handoverTransition(actor, p, b.data.verdict, b.data.note, l4Verified(p.domainKey, p.capabilityKey, facts.stories.get(p.domainKey) ?? []));
      if (!t) { res.json({ row: p, changed: false }); return; }
      const d = { stage: 'handover', verdict: b.data.verdict, note: b.data.note.trim(), by: req.board!.email, viewingAs: null };
      res.json(t.next === 'delivered' ? await store.move(p.id, 'approved', 'delivered', d) : await store.note(p.id, 'approved', d));
    } catch (err) { refused(res, err, 'board_role_handover_failed'); }
  });

  const Pause = z.union([z.object({ pause: z.literal(true), note: z.string().trim().min(3).max(1000) }).strict(), z.object({ pause: z.literal(false) }).strict()]);
  router.post('/api/board/role/proposals/:id/pause', async (req, res) => {
    const id = Id.safeParse(req.params.id), b = Pause.safeParse(req.body);
    if (!id.success || !b.success) { res.status(400).json({ error: 'Pause with a reason, or resume.' }); return; }
    try {
      const p = await store.get(id.data);
      if (!p) { res.status(404).json({ error: 'No such capability.' }); return; }
      const note = b.data.pause ? b.data.note : null;
      pauseAllowed(actorFor(req.board!), p, b.data.pause, note ?? '');
      res.json(await store.pause(p.id, note, { by: req.board!.email, viewingAs: null }));
    } catch (err) { refused(res, err, 'board_role_pause_failed'); }
  });

  const ToolDecide = z.object({ verdict: z.enum(['approve', 'decline']), note: z.string().max(2000).default('') }).strict();
  router.post('/api/board/role/tool-requests/:id/decide', async (req, res) => {
    const id = Id.safeParse(req.params.id), b = ToolDecide.safeParse(req.body);
    if (!id.success || !b.success) { res.status(400).json({ error: 'Yes or No, with a note when it is No.' }); return; }
    if (b.data.verdict === 'decline' && b.data.note.trim().length < 3) { res.status(400).json({ error: 'Say why it is not needed, so Ali and the intern know.', error_class: 'ValidationError' }); return; }
    try {
      const { linkFor, managerDecide } = await import('../../services/board/capabilityRequests');
      const link = await linkFor(id.data);
      if (!link) { res.status(404).json({ error: 'No such request on a capability.' }); return; }
      const actor = actorFor(req.board!);
      if (!actor.managerDomains.includes(link.domainKey) && !actor.finalApprover) { res.status(403).json({ error: 'Only a manager of this domain answers this.', error_class: 'NotYourDecision' }); return; }
      res.json(await managerDecide(id.data, b.data.verdict, b.data.note.trim(), req.board!.email));
    } catch (err) { refused(res, err, 'board_role_tool_decide_failed'); }
  });

  const Started = z.object({ domainKey: z.string().regex(/^[a-z_]{2,60}$/), capabilityKey: z.string().trim().min(3).max(200), title: z.string().trim().min(3).max(200) }).strict();
  router.post('/api/board/role/already-started', async (req, res) => {
    const b = Started.safeParse(req.body);
    if (!b.success) { res.status(400).json({ error: 'Name the capability you are already building.', error_class: 'ValidationError' }); return; }
    if (!req.board!.agentDomains.includes(b.data.domainKey)) { res.status(403).json({ error: 'Only the intern building this domain adds what is already started.', error_class: 'NotYourDomain' }); return; }
    try {
      const facts = await deps.facts([b.data.domainKey]);
      if (!trackerFor(b.data.domainKey, b.data.capabilityKey, facts.stories.get(b.data.domainKey) ?? [])) {
        res.status(409).json({ error: 'No L0-L4 stories exist for it in your build, so it is not started: propose it instead.', error_class: 'NotStarted' }); return;
      }
      const out = await store.create({ domainKey: b.data.domainKey, capabilityKey: b.data.capabilityKey, title: b.data.title, source: 'already_started',
        status: firstStop(b.data.domainKey, DOMAINS_WITHOUT_ROLE), proposedBy: req.board!.email,
        summary: 'Already being built: its L0-L4 stories exist in the build. The manager confirms it belongs on the list.' });
      res.status(out.created ? 201 : 200).json(out);
    } catch (err) { refused(res, err, 'board_role_already_started_failed'); }
  });

  return router;
}

export default buildRoutes();
