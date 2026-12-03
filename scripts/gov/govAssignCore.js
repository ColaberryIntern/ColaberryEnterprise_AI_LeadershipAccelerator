// govAssignCore.js - PURE logic for "assign a vetted gov bid to an intern" (no I/O, no requires).
// Shared by three callers, so it is written to run in all of them unchanged:
//   - scripts/gov/assignBid.js (local CLI)           -> require('./govAssignCore')
//   - scripts/gov/remote/govAssign.js (prod container, piped over ssh: the caller prepends this file's text)
//   - the Synapse extension's Assign button            -> same bundle as the CLI
// It mirrors what the admin Gov Qualification page does by hand (AdminGovQualificationPage.establishSelected,
// tracksForCategory, the deadline fallback chain), so an assignment made here is indistinguishable from one
// made in the admin UI. Session CC-20261202-goul.
(function (root) {
  'use strict';

  const KEY_RE = /^gws:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  // Only the master admin may run an assignment: approval uses the master-admin self-approval exemption,
  // which the service audit-logs. Widening this list is a governance change, not a config tweak.
  const ACTOR_ALLOWLIST = ['ali@colaberry.com'];
  const MODES = ['interns', 'bids', 'assign'];

  /** Validate every input. Returns { ok, errors, value }. Never throws; never echoes a rejected value back. */
  function validateInputs(raw) {
    const r = raw || {};
    const errors = [];
    const mode = String(r.mode || '');
    if (!MODES.includes(mode)) errors.push('mode must be one of ' + MODES.join(', '));
    const actor = String(r.actor || '').trim().toLowerCase();
    if (!ACTOR_ALLOWLIST.includes(actor)) errors.push('actor is not allowed to assign gov bids');
    const go = r.go === undefined || r.go === null || r.go === '' ? '0' : String(r.go);
    if (go !== '0' && go !== '1') errors.push('go must be 0 or 1');
    let key = null;
    let assignee = null;
    if (mode === 'assign') {
      key = String(r.key || '');
      if (!KEY_RE.test(key)) errors.push('key must look like gws:<uuid>');
      assignee = String(r.assignee || '');
      if (!UUID_RE.test(assignee)) errors.push('assignee must be a platform identity uuid');
    }
    return { ok: errors.length === 0, errors, value: { mode, actor, go: go === '1', key, assignee: assignee ? assignee.toLowerCase() : null } };
  }

  /** Same rule as the admin page: only a `scope` requirement feeds the solution build; everything else is proposal-only. */
  function tracksForCategory(cat) {
    return cat === 'scope' ? ['proposal', 'solution_build'] : ['proposal'];
  }

  /**
   * Extraction candidates -> established requirements, exactly as establishSelected builds them, merged by id over
   * whatever is already established (existing entries win, so a reviewer's edits are never overwritten).
   */
  function mapCandidatesToEstablished(candidates, items, existing) {
    const catByCand = new Map();
    for (const it of Array.isArray(items) ? items : []) {
      const frag = it && Array.isArray(it.sourceFragments) && it.sourceFragments[0];
      const reqId = (frag && frag.reqId) || (it && it.id);
      if (reqId && it.category) catByCand.set(String(reqId), String(it.category));
    }
    const out = [];
    const seen = new Set();
    for (const e of Array.isArray(existing) ? existing : []) {
      if (e && e.id && !seen.has(String(e.id))) { seen.add(String(e.id)); out.push(e); }
    }
    for (const c of Array.isArray(candidates) ? candidates : []) {
      if (!c || !c.id || !c.text || seen.has(String(c.id))) continue;
      const cat = catByCand.get(String(c.id));
      seen.add(String(c.id));
      out.push(Object.assign(
        { id: String(c.id), text: String(c.text).slice(0, 4000) },
        cat ? { category: cat, tracks: tracksForCategory(cat) } : {},
        { applicability: 'always', dueStage: 'submission', bindingStatus: 'binding_solicitation_requirement' },
      ));
    }
    return out.slice(0, 200); // the decision route's own cap
  }

  const APPROVED = ['approved_bid_pursuit', 'rfi_response'];

  /**
   * What is left to do for a bid, from its current state. PURE.
   * state = { qualification: { version, decision, deliveryProjectId, attested, establishedCount } | null,
   *           candidateCount, materialized: { projectId, assigneeIdentityId, assigneeName } | null, assignee,
   *           authorized: true | false | undefined (an active solution_build authorization exists) }
   * Returns { steps: [...], blocked: null | { reason, message } }.
   */
  function planSteps(state) {
    const s = state || {};
    const q = s.qualification || null;
    const m = s.materialized || null;
    if (m && m.projectId) {
      if (s.assignee && m.assigneeIdentityId && m.assigneeIdentityId !== s.assignee) {
        return { steps: [], blocked: { reason: 'already_assigned', message: 'Already assigned to ' + (m.assigneeName || 'another intern') + '. Nothing changed.' } };
      }
      // Done, unless a previous run died between materialize and authorize: then only the authorization is left
      // (T1 verifier finding 5; authorizeBuild is a plain insert, so it runs only when none exists).
      return { steps: s.authorized === false ? ['authorize_build'] : [], blocked: null };
    }
    if (!q) return { steps: [], blocked: { reason: 'no_qualification', message: 'This bid has no qualification workspace. Upload its solicitation ZIP first.' } };
    if (!q.attested) return { steps: [], blocked: { reason: 'evidence_insufficient', message: 'No attested solicitation ZIP. Upload the ZIP in the admin workspace first.' } };
    const approved = APPROVED.includes(q.decision);
    const steps = [];
    if (!approved) {
      if (!(s.candidateCount > 0) && !(q.establishedCount > 0)) {
        return { steps: [], blocked: { reason: 'no_requirements', message: 'No extracted requirements yet. Run requirements extraction first.' } };
      }
      steps.push('establish', 'approve');
    }
    if (!q.deliveryProjectId || !approved) steps.push('ensure_delivery_project');
    steps.push('build_spec', 'materialize', 'authorize_build');
    return { steps, blocked: null };
  }

  /** First usable date in priority order -> 'YYYY-MM-DD' or the verbatim ISO; null when none parses. */
  function pickDeadline(candidates) {
    for (const c of Array.isArray(candidates) ? candidates : []) {
      if (c === null || c === undefined || c === '') continue;
      const t = Date.parse(String(c));
      if (!Number.isNaN(t)) return String(c);
    }
    return null;
  }

  /**
   * Intern picker order (Ali, 2026-12-03: "the interns that work on gov contracts are Omolola, Obi, Akiwam,
   * Samrawit"): the gov team first (interns already on a gov build), then everyone else, by name within each.
   * interns: [{ identityId, email, name, hasProject }]; govEmails: emails already holding a gov build.
   */
  function rankInterns(interns, govEmails) {
    const gov = new Set((govEmails || []).map((e) => String(e || '').toLowerCase()));
    return (Array.isArray(interns) ? interns : [])
      .filter((i) => i && i.identityId && i.email)
      .map((i) => ({ identityId: i.identityId, email: i.email, name: i.name || i.email, hasProject: !!i.hasProject, onGov: gov.has(String(i.email).toLowerCase()) }))
      .sort((a, b) => (Number(b.onGov) - Number(a.onGov)) || a.name.localeCompare(b.name));
  }

  /**
   * Bids the picker offers: attested, with requirements, not yet assigned, not past their deadline. Soonest first
   * (an unknown deadline sorts last). rows: [{ key, title, agency, deadline, attested, candidateCount, assignedTo }].
   */
  function assignableBids(rows, todayIso) {
    const today = String(todayIso || '').slice(0, 10);
    return (Array.isArray(rows) ? rows : [])
      .filter((b) => b && KEY_RE.test(String(b.key)) && b.attested && b.candidateCount > 0 && !b.assignedTo)
      .filter((b) => !b.deadline || String(b.deadline).slice(0, 10) >= today)
      .map((b) => ({ key: b.key, title: b.title || b.key, agency: b.agency || '', deadline: b.deadline ? String(b.deadline).slice(0, 10) : null }))
      .sort((a, b) => (a.deadline || '9999') .localeCompare(b.deadline || '9999') || a.title.localeCompare(b.title));
  }

  /** One-line plain-English result for a person (the button's toast, the CLI's last line). */
  function resultText(r) {
    if (!r) return 'No result.';
    if (r.error) return 'Not assigned: ' + r.error;
    if (r.blocked) return r.blocked.message;
    if (Array.isArray(r.bids)) return r.bids.length + ' gov bids ready to assign.';
    if (Array.isArray(r.interns)) return r.interns.length + ' active interns (' + r.interns.filter((i) => !i.hasProject).length + ' without a project).';
    if (!Array.isArray(r.steps)) return 'No result.';
    if (!r.go) return 'Dry run: would ' + (r.steps.length ? r.steps.join(' -> ') : 'change nothing (already assigned)') + '.';
    if (r.project) return 'Assigned to ' + (r.assigneeName || 'the intern') + ': ' + r.project.tasks + ' tasks due by ' + (r.lastDue || r.deadline || 'n/a') + '.';
    return 'Already assigned to ' + (r.assigneeName || 'the intern') + '. Nothing changed.';
  }

  const api = { KEY_RE, UUID_RE, ACTOR_ALLOWLIST, validateInputs, assignableBids, tracksForCategory, mapCandidatesToEstablished, planSteps, pickDeadline, rankInterns, resultText };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.GovAssignCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
