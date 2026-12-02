/**
 * "Update & resubmit" for the intern who filed a request (CC-20261201-4x3a, T005, 2026-12-02).
 *
 * Ali: a request sent back for more detail goes to Waiting on the intern; the intern edits THE REQUEST ITSELF (its text,
 * and for a tool the form) and it returns to the approver's Needs you. So this edits in place, and the history is kept:
 *
 *   1. Allowed only while the request is `submitted` AND its stage is `intern` (stageOf: sent back and not yet answered,
 *      or the team wrote last on its thread), and only for the requester themself. An approver is not the requester.
 *   2. A tool form edit goes through THE SAME RULES AS FILING: the route parses it with ToolRequestPayloadSchema (limits,
 *      task_key lowercasing), and here the edited form is judged by acceptToolRequest with the same rosters filing reads
 *      (capabilities, datasets, people). Only problems the EDIT introduces refuse it: a rule an older request already
 *      breaks (a rule added after it was filed) does not trap the intern; it is the approver's to see. The values
 *      written are the gate's normalized ones (e.g. the roster's spelling of an email).
 *   3. In ONE transaction, with the request row locked: the title / description and the form fields are updated, and a
 *      message from the requester records the PREVIOUS and the NEW text of every changed field. That message hands the
 *      request back to the approver (stageOf / turnFor) and the sync job posts it to the ticket.
 *   4. A message is at most MESSAGE_MAX characters; a longer record is split into numbered parts, never cut.
 *
 * Failure: any refusal writes nothing. A database error rolls the whole transaction back and propagates (route: 500), so a
 * half-applied edit is impossible. The same resubmit twice is refused the second time (the stage is `you` then), so a
 * double click cannot post two messages.
 */
import { stageOf } from './boardAllRequests';

/** Every tool form field an intern may edit: the filing payload's fields except the agent (who holds the tool). */
export const RESUBMIT_TOOL_FIELDS = [
  'tool_name', 'purpose', 'reads', 'produces', 'read_datasets', 'capability_id', 'task_unblocked', 'task_key', 'manual_today',
  'acts_on_output', 'judged_threshold', 'judged_measured_from', 'tried_in_product', 'missing_from_product', 'needed_by',
  'run_frequency', 'touches', 'environment', 'inputs', 'writes', 'side_effects', 'reversible', 'reversibility_note',
] as const;
export type ResubmitToolField = typeof RESUBMIT_TOOL_FIELDS[number];
/** Answers that only mean something for a tool that writes (gateToolRequest stores them as null otherwise). */
const WRITE_ONLY_FIELDS = ['side_effects', 'reversible', 'reversibility_note'] as const;
type FormValue = string | boolean | string[];

export interface ResubmitInput {
  title?: string;
  description?: string;
  tool_request?: Partial<Record<ResubmitToolField, FormValue>>;
}

export interface LockedRequest {
  id: string; kind: string; status: string; title: string; description: string | null; requested_by_identity: string;
  domain_key: string; last_verb: string | null; team_wrote_last: boolean | null; requester_after_decision: boolean | null;
}

export type GateVerdict = { ok: true; detail: Record<string, unknown> } | { ok: false; issues: Array<{ rule: string; detail: string }> };

/** The I/O, all inside one transaction opened by `inTransaction`. */
export interface ResubmitTx {
  lockRequest: (id: string) => Promise<LockedRequest | null>;
  loadDetail: (id: string) => Promise<Record<string, unknown> | null>;
  updateRequest: (id: string, fields: { title?: string; description?: string }) => Promise<void>;
  updateDetail: (id: string, fields: Record<string, unknown>) => Promise<void>;
  addMessages: (id: string, author: string, bodies: string[]) => Promise<void>;
}

export interface ResubmitDeps {
  /** The caller's recorded identities (resolveRecordedHumans): the requester must be one of them. */
  identitiesOf: (email: string) => Promise<string[]>;
  /** The filing gate (acceptToolRequest with the live rosters) on a whole form. */
  gateTool: (detail: Record<string, unknown>, domainKey: string) => Promise<GateVerdict>;
  inTransaction: <T>(fn: (tx: ResubmitTx) => Promise<T>) => Promise<T>;
}

export type ResubmitOutcome =
  | { kind: 'resubmitted'; changed: string[]; parts: number }
  | { kind: 'not_found' | 'not_requester' | 'not_waiting' | 'nothing_changed' | 'invalid'; message: string };

