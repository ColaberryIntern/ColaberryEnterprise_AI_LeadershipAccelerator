import React, { useEffect, useState } from 'react';
import { SectionCard } from '../shell';
import {
  fetchMyCandidates, createMyCandidate, errorMessage,
  CANDIDATE_TITLE_MIN, CANDIDATE_TITLE_MAX, CANDIDATE_NOTE_MAX,
  type MyCandidate, type MyCandidatesResponse,
} from '../../../services/myCandidatesApi';

/**
 * The capability candidate list for the domains the signed-in person owns, and the control that
 * adds one.
 *
 * ## What this fixes
 *
 * `L0-CHOOSE`, the first rung of the capability ladder, is "Pick one from the list". The list is
 * `agent_domain_candidates`, seeded four per domain from each domain's committed capability
 * matrix. Both of its endpoints have been live and gated since the schema landed and NEITHER had
 * a caller in the frontend, so a manager who agreed three tasks with their builder had nowhere in
 * the product to put them. They were told to open "My Domain", which showed their domain's story
 * counts and no candidates at all.
 *
 * ## Three states, kept distinct, for the same reason the page around it does
 *
 * Loading, failed, and owns-no-domain are rendered separately, and the server's `reason` is
 * printed verbatim in the last case. Collapsing them is how "it is broken" and "nobody has
 * proposed anything yet" become indistinguishable, which is the failure this page's own header
 * records.
 *
 * ## Adding a candidate claims nothing about the product
 *
 * A new row is written `product_state: 'unchecked'` by the service, whatever the caller sends, and
 * the copy here says so. The alternative, letting the form imply the capability now exists, is
 * the one genuinely misleading thing this control could do: the list is a queue of proposals, and
 * `unchecked` is what keeps it from reading as a feature inventory.
 *
 * ## Every figure comes from the API
 *
 * No candidate count, domain name or stage label is written into this file. A test asserts that
 * by reading this source, because the counts in this programme have moved repeatedly and every
 * time the stale number sat in prose nobody re-derived.
 */
export default function CandidateBoardCard() {
  const [data, setData] = useState<MyCandidatesResponse | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  /**
   * Re-read the list after a row is added.
   *
   * Deliberately does NOT touch `loading`. Setting it would swap the whole card for the spinner
   * and take the server's "On the list." sentence off the screen in the same frame it appeared,
   * which is the one thing the person needs to see. A refresh that fails also leaves the list
   * standing rather than replacing it with an error, because the row did land: the add is the
   * operation that was asked for, and the re-read is housekeeping.
   */
  const refresh = () => {
    fetchMyCandidates().then((r) => setData(r)).catch(() => { /* the add already succeeded */ });
  };

  useEffect(() => {
    let live = true;
    fetchMyCandidates()
      .then((r) => { if (live) { setData(r); setLoading(false); } })
      .catch((e) => {
        if (!live) return;
        setError(errorMessage(e, 'Could not load your candidate list.'));
        setLoading(false);
      });
    return () => { live = false; };
  }, []);

  if (loading) {
    return (
      <SectionCard title="Capability candidates">
        <div className="d-flex align-items-center gap-2 text-muted small">
          <span className="spinner-border spinner-border-sm" role="status" aria-hidden="true" />
          Loading your candidate list…
        </div>
      </SectionCard>
    );
  }

  // A failure says so. It is never rendered as an empty list.
  if (error) {
    return (
      <SectionCard title="Capability candidates">
        <div className="alert alert-danger mb-0" role="alert">
          <div className="fw-semibold">Could not load your candidate list</div>
          <div className="small">{error}</div>
        </div>
      </SectionCard>
    );
  }

  if (!data) return null;

  if (data.scoped_to_domains.length === 0) {
    return (
      <SectionCard title="Capability candidates">
        {/* The server's own explanation of an ownership gap, not a permissions error. */}
        <p className="text-muted small mb-0">{data.reason}</p>
      </SectionCard>
    );
  }

  return (
    <SectionCard title="Capability candidates">
      <p className="text-muted small">
        The list the first rung picks from. Adding one records that somebody wants it, and nothing
        about whether the product can do it yet.
      </p>

      {/* Printed verbatim, empty list included, so "nobody has proposed anything" is readable. */}
      <p className="small mb-3" style={{ color: 'var(--color-text)' }}>{data.reason}</p>

      {data.candidates.length > 0 && (
        <div className="table-responsive mb-3">
          <table className="table table-hover table-sm mb-0">
            <thead className="table-light">
              <tr>
                <th scope="col">Candidate</th>
                <th scope="col">Domain</th>
                <th scope="col">Product</th>
                <th scope="col">Next step</th>
              </tr>
            </thead>
            <tbody>
              {data.candidates.map((c) => <CandidateRow key={c.id} c={c} />)}
            </tbody>
          </table>
        </div>
      )}

      <AddCandidate domains={data.scoped_to_domains} onAdded={refresh} />
    </SectionCard>
  );
}

