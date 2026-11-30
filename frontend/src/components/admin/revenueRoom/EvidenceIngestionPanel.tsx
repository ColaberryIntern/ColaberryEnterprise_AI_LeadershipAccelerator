import React, { useCallback, useEffect, useState } from 'react';
import api from '../../../utils/api';
import {
  DeclarationTable,
  IngestionData,
  ProposalTable,
  RunCounts,
  RunHistory,
  TrustHeadline,
  UnmatchedContainer,
} from './EvidenceIngestionView';

/**
 * R5: the evidence ingestion panel on the Revenue Room board.
 *
 * All of the judgment is in `EvidenceIngestionView`, which is pure. This file does the three
 * impure things: fetch the state, run the ingestion on request, and declare a container.
 *
 * WHY THE RUN BUTTON IS SAFE TO MASH
 *
 * Linking is idempotent at the database, so a second run creates nothing and reports its links
 * as already present. The button is disabled while a run is in flight for the reader's sake,
 * not the spine's.
 *
 * WHY A DECLARATION ASKS FOR ITS REASON
 *
 * The form requires a sentence of evidence before it will submit. A container becoming
 * evidence for a revenue bet on somebody's judgment is exactly the thing a reader will want to
 * argue with in three months, and a mapping nobody can audit is indistinguishable from a guess.
 */

interface Initiative { type: string; key: string; label: string }

const RELATIONS = ['produced', 'discussed', 'decided', 'submitted', 'met', 'corresponded'];