export const MESSAGE_MAX = 4000;
const HEAD = 'Updated and resubmitted.';

const LABEL: Record<string, string> = {
  title: 'Title', description: 'Description', tool_name: 'Tool name', purpose: 'What it does', reads: 'Reads', produces: 'Produces',
  read_datasets: 'Datasets it reads', capability_id: 'Capability', task_unblocked: 'Task it unblocks', task_key: 'Task key',
  manual_today: 'How it is done by hand today', acts_on_output: 'Who acts on its output', judged_threshold: 'How we judge it works',
  judged_measured_from: 'Measured from', tried_in_product: 'Tried in the product already?', missing_from_product: 'What is missing from the product',
  needed_by: 'Needed by', run_frequency: 'How often it runs', touches: 'Touches', environment: 'Where it runs', inputs: 'Inputs',
  writes: 'Writes?', side_effects: 'Side effects', reversible: 'Can it be undone?', reversibility_note: 'How it is undone',
};

const show = (v: unknown): string => {
  if (Array.isArray(v)) return v.length ? v.map(String).join(', ') : '(none)';
  if (typeof v === 'boolean') return v ? 'yes' : 'no';
  const s = v == null ? '' : String(v).trim();
  return s || '(blank)';
};
const same = (a: unknown, b: unknown): boolean => show(a) === show(b);
const trimmed = (v: FormValue): FormValue => (Array.isArray(v) ? v.map((x) => x.trim()) : typeof v === 'string' ? v.trim() : v);

/** Pure: the record of what changed, old then new, in the order the form reads. */
export function changeRecord(changes: Array<{ field: string; was: unknown; now: unknown }>): string {
  return [HEAD, ...changes.map((c) => `\n${LABEL[c.field] ?? c.field}\n  was: ${show(c.was)}\n  now: ${show(c.now)}`)].join('\n');
}

/** Pure: split a record into messages of at most `max` characters, numbered when there is more than one. Nothing is cut. */
export function splitMessages(text: string, max = MESSAGE_MAX): string[] {
  if (text.length <= max) return [text];
  const header = (i: number, n: number) => `${HEAD} (part ${i} of ${n})\n`;
  // The room per part depends on the longest header, which depends on the number of parts: settle both together.
  let n = 2;
  for (;;) {
    const room = max - header(n, n).length;
    const need = Math.ceil(text.length / room);
    if (need <= n) break;
    n = need;
  }
  const room = max - header(n, n).length;
  const pieces: string[] = [];
  for (let i = 0; i < text.length; i += room) pieces.push(text.slice(i, i + room));
  return pieces.map((p, i) => header(i + 1, pieces.length) + p);
}

/** Pure: the stage gate. True when the request is waiting on the intern. */
export function waitingOnIntern(r: LockedRequest): boolean {
  return r.status === 'submitted' && stageOf(r.status, r.last_verb, !!r.team_wrote_last, !!r.requester_after_decision) === 'intern';
}

/** Pure: the issues in `after` that `before` did not have (by rule), i.e. what the edit itself broke. */
export function newIssues(before: GateVerdict, after: GateVerdict): Array<{ rule: string; detail: string }> {
  if (after.ok) return [];
  // Rule AND its text: editing a field the old form already broke to ANOTHER bad value changes the text, so it refuses.
  const sig = (i: { rule: string; detail: string }) => `${i.rule}\u0000${i.detail}`;
  const had = new Set(before.ok ? [] : before.issues.map(sig));
  return after.issues.filter((i) => !had.has(sig(i)));
}

