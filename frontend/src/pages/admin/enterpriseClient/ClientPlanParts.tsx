import React, { useState } from 'react';
import type { ClientPlanReview, PlanFlag, PlanNotes } from './clientTypes';

/** The pieces of the build plan card (ClientPlanCard.tsx): what to check, the plan itself, the notes, the pages. */

export function PlanFlags({ flags, checked, onCheck, onAnswer }: {
  flags: PlanFlag[]; checked: ReadonlySet<string>; onCheck: (code: string, on: boolean) => void; onAnswer: (question: string) => void;
}): React.ReactElement | null {
  if (!flags.length) return <p className="small text-muted mb-3">Nothing was flagged.</p>;
  return (
    <div className="mb-3" data-testid="plan-flags">
      <h3 className="h6">Check these before you approve</h3>
      <ul className="list-group">
        {flags.map((f) => (
          <li key={f.code} className="list-group-item">
            <div className="form-check mb-0">
              <input className="form-check-input" type="checkbox" id={`flag-${f.code}`} checked={checked.has(f.code)} onChange={(e) => onCheck(f.code, e.target.checked)} />
              <label className="form-check-label" htmlFor={`flag-${f.code}`}>{f.message}</label>
            </div>
            {f.details.length ? (
              <details className="small ms-4">
                <summary>Show {f.details.length}</summary>
                <ul className="mb-0 ps-3">
                  {f.details.map((d) => (
                    <li key={d}>
                      {d}
                      {f.code === 'open_questions' ? <button type="button" className="btn btn-link btn-sm py-0" onClick={() => onAnswer(d)}>Answer it</button> : null}
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function PlanOutline({ outline }: { outline: NonNullable<ClientPlanReview['outline']> }): React.ReactElement {
  return (
    <div className="mb-3" data-testid="plan-outline">
      <h3 className="h6">The plan</h3>
      {outline.releases.map((r, n) => (
        <details key={r.key} className="border rounded px-3 py-2 mb-2" open={n === 0}>
          <summary><strong>{r.name}</strong> <span className="text-muted small">{r.stories.length} {r.stories.length === 1 ? 'story' : 'stories'}</span></summary>
          <p className="small text-muted mb-1">{r.goal}</p>
          <ul className="small mb-0 ps-3">{r.stories.map((s) => <li key={s.id}>{s.title}</li>)}</ul>
        </details>
      ))}
      <details className="border rounded px-3 py-2">
        <summary><strong>Requirements</strong> <span className="text-muted small">{outline.requirements.length}</span></summary>
        <ul className="small mb-0 ps-3">{outline.requirements.map((r) => <li key={r.id}>{r.statement}</li>)}</ul>
      </details>
    </div>
  );
}

type Source = NonNullable<NonNullable<ClientPlanReview['plan']>['sources']>[number];
const howUsed = (s: Source): string => {
  if (!s.readable) return 'could not be read';
  if (s.used >= s.chars) return 'used in full';
  return s.used ? `used ${s.used.toLocaleString('en-US')} of ${s.chars.toLocaleString('en-US')} characters` : 'did not fit, not used';
};

export function PlanSources({ sources }: { sources: Source[] }): React.ReactElement | null {
  if (!sources.length) return null;
  return (
    <div className="mb-3" data-testid="plan-sources">
      <h3 className="h6">Written from</h3>
      <ul className="small mb-0 ps-3">
        {/* Two uploads can share a name; the list never changes order. */}
        {/* eslint-disable-next-line react/no-array-index-key */}
        {sources.map((s, n) => <li key={n}>{s.label}: {howUsed(s)}</li>)}
      </ul>
    </div>
  );
}

export function PlanNotesEditor({ value, onChange, onSave, busy, saved }: {
  value: PlanNotes; onChange: (n: PlanNotes) => void; onSave: () => void; busy: boolean; saved: boolean;
}): React.ReactElement {
  const decide = (i: number, patch: Partial<PlanNotes['decisions'][number]>) =>
    onChange({ ...value, decisions: value.decisions.map((d, n) => (n === i ? { ...d, ...patch } : d)) });
  const incomplete = value.decisions.some((d) => !d.question.trim() || !d.answer.trim());
  return (
    <div className="mb-3" data-testid="plan-notes">
      <h3 className="h6">Notes and decisions</h3>
      <p className="small text-muted mb-2">The next plan uses these. A decision wins over anything said in the interview.</p>
      <label className="form-label small fw-semibold" htmlFor="plan-kickoff">Kickoff notes</label>
      <textarea id="plan-kickoff" className="form-control form-control-sm mb-3" rows={4} maxLength={60000} value={value.kickoff} onChange={(e) => onChange({ ...value, kickoff: e.target.value })} />
      {value.decisions.map((d, i) => (
        // Rows have no id of their own; they are only ever edited in place, added last, or removed.
        // eslint-disable-next-line react/no-array-index-key
        <div key={i} className="row g-2 mb-2 align-items-start">
          <div className="col-md-5"><input className="form-control form-control-sm" aria-label={`Question ${i + 1}`} placeholder="Question" maxLength={500} value={d.question} onChange={(e) => decide(i, { question: e.target.value })} /></div>
          <div className="col-md-6"><input className="form-control form-control-sm" aria-label={`Answer ${i + 1}`} placeholder="What was decided" maxLength={4000} value={d.answer} onChange={(e) => decide(i, { answer: e.target.value })} /></div>
          <div className="col-md-1"><button type="button" className="btn btn-sm btn-outline-secondary" aria-label={`Remove decision ${i + 1}`} onClick={() => onChange({ ...value, decisions: value.decisions.filter((_, n) => n !== i) })}>×</button></div>
        </div>
      ))}
      <div className="d-flex flex-wrap gap-2 align-items-center">
        <button type="button" className="btn btn-sm btn-outline-secondary" disabled={value.decisions.length >= 50} onClick={() => onChange({ ...value, decisions: [...value.decisions, { question: '', answer: '' }] })}>Add a decision</button>
        <button type="button" className="btn btn-sm btn-outline-primary" disabled={busy || incomplete} onClick={onSave}>Save notes</button>
        {incomplete ? <span className="small text-muted">Each decision needs a question and an answer.</span> : null}
        {saved ? <span className="small text-success" role="status">Saved. Build the plan again to use them.</span> : null}
      </div>
    </div>
  );
}

const PAGE_NAME: Record<string, string> = { command_center: 'Command Center', demo: 'Demo', product_demo: 'Product demo', walkthrough_video: 'Walkthrough video' };
const PAGES_SAY: Record<NonNullable<ClientPlanReview['pages']>['state'], string> = {
  none: 'The hosted pages were never built.',
  building: 'The hosted pages are being built. The ones that are up stay up.',
  failed: 'The last page build failed. The pages that were up are still up.',
  behind: 'The hosted pages were built from an older plan.',
  current: 'The hosted pages match the live plan.',
};

export function PlanPages({ pages, busy, onRebuild }: { pages: NonNullable<ClientPlanReview['pages']>; busy: boolean; onRebuild: () => void }): React.ReactElement {
  const [sure, setSure] = useState(false);
  return (
    <div className="border-top pt-3" data-testid="plan-pages">
      <h3 className="h6">Hosted pages</h3>
      <p className="small mb-2">{PAGES_SAY[pages.state]}</p>
      {pages.pages.length ? (
        <ul className="small text-muted ps-3 mb-2">
          {pages.pages.map((p) => <li key={p.kind}>{PAGE_NAME[p.kind] || p.kind}: {p.planVersion === null ? 'plan version unknown' : `built from plan version ${p.planVersion}`}</li>)}
        </ul>
      ) : null}
      {pages.canRebuild && !sure ? <button type="button" className="btn btn-sm btn-outline-primary" disabled={busy} onClick={() => setSure(true)}>Rebuild the pages</button> : null}
      {pages.canRebuild && sure ? (
        <div className="d-flex flex-wrap gap-2 align-items-center">
          <span className="small">This costs about $2 and replaces what the client sees when it finishes.</span>
          <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={() => { setSure(false); onRebuild(); }}>Yes, rebuild</button>
          <button type="button" className="btn btn-sm btn-link" onClick={() => setSure(false)}>Cancel</button>
        </div>
      ) : null}
    </div>
  );
}
