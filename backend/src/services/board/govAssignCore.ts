/**
 * govAssignCore (GV1.4): the PURE "assign a vetted gov bid to an intern" rules, typed for the backend so the board can run
 * an assignment on the server instead of over the caller's ssh key. A line-for-line port of scripts/gov/govAssignCore.js
 * (which the CLI and older SYNAPSE builds still use); __tests__/govAssignCore.parity.test.ts runs both on the same inputs,
 * so the two cannot drift silently. Change both together.
 *
 * `unknown`/loose records: extraction candidates and items are stored JSON with no typed shape; only the fields read here
 * are relied on.
 */
export const KEY_RE = /^gws:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Loose = Record<string, any>; // stored JSON (candidates, items, established) with no typed shape

/** Only the master admin may run an assignment (approval uses the master-admin exemption). Widening it is governance. */
export const ACTOR_ALLOWLIST = ['ali@colaberry.com'];
const MODES = ['interns', 'bids', 'assign'];

/** Validate every input. Never throws; never echoes a rejected value back. */
export function validateInputs(raw: Loose | null | undefined): { ok: boolean; errors: string[]; value: { mode: string; actor: string; go: boolean; key: string | null; assignee: string | null } } {
  const r = raw || {};
  const errors: string[] = [];
  const mode = String(r.mode || '');
  if (!MODES.includes(mode)) errors.push('mode must be one of ' + MODES.join(', '));
  const actor = String(r.actor || '').trim().toLowerCase();
  if (!ACTOR_ALLOWLIST.includes(actor)) errors.push('actor is not allowed to assign gov bids');
  const go = r.go === undefined || r.go === null || r.go === '' ? '0' : String(r.go);
  if (go !== '0' && go !== '1') errors.push('go must be 0 or 1');
  let key: string | null = null;
  let assignee: string | null = null;
  if (mode === 'assign') {
    key = String(r.key || '');
    if (!KEY_RE.test(key)) errors.push('key must look like gws:<uuid>');
    assignee = String(r.assignee || '');
    if (!UUID_RE.test(assignee)) errors.push('assignee must be a platform identity uuid');
  }
  return { ok: errors.length === 0, errors, value: { mode, actor, go: go === '1', key, assignee: assignee ? assignee.toLowerCase() : null } };
}

export function tracksForCategory(cat: string): string[] {
  return cat === 'scope' ? ['proposal', 'solution_build'] : ['proposal'];
}

/** Extraction candidates -> established requirements, merged by id over the existing ones (existing win), capped at 200. */
export function mapCandidatesToEstablished(candidates: unknown, items: unknown, existing: unknown): Loose[] {
  const catByCand = new Map<string, string>();
  for (const it of (Array.isArray(items) ? items : []) as Loose[]) {
    const frag = it && Array.isArray(it.sourceFragments) && it.sourceFragments[0];
    const reqId = (frag && frag.reqId) || (it && it.id);
    if (reqId && it.category) catByCand.set(String(reqId), String(it.category));
  }
  const out: Loose[] = [];
  const seen = new Set<string>();
  for (const e of (Array.isArray(existing) ? existing : []) as Loose[]) {
    if (e && e.id && !seen.has(String(e.id))) { seen.add(String(e.id)); out.push(e); }
  }
  for (const c of (Array.isArray(candidates) ? candidates : []) as Loose[]) {
    if (!c || !c.id || !c.text || seen.has(String(c.id))) continue;
    const cat = catByCand.get(String(c.id));
    seen.add(String(c.id));
    out.push(Object.assign(
      { id: String(c.id), text: String(c.text).slice(0, 4000) },
      cat ? { category: cat, tracks: tracksForCategory(cat) } : {},
      { applicability: 'always', dueStage: 'submission', bindingStatus: 'binding_solicitation_requirement' },
    ));
  }
  return out.slice(0, 200);
}

const APPROVED = ['approved_bid_pursuit', 'rfi_response'];

export type AssignStep = 'establish' | 'approve' | 'ensure_delivery_project' | 'build_spec' | 'materialize' | 'authorize_build';
export interface PlannerState {
  qualification: { version: number; decision: string | null; deliveryProjectId: string | null; attested: boolean; establishedCount: number } | null;
  candidateCount: number;
  materialized: { projectId: string; assigneeIdentityId: string | null; assigneeName: string | null } | null;
  assignee: string | null;
  authorized?: boolean;
}
export interface Blocked { reason: 'already_assigned' | 'no_qualification' | 'evidence_insufficient' | 'no_requirements'; message: string }
export interface Plan { steps: AssignStep[]; blocked: Blocked | null }