/** The flow with its I/O injected. */
export async function resubmitWith(id: string, actorEmail: string, input: ResubmitInput, deps: ResubmitDeps): Promise<ResubmitOutcome> {
  const mine = (await deps.identitiesOf(actorEmail)).map((x) => x.trim().toLowerCase());
  return deps.inTransaction(async (tx): Promise<ResubmitOutcome> => {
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
    const detailFields: Record<string, unknown> = {};
    if (input.tool_request) {
      const detail = await tx.loadDetail(id);
      if (!detail) return { kind: 'invalid', message: 'This tool request has no form to update.' };
      const edited: ResubmitToolField[] = [];
      for (const f of RESUBMIT_TOOL_FIELDS) {
        const v = input.tool_request[f];
        if (v === undefined || same(detail[f], v)) continue;
        edited.push(f);
        changes.push({ field: f, was: detail[f], now: v });
      }
      if (edited.length) {
        const merged = { ...detail, ...Object.fromEntries(edited.map((f) => [f, trimmed(input.tool_request![f]!)])) };
        const before = await deps.gateTool(detail, r.domain_key);
        const after = await deps.gateTool(merged, r.domain_key);
        const broke = newIssues(before, after);
        if (broke.length) return { kind: 'invalid', message: broke.map((i) => i.detail).join(' ') };
        for (const f of edited) detailFields[f] = after.ok && after.detail[f] !== undefined ? after.detail[f] : merged[f];
        // A tool switched to read-only drops its side-effect answers, as filing stores them (null), recorded like any edit.
        if (after.ok && after.detail.writes === false) {
          for (const f of WRITE_ONLY_FIELDS) {
            if (detail[f] != null && !edited.includes(f)) { detailFields[f] = null; changes.push({ field: f, was: detail[f], now: null }); }
          }
        }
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

/** Production I/O: the filing rosters, and one Sequelize transaction with the request row locked FOR UPDATE. */
export async function resubmitRequest(id: string, actorEmail: string, input: ResubmitInput): Promise<ResubmitOutcome> {
  const { sequelize } = await import('../../config/database');
  const { QueryTypes } = await import('sequelize');
  const { STAGE_COLUMNS } = await import('./boardAllRequests');
  const { resolveRecordedHumans } = await import('../agentDomain/recordedHumans');
  const { acceptToolRequest } = await import('../agentDomain/toolRequestContract');
  const { allCapabilities } = await import('../agentDomain/capabilityRecord');
  const { datasetNames, loadDatasetCatalog } = await import('../agentDomain/datasetCatalog');
  const { actorEmails, loadActorRoster } = await import('../agentDomain/actorRoster');
  const { default: Request } = await import('../../models/AgentDomainChangeRequest');
  const { default: Detail } = await import('../../models/AgentDomainToolRequestDetail');
  const { default: Message } = await import('../../models/AgentDomainToolRequestMessage');
  let rosters: { capabilities: string[]; datasets: string[]; actors: string[] } | null = null;
  return resubmitWith(id, actorEmail, input, {
    identitiesOf: (email) => resolveRecordedHumans(sequelize, email),
    gateTool: async (detail, domainKey) => {
      // Read once per resubmit, and never cached across requests: the same rosters filing reads, at the same moment.
      rosters ??= {
        capabilities: allCapabilities().map((c) => c.capability_id),
        datasets: datasetNames(await loadDatasetCatalog(sequelize)),
        actors: actorEmails(await loadActorRoster(sequelize)),
      };
      // The agent is the one already on the row (not editable here); ownership was checked when it was filed.
      const agent = String(detail.agent_id ?? '');
      // `as never`: a stored detail row is the filing payload's shape plus columns the gate ignores.
      const v = acceptToolRequest({ detail: detail as never, domainKey, knownCapabilityIds: rosters.capabilities,
        knownDatasets: rosters.datasets, knownActorEmails: rosters.actors, ownedAgentIds: agent ? [agent] : [] });
      return v.ok ? { ok: true, detail: v.detail as unknown as Record<string, unknown> } : { ok: false, issues: v.issues };
    },
    inTransaction: (fn) => sequelize.transaction((t) => fn({
      lockRequest: async (rid) => {
        const rows = await sequelize.query<LockedRequest>(
          `SELECT r.id, r.kind, r.status, r.title, r.description, r.requested_by_identity, r.domain_key, ${STAGE_COLUMNS}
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
      // `as never`: the fields are gate-normalized values of the model's own columns (RESUBMIT_TOOL_FIELDS), keyed by name.
      updateDetail: async (rid, fields) => { await Detail.update(fields as never, { where: { change_request_id: rid }, transaction: t }); },
      addMessages: async (rid, author, bodies) => {
        const base = Date.now();
        // Distinct, increasing timestamps so the parts read in order and all land after the latest decision.
        for (let i = 0; i < bodies.length; i++) {
          await Message.create({ change_request_id: rid, author_identity: author, body: bodies[i], posted_at: new Date(base + i) }, { transaction: t });
        }
      },
    })),
  });
}