/** The declare form. Inline rather than a modal: it is five fields and one of them is prose. */
function DeclareForm({ container, initiatives, busy, onCancel, onSubmit }: {
  container: UnmatchedContainer;
  initiatives: Initiative[];
  busy: boolean;
  onCancel: () => void;
  onSubmit: (body: Record<string, unknown>) => void;
}) {
  const [initiativeKey, setInitiativeKey] = useState(initiatives[0]?.key ?? '');
  const [relation, setRelation] = useState('produced');
  const [confidence, setConfidence] = useState(70);
  const [evidence, setEvidence] = useState('');

  const chosen = initiatives.find((i) => i.key === initiativeKey);
  const ready = Boolean(chosen) && evidence.trim().length >= 10;

  return (
    <div className="border rounded p-3 mb-3" data-testid="declare-form">
      <div style={{ fontWeight: 700 }}>{`Declare: ${container.label}`}</div>
      <div className="small mb-2" style={{ color: 'var(--text-muted)' }}>
        {`${container.kind} ${container.id}, holding ${container.todoCount} todos. Every one of `}
        {'them will be linked to the initiative you choose.'}
      </div>

      <div className="row g-2">
        <div className="col-md-5">
          <label className="form-label small fw-medium" htmlFor="r5-initiative">Initiative</label>
          <select
            id="r5-initiative"
            className="form-select form-select-sm"
            value={initiativeKey}
            disabled={busy}
            onChange={(e) => setInitiativeKey(e.target.value)}
          >
            {initiatives.map((i) => <option key={i.key} value={i.key}>{i.label}</option>)}
          </select>
        </div>
        <div className="col-md-3">
          <label className="form-label small fw-medium" htmlFor="r5-relation">As</label>
          <select
            id="r5-relation"
            className="form-select form-select-sm"
            value={relation}
            disabled={busy}
            onChange={(e) => setRelation(e.target.value)}
          >
            {RELATIONS.map((r) => <option key={r} value={r}>{r}</option>)}
          </select>
        </div>
        <div className="col-md-4">
          <label className="form-label small fw-medium" htmlFor="r5-confidence">
            {`Confidence: ${confidence}%`}
          </label>
          <input
            id="r5-confidence"
            type="range"
            className="form-range"
            min={5}
            max={100}
            step={5}
            value={confidence}
            disabled={busy}
            onChange={(e) => setConfidence(Number(e.target.value))}
          />
        </div>
      </div>

      <div className="mt-2">
        <label className="form-label small fw-medium" htmlFor="r5-evidence">
          Why this container belongs to that initiative
        </label>
        <textarea
          id="r5-evidence"
          className="form-control form-control-sm"
          rows={2}
          value={evidence}
          disabled={busy}
          placeholder="What makes this mapping right, in a sentence someone can argue with later."
          onChange={(e) => setEvidence(e.target.value)}
        />
        <div className="form-text">
          Required. It is stored on every link this declaration produces.
        </div>
      </div>

      <div className="d-flex gap-2 mt-2">
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={busy || !ready}
          onClick={() => onSubmit({
            kind: container.kind,
            id: container.id,
            label: container.label,
            initiativeType: chosen?.type,
            initiativeKey,
            relation,
            confidence: confidence / 100,
            evidence: evidence.trim(),
          })}
        >
          {busy ? 'Saving...' : 'Declare'}
        </button>
        <button
          type="button"
          className="btn btn-outline-secondary btn-sm"
          disabled={busy}
          onClick={onCancel}
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

const BASE = '/api/admin/commercialization/evidence-ingestion';

export default function EvidenceIngestionPanel() {
  const [data, setData] = useState<(IngestionData & { initiatives: Initiative[] }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [declaring, setDeclaring] = useState<UnmatchedContainer | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await api.get(BASE);
      setData(res.data?.data ?? null);
      setError(null);
    } catch (err: any) {
      // The panel says it could not read rather than rendering an empty one, which would be
      // the exact confusion this whole feature exists to remove.
      setError(err?.response?.data?.message || 'The ingestion state could not be read.');
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const run = useCallback(async () => {
    setBusy(true);
    try {
      await api.post(`${BASE}/run`);
      await load();
    } catch (err: any) {
      setError(err?.response?.data?.message || 'The run could not be started.');
    } finally {
      setBusy(false);
    }
  }, [load]);

  const declare = useCallback(async (body: Record<string, unknown>) => {
    setBusy(true);
    try {
      await api.put(`${BASE}/container`, body);
      setDeclaring(null);
      await load();
    } catch (err: any) {
      setError(err?.response?.data?.message || 'The declaration was not stored.');
    } finally {
      setBusy(false);
    }
  }, [load]);

  if (error && !data) {
    return <div className="alert alert-warning mb-0" role="alert">{error}</div>;
  }
  if (!data) {
    return <p className="small mb-0" style={{ color: 'var(--text-muted)' }}>Loading...</p>;
  }

  return (
    <div data-testid="evidence-ingestion-panel">
      {error && <div className="alert alert-warning" role="alert">{error}</div>}

      <TrustHeadline health={data.health} />

      <div className="d-flex gap-2 align-items-center mb-3">
        <button
          type="button"
          className="btn btn-outline-primary btn-sm"
          disabled={busy}
          onClick={run}
        >
          {busy ? 'Running...' : 'Run ingestion now'}
        </button>
        <span className="small" style={{ color: 'var(--text-muted)' }}>
          Reads the Basecamp mirror. Makes no Basecamp calls, and running it twice links
          nothing twice.
        </span>
      </div>

      {data.health.latest && (
        <div className="mb-3">
          <h6 className="fw-semibold">What the last run did</h6>
          <RunCounts run={data.health.latest} />
          {data.health.latest.errorSummary && (
            <div className="small mt-2" style={{ color: '#C20E1E' }}>
              {data.health.latest.errorSummary}
            </div>
          )}
        </div>
      )}

      <h6 className="fw-semibold">Declared containers</h6>
      <div className="mb-3"><DeclarationTable map={data.map} /></div>

      <h6 className="fw-semibold">Undeclared, biggest first</h6>
      <p className="small" style={{ color: 'var(--text-muted)' }}>
        Most Basecamp todos are not evidence about a revenue initiative and should stay
        undeclared. These are the ones large enough to be worth a decision.
      </p>
      {declaring && (
        <DeclareForm
          container={declaring}
          initiatives={data.initiatives}
          busy={busy}
          onCancel={() => setDeclaring(null)}
          onSubmit={declare}
        />
      )}
      <div className="mb-3">
        <ProposalTable proposals={data.proposals} onAssign={setDeclaring} />
      </div>

      <h6 className="fw-semibold">Recent runs</h6>
      <RunHistory runs={data.runs} />
    </div>
  );
}
