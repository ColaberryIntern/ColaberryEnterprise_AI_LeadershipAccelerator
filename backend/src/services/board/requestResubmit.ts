/**
 * "Update & resubmit" for the intern who filed a request (CC-20261201-4x3a, T005, 2026-12-02).
 *
 * Ali: a request sent back for more detail goes to Waiting on the intern; the intern edits THE REQUEST ITSELF (its text,
 * and for a tool the form) and it returns to the approver's Needs you. So this edits in place, and the history is kept:
 *
 *   1. Allowed only while the request is `submitted` AND its stage is `intern` (stageOf: sent back and not yet answered,
 *      or the team wrote last on its thread), and only for the requester themself. An approver is not the requester.
 *   2. In ONE transaction, with the request row locked: the title / description (and for a tool the detail row fields) are
 *      updated, and a message from the requester is written that records the PREVIOUS and the NEW text of every changed
 *      field. That message is what hands the request back to the approver (stageOf / turnFor: the requester wrote after
 *      the latest decision), and the sync job posts it to the ticket, so the intern's ticket shows the change too.
 *   3. A message is at most MESSAGE_BODY_MAX characters; a longer record is split into numbered parts, never cut.
 *
 * Editable tool fields: the text and list fields among SEND_BACK_FIELDS (the fields an approver can send back for). The
 * enum and boolean fields (run_frequency, writes, side_effects, reversible) carry database checks that tie them together,
 * so they are not edited here: the intern explains a change to them in a reply (logged assumption).
 *
 * Failure: any refusal writes nothing. A database error rolls the whole transaction back and propagates (route: 500), so a
 * half-applied edit is impossible. Running the same resubmit twice is refused the second time (the stage is `you` then),
 * so a double click cannot post two messages.
 */
import { stageOf } from './boardAllRequests';

export const RESUBMIT_TEXT_FIELDS = ['tool_name', 'purpose', 'capability_id', 'task_unblocked', 'task_key', 'manual_today', 'needed_by', 'reversibility_note'] as const;
export const RESUBMIT_LIST_FIELDS = ['reads', 'produces', 'touches', 'inputs'] as const;
export type ResubmitToolField = typeof RESUBMIT_TEXT_FIELDS[number] | typeof RESUBMIT_LIST_FIELDS[number];

export interface ResubmitInput {
  title?: string;
  description?: string;
  tool_request?: Partial<Record<ResubmitToolField, string | string[]>>;
}

export interface LockedRequest {
  id: string; kind: string; status: string; title: string; description: string | null; requested_by_identity: string;
  last_verb: string | null; team_wrote_last: boolean | null; requester_after_decision: boolean | null;
}

/** The I/O, all inside one transaction opened by `inTransaction`. */
export interface ResubmitTx {
  lockRequest: (id: string) => Promise<LockedRequest | null>;
  loadDetail: (id: string) => Promise<Record<string, unknown> | null>;
  updateRequest: (id: string, fields: { title?: string; description?: string }) => Promise<void>;
  updateDetail: (id: string, fields: Record<string, string | string[]>) => Promise<void>;
  addMessages: (id: string, author: string, bodies: string[]) => Promise<void>;
}

export interface ResubmitDeps {
  /** The caller's recorded identities (resolveRecordedHumans): the requester must be one of them. */
  identitiesOf: (email: string) => Promise<string[]>;
  inTransaction: <T>(fn: (tx: ResubmitTx) => Promise<T>) => Promise<T>;
}

export type ResubmitOutcome =
  | { kind: 'resubmitted'; changed: string[]; parts: number }
  | { kind: 'not_found' | 'not_requester' | 'not_waiting' | 'nothing_changed' | 'invalid'; message: string };

export const MESSAGE_MAX = 4000;
const HEAD = 'Updated and resubmitted.';

const LABEL: Record<string, string> = {
  title: 'Title', description: 'Description', tool_name: 'Tool name', purpose: 'What it does', capability_id: 'Capability',
  task_unblocked: 'Task it unblocks', task_key: 'Task key', manual_today: 'How it is done by hand today', needed_by: 'Needed by',
  reversibility_note: 'How it is undone', reads: 'Reads', produces: 'Produces', touches: 'Touches', inputs: 'Inputs',
};

const show = (v: unknown): string => {
  if (Array.isArray(v)) return v.length ? v.map(String).join(', ') : '(none)';
  const s = v == null ? '' : String(v).trim();
  return s || '(blank)';
};
const same = (a: unknown, b: unknown): boolean => show(a) === show(b);

/** Pure: the record of what changed, old then new, in the order the form reads. */
export function changeRecord(changes: Array<{ field: string; was: unknown; now: unknown }>): string {
  return [HEAD, ...changes.map((c) => `\n${LABEL[c.field] ?? c.field}\n  was: ${show(c.was)}\n  now: ${show(c.now)}`)].join('\n');
}

/** Pure: split a record into messages of at most `max` characters, numbered when there is more than one. Nothing is cut. */
export function splitMessages(text: string, max = MESSAGE_MAX): string[] {
  const room = max - 40; // space for the "(part i of n)" header
  if (text.length <= max) return [text];
  const pieces: string[] = [];
  for (let i = 0; i < text.length; i += room) pieces.push(text.slice(i, i + room));
  return pieces.map((p, i) => `${HEAD} (part ${i + 1} of ${pieces.length})\n${p}`);
}

