import { Router } from 'express';
import { z } from 'zod';
import { requireAdmin } from '../../middlewares/authMiddleware';
import AgentDomainChangeRequest from '../../models/AgentDomainChangeRequest';
import AgentDomainToolRequestDetail from '../../models/AgentDomainToolRequestDetail';
import { buildToolScaffold } from '../../services/agentDomain/toolScaffold';
import {
  prepareToolBuildHandoff,
  requestDeps,
} from '../../services/agentDomain/toolBuildHandoff';
// The Basecamp half, from the side of the fence where an outbound client is allowed. See the
// comment on `requestDeps`: `services/agentDomain/` is swept for exactly this import.
import { ticketDeps } from '../../services/ops/toolBuildHandoffTicket';

/**
 * AF11.6 — the scaffold an approved request emits.
 *
 * ## A READ. It writes no file, registers nothing and deploys nothing
 *
 * The ticket requires emitting *"into a reviewable location, never directly over an existing
 * file"*, and the strongest reading of that is to write nothing at all: this returns the three
 * files as text for a human to review and commit. Nothing can be overwritten because nothing is
 * written, and it cannot fail on a read-only container filesystem either.
 *
 * It also means the endpoint is safe to call twice, which matters: `buildToolScaffold` is
 * deterministic, so re-reading after the request was edited gives a readable diff rather than a
 * second copy of anything.
 *
 * ## ONLY FOR AN APPROVED REQUEST
 *
 * Scaffolding a request nobody has decided would put a tool-shaped file in front of somebody
 * before the decision to build it was taken, which is the quiet way a build starts without an
 * approval. `approve_to_build` is the decision that earns a scaffold.
 *
 * The prefix is `/api/admin/agent-domain-tool-requests`, already mapped to the `program` section
 * at `mgmtSectionGate.ts:178`, so no new row lands with this change. Checked, not assumed.
 */

const router = Router();

const IdParamSchema = z.object({ id: z.string().uuid('Not a change request id.') });

router.get(
  '/api/admin/agent-domain-tool-requests/:id/scaffold',
  requireAdmin,
  async (req, res) => {
    const params = IdParamSchema.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.issues[0]?.message ?? 'Bad id.' });
      return;
    }
    try {
      const request = await AgentDomainChangeRequest.findByPk(params.data.id);
      if (!request) {
        res.status(404).json({ error: 'No such request.' });
        return;
      }
      if (String(request.kind ?? 'change') !== 'tool') {
        res.status(409).json({ error: 'A scaffold is emitted from a tool request.' });
        return;
      }
      if (String(request.status) !== 'approved') {
        // Not a permissions problem and not a bad request: the decision simply has not been
        // taken, and saying so plainly is what stops somebody reading a 403 and going looking
        // for an access issue that does not exist.
        res.status(409).json({
          error: `This request is ${request.status}. A scaffold is emitted once it is approved to build.`,
        });
        return;
      }
      const detail = await AgentDomainToolRequestDetail.findByPk(params.data.id);
      if (!detail) {
        res.status(409).json({ error: 'This request carries no details, so there is nothing to emit from.' });
        return;
      }

      const scaffold = buildToolScaffold({
        tool_name: detail.tool_name,
        purpose: detail.purpose,
        reads: Array.isArray(detail.reads) ? detail.reads.map(String) : [],
        produces: Array.isArray(detail.produces) ? detail.produces.map(String) : [],
        inputs: Array.isArray(detail.inputs) ? detail.inputs.map(String) : [],
        writes: Boolean(detail.writes),
        capability_id: detail.capability_id,
        domain_key: detail.domain_key,
      });
      res.json({ scaffold });
    } catch (err: unknown) {
      console.warn(JSON.stringify({
        timestamp: new Date().toISOString(),
        level: 'error',
        service: 'backend',
        event: 'tool_scaffold_unavailable',
        outcome: 'failure',
        error_class: err instanceof Error ? err.constructor.name : 'UnknownError',
        context: { message: err instanceof Error ? err.message : String(err) },
      }));
      res.status(500).json({ error: 'Could not emit the scaffold.' });
    }
  },
);

/**
 * AF12.24 piece 2 — the handoff. Opens ONE Basecamp ticket carrying the scaffold above and the
 * prompt to paste into Claude Code.
 *
 * It lives beside the scaffold rather than in a file of its own because it is the same AF11.6
 * concern, *"approval should emit everything needed to implement the tool"*, and shares this
 * prefix's section gate. The decision logic is all in `toolBuildHandoff.ts`; this is transport.
 *
 * A POST, because it creates something in Basecamp. Safe to call twice all the same: the service
 * searches the target list for this request id before posting, so a second click returns the
 * ticket that already exists with a 200 rather than opening another with a 201.
 */
const HandoffBodySchema = z
  .object({
    // The name the caller was SHOWN. Refused when the detail row has since changed, so what was
    // approved is what gets handed off. Copied from finderBuild's scope-equality check.
    tool_name: z.string().trim().min(1, 'Send the tool name you were shown.'),
  })
  .strict();

router.post(
  '/api/admin/agent-domain-tool-requests/:id/build-handoff',
  requireAdmin,
  async (req, res) => {
    const params = IdParamSchema.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.issues[0]?.message ?? 'Bad id.' });
      return;
    }
    const body = HandoffBodySchema.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: body.error.issues[0]?.message ?? 'Bad request.' });
      return;
    }
    try {
      const outcome = await prepareToolBuildHandoff(
        { requestId: params.data.id, toolName: body.data.tool_name },
        // The requester follows the ticket (internship project, Tools group): read their identity from the request itself.
        { ...requestDeps(), ...ticketDeps(String(((await AgentDomainChangeRequest.findByPk(params.data.id)) as unknown as { requested_by_identity?: string } | null)?.requested_by_identity ?? '')) },
      );
      switch (outcome.kind) {
        case 'opened':
          res.status(201).json({ handoff: outcome.handoff, already_open: false });
          return;
        case 'exists':
          res.status(200).json({ handoff: outcome.handoff, already_open: true });
          return;
        case 'not_found':
          res.status(404).json({ error: 'No such request.' });
          return;
        case 'not_a_tool_request':
          res.status(409).json({ error: 'A build handoff is opened from a tool request.' });
          return;
        case 'not_approved':
          // 409 rather than 403, for the reason the scaffold read above records: this is not a
          // permissions problem, and a 403 sends the reader looking for an access issue that
          // does not exist.
          res.status(409).json({
            error: `This request is ${outcome.status}. A build handoff is opened once it is approved to build.`,
          });
          return;
        case 'no_detail':
          res.status(409).json({ error: 'This request carries no details, so there is nothing to hand off.' });
          return;
        case 'tool_name_changed':
          res.status(409).json({
            error: `This request now names ${outcome.expected}. Reload the request and read it again before handing it off.`,
            expected_tool_name: outcome.expected,
          });
          return;
      }
    } catch (err: unknown) {
      console.warn(JSON.stringify({
        timestamp: new Date().toISOString(),
        level: 'error',
        service: 'backend',
        event: 'tool_build_handoff_unavailable',
        outcome: 'failure',
        error_class: err instanceof Error ? err.constructor.name : 'UnknownError',
        context: { message: err instanceof Error ? err.message : String(err) },
      }));
      res.status(500).json({ error: 'Could not open the build handoff.' });
    }
  },
);

export default router;