/** What is left to do for a bid, from its current state. */
export function planSteps(state: PlannerState | null | undefined): Plan {
  const s = (state || {}) as Partial<PlannerState>;
  const q = s.qualification || null;
  const m = s.materialized || null;
  if (m && m.projectId) {
    if (s.assignee && m.assigneeIdentityId && m.assigneeIdentityId !== s.assignee) {
      return { steps: [], blocked: { reason: 'already_assigned', message: 'Already assigned to ' + (m.assigneeName || 'another intern') + '. Nothing changed.' } };
    }
    return { steps: s.authorized === false ? ['authorize_build'] : [], blocked: null };
  }
  if (!q) return { steps: [], blocked: { reason: 'no_qualification', message: 'This bid has no qualification workspace. Upload its solicitation ZIP first.' } };
  if (!q.attested) return { steps: [], blocked: { reason: 'evidence_insufficient', message: 'No attested solicitation ZIP. Upload the ZIP in the admin workspace first.' } };
  const approved = APPROVED.includes(String(q.decision));
  const steps: AssignStep[] = [];
  if (!approved) {
    if (!((s.candidateCount ?? 0) > 0) && !(q.establishedCount > 0)) {
      return { steps: [], blocked: { reason: 'no_requirements', message: 'No extracted requirements yet. Run requirements extraction first.' } };
    }
    steps.push('establish', 'approve');
  }
  if (!q.deliveryProjectId || !approved) steps.push('ensure_delivery_project');
  steps.push('build_spec', 'materialize', 'authorize_build');
  return { steps, blocked: null };
}

/** First usable date in priority order, verbatim; null when none parses. */
export function pickDeadline(candidates: unknown[]): string | null {
  for (const c of Array.isArray(candidates) ? candidates : []) {
    if (c === null || c === undefined || c === '') continue;
    if (!Number.isNaN(Date.parse(String(c)))) return String(c);
  }
  return null;
}

export interface InternIn { identityId: string; email: string; name?: string | null; hasProject?: boolean }
export interface InternOut { identityId: string; email: string; name: string; hasProject: boolean; onGov: boolean }
/** The gov team first (interns already on a gov build), then everyone else, by name. */
export function rankInterns(interns: readonly InternIn[], govEmails: readonly string[]): InternOut[] {
  const gov = new Set((govEmails || []).map((e) => String(e || '').toLowerCase()));
  return (Array.isArray(interns) ? interns : [])
    .filter((i) => i && i.identityId && i.email)
    .map((i) => ({ identityId: i.identityId, email: i.email, name: i.name || i.email, hasProject: !!i.hasProject, onGov: gov.has(String(i.email).toLowerCase()) }))
    .sort((a, b) => (Number(b.onGov) - Number(a.onGov)) || a.name.localeCompare(b.name));
}

export interface BidIn { key: string; title?: string | null; agency?: string | null; deadline?: string | null; attested: boolean; candidateCount: number; assignedTo?: string | null }
export interface BidOut { key: string; title: string; agency: string; deadline: string | null }
/** Bids the picker offers: attested, with requirements, unassigned, not past deadline; soonest first, unknown last. */
export function assignableBids(rows: readonly BidIn[], todayIso: string): BidOut[] {
  const today = String(todayIso || '').slice(0, 10);
  return (Array.isArray(rows) ? rows : [])
    .filter((b) => b && KEY_RE.test(String(b.key)) && b.attested && b.candidateCount > 0 && !b.assignedTo)
    .filter((b) => !b.deadline || String(b.deadline).slice(0, 10) >= today)
    .map((b) => ({ key: b.key, title: b.title || b.key, agency: b.agency || '', deadline: b.deadline ? String(b.deadline).slice(0, 10) : null }))
    .sort((a, b) => (a.deadline || '9999').localeCompare(b.deadline || '9999') || a.title.localeCompare(b.title));
}

/** One-line plain-English result for a person. */
export function resultText(r: Loose | null | undefined): string {
  if (!r) return 'No result.';
  if (r.error) return 'Not assigned: ' + r.error;
  if (r.blocked) return r.blocked.message;
  if (Array.isArray(r.bids)) return r.bids.length + ' gov bids ready to assign.';
  if (Array.isArray(r.interns)) return r.interns.length + ' active interns (' + r.interns.filter((i: Loose) => !i.hasProject).length + ' without a project).';
  if (!Array.isArray(r.steps)) return 'No result.';
  if (!r.go) return 'Dry run: would ' + (r.steps.length ? r.steps.join(' -> ') : 'change nothing (already assigned)') + '.';
  if (r.project) return 'Assigned to ' + (r.assigneeName || 'the intern') + ': ' + r.project.tasks + ' tasks due by ' + (r.lastDue || r.deadline || 'n/a') + '.';
  return 'Already assigned to ' + (r.assigneeName || 'the intern') + '. Nothing changed.';
}