/** Pure: the stage gate. True when the request is waiting on the intern. */
export function waitingOnIntern(r: LockedRequest): boolean {
  return r.status === 'submitted' && stageOf(r.status, r.last_verb, !!r.team_wrote_last, !!r.requester_after_decision) === 'intern';
}

/** The flow with its I/O injected. */
export async function resubmitWith(id: string, actorEmail: string, input: ResubmitInput, deps: ResubmitDeps): Promise<ResubmitOutcome> {
  const mine = (await deps.identitiesOf(actorEmail)).map((x) => x.trim().toLowerCase());
  return deps.inTransaction(async (tx) => {
    const r = await tx.lockRequest(id);
    if (!r) return { kind: 'not_found', message: 'No such request of yours.' };
    if (!mine.includes(r.requested_by_identity.trim().toLowerCase())) {
      return { kind: 'not_requester', message: 'Only the intern who filed this request can update and resubmit it.' };
    }
    if (!waitingOnIntern(r)) return { kind: 'not_waiting', message: 'This request is not waiting on you, so there is nothing to resubmit.' };
    if (input.tool_request && r.kind !== 'tool') return { kind: 'invalid', message: 'Only a tool request has a tool form.' };

    const changes: Array<{ field: string; was: unknown; now: unknown }> = [];
    const reqFields: { title?: string; description?: string } = {};
    if (input.title !== undefined && !same(r.title, input.title)) { changes.push({ field: 'title', was: r.title, now: input.title }); reqFields.title = input.title.trim(); }
    if (input.description !== undefined && !same(r.description, input.description)) {
      changes.push({ field: 'description', was: r.description, now: input.description }); reqFields.description = input.description.trim();
    }
    const detailFields: Record<string, string | string[]> = {};
    if (input.tool_request) {
      const detail = await tx.loadDetail(id);
      if (!detail) return { kind: 'invalid', message: 'This tool request has no form to update.' };
      for (const f of [...RESUBMIT_TEXT_FIELDS, ...RESUBMIT_LIST_FIELDS]) {
        const v = input.tool_request[f];
        if (v === undefined || same(detail[f], v)) continue;
        changes.push({ field: f, was: detail[f], now: v });
        detailFields[f] = Array.isArray(v) ? v.map((x) => x.trim()) : v.trim();
      }
    }
    if (!changes.length) return { kind: 'nothing_changed', message: 'Nothing was changed. Edit the request, then resubmit.' };

    if (Object.keys(reqFields).length) await tx.updateRequest(id, reqFields);
    if (Object.keys(detailFields).length) await tx.updateDetail(id, detailFields);
    const bodies = splitMessages(changeRecord(changes));
    await tx.addMessages(id, r.requested_by_identity, bodies);
    return { kind: 'resubmitted', changed: changes.map((c) => c.field), parts: bodies.length };
  });
}

/** Production I/O: one Sequelize transaction, the request row locked FOR UPDATE. */
export async function resubmitRequest(id: string, actorEmail: string, input: ResubmitInput): Promise<ResubmitOutcome> {
  const { sequelize } = await import('../../config/database');
  const { QueryTypes } = await import('sequelize');
  const { STAGE_COLUMNS } = await import('./boardAllRequests');
  const { resolveRecordedHumans } = await import('../agentDomain/recordedHumans');
  const { default: Request } = await import('../../models/AgentDomainChangeRequest');
  const { default: Detail } = await import('../../models/AgentDomainToolRequestDetail');
  const { default: Message } = await import('../../models/AgentDomainToolRequestMessage');
  return resubmitWith(id, actorEmail, input, {
    identitiesOf: (email) => resolveRecordedHumans(sequelize, email),
    inTransaction: (fn) => sequelize.transaction((t) => fn({
      lockRequest: async (rid) => {
        const rows = await sequelize.query<LockedRequest>(
          `SELECT r.id, r.kind, r.status, r.title, r.description, r.requested_by_identity, ${STAGE_COLUMNS}
             FROM agent_domain_change_requests r WHERE r.id = :rid FOR UPDATE OF r`,
          { replacements: { rid }, type: QueryTypes.SELECT, transaction: t },
        );
        return rows[0] ?? null;
      },
      loadDetail: async (rid) => {
        const d = await Detail.findByPk(rid, { transaction: t });
        return d ? (d.get({ plain: true }) as unknown as Record<string, unknown>) : null;
      },
      updateRequest: async (rid, fields) => { await Request.update(fields, { where: { id: rid }, transaction: t }); },
      updateDetail: async (rid, fields) => { await Detail.update(fields as never, { where: { change_request_id: rid }, transaction: t }); },
      addMessages: async (rid, author, bodies) => {
        const base = Date.now();
        // Distinct, increasing timestamps so the parts read in order and all land after the latest decision.
        for (let i = 0; i < bodies.length; i++) {
          await Message.create({ change_request_id: rid, author_identity: author, body: bodies[i], posted_at: new Date(base + i) } as never, { transaction: t });
        }
      },
    })),
  });
}