function CandidateRow({ c }: { c: MyCandidate }) {
  return (
    <tr>
      <td>
        <div className="fw-semibold">{c.title}</div>
        <div className="text-muted small">
          proposed by <code>{c.source}</code>
          {c.source_note && <> · {c.source_note}</>}
        </div>
      </td>
      <td className="small">{c.domain_key}</td>
      <td className="small">
        {/* `unchecked` is muted on purpose: it is the absence of a verdict, not a verdict. */}
        <span
          className={c.product_state === 'unchecked' ? 'text-muted' : ''}
          style={c.product_state === 'unchecked' ? undefined : { color: 'var(--color-text)' }}
        >
          {c.product_state}
        </span>
        {c.matched_feature_key && (
          <div className="text-muted small">{c.matched_feature_key}</div>
        )}
      </td>
      <td className="small">
        <div>{c.step.action}</div>
        <div className="text-muted">
          {c.step.stage} · {c.step.turn}
        </div>
        {/* The reason the builder cannot move is the whole value of the stage. Never hidden. */}
        {c.step.blocked_reason && (
          <div style={{ color: 'var(--color-secondary)' }}>{c.step.blocked_reason}</div>
        )}
      </td>
    </tr>
  );
}

/**
 * The add control.
 *
 * `source` is sent as `'manager'` and is not a field the form offers. The four sources describe
 * WHERE a candidate came from, and anything typed into this box came from a human who owns the
 * domain. Letting the caller pick `'research'` would let a typed proposal claim the provenance of
 * the seeded, evidence-backed rows, which is the one value in that column.
 */
function AddCandidate({ domains, onAdded }: { domains: string[]; onAdded: () => void }) {
  const [domainKey, setDomainKey] = useState(domains[0] ?? '');
  const [title, setTitle] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [result, setResult] = useState('');

  const trimmed = title.trim();
  const tooShort = trimmed.length > 0 && trimmed.length < CANDIDATE_TITLE_MIN;
  const canSubmit = !busy && trimmed.length >= CANDIDATE_TITLE_MIN && domainKey !== '';

  const submit = () => {
    setBusy(true);
    setProblem('');
    setResult('');
    createMyCandidate({
      domain_key: domainKey,
      title: trimmed,
      source: 'manager',
      source_note: note.trim() || null,
    })
      .then((r) => {
        // The server answers 200 with `created: false` when the title was already there. That is
        // not a failure and must not be rendered as one, so its own sentence is shown.
        setResult(r.note);
        if (r.created) { setTitle(''); setNote(''); }
        onAdded();
      })
      .catch((e) => setProblem(errorMessage(e, 'Could not add that candidate.')))
      .finally(() => setBusy(false));
  };

  return (
    <div className="border-top pt-3">
      <div className="fw-semibold small mb-2">Add a capability to the list</div>

      <div className="row g-2 align-items-end">
        {/* Only rendered as a choice when there is a choice to make. */}
        {domains.length > 1 && (
          <div className="col-12 col-md-3">
            <label className="form-label small fw-medium" htmlFor="cand-domain">Domain</label>
            <select
              id="cand-domain"
              className="form-select form-select-sm"
              value={domainKey}
              onChange={(e) => setDomainKey(e.target.value)}
            >
              {domains.map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
          </div>
        )}

        <div className="col-12 col-md">
          <label className="form-label small fw-medium" htmlFor="cand-title">
            One task, one input, one output
          </label>
          <input
            id="cand-title"
            className="form-control form-control-sm"
            value={title}
            maxLength={CANDIDATE_TITLE_MAX}
            onChange={(e) => setTitle(e.target.value)}
          />
        </div>

        <div className="col-12 col-md-4">
          <label className="form-label small fw-medium" htmlFor="cand-note">
            Where it came from (optional)
          </label>
          <input
            id="cand-note"
            className="form-control form-control-sm"
            value={note}
            maxLength={CANDIDATE_NOTE_MAX}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>

        <div className="col-12 col-md-auto">
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={!canSubmit}
            onClick={submit}
          >
            {busy ? 'Adding…' : 'Add to the list'}
          </button>
        </div>
      </div>

      <div className="form-text">
        It arrives unchecked. Nobody has run it past the product yet, and saying so is the point.
      </div>

      {tooShort && (
        <div className="small mt-1 text-muted">
          A title needs at least {CANDIDATE_TITLE_MIN} characters.
        </div>
      )}
      {/* The server's own words, whether it created the row or found it already there. */}
      {result && <div className="small mt-1" style={{ color: 'var(--color-accent)' }}>{result}</div>}
      {problem && <div className="small mt-1" style={{ color: 'var(--color-secondary)' }}>{problem}</div>}
    </div>
  );
}
