import React from 'react';
import { Link } from 'react-router-dom';
import { SectionCard } from '../../../components/admin/shell';
import type { ClientDetail } from './clientTypes';

/**
 * The Interview tab (2026-12-22 redesign): the AI write-up grouped by what it covers, the transcript,
 * and what they told us on the form.
 */

const DIMENSION_LABEL: Record<string, string> = {
  actors: 'Who is involved', current_workflow: 'How it works today', pain_points: 'What hurts', desired_outcome: 'What they want',
  success_definition: 'How they will judge success', data: 'Data they have', systems: 'Systems', requirements: 'Must haves',
  exceptions: 'Exceptions', unknowns: 'Still unclear',
};
const labelOf = (d: string): string => DIMENSION_LABEL[d] || d.replace(/_/g, ' ');

function InterviewCard({ c }: { c: ClientDetail }): React.ReactElement {
  const groups = new Map<string, string[]>();
  c.writeup.forEach((w) => groups.set(w.dimension, [...(groups.get(w.dimension) || []), w.value]));
  return (
    <SectionCard title={`What the interview found${c.interviewedVia ? ` (${c.interviewedVia === 'call' ? 'phone' : 'typed'})` : ''}`} icon="chat-voice-line">
      {c.writeup.length ? (
        <div data-testid="writeup">
          {Array.from(groups.entries()).map(([dim, values]) => (
            <div key={dim} className="ecp-wu">
              <div className="ecp-wu__l">{labelOf(dim)}</div>
              <div>{values.map((v, n) => <p key={n}>{v}</p>)}</div>
            </div>
          ))}
        </div>
      ) : (
        <p className="small text-muted mb-0">Not interviewed yet.</p>
      )}
      {c.transcript ? (
        <details className="small mt-2">
          <summary className="fw-semibold">Transcript</summary>
          <pre className="small mb-0 mt-2" style={{ whiteSpace: 'pre-wrap' }}>{c.transcript}</pre>
        </details>
      ) : null}
    </SectionCard>
  );
}

function FormFacts({ c }: { c: ClientDetail }): React.ReactElement {
  return (
    <SectionCard title="What they told us on the form" icon="file-list-3-line">
      <dl className="ecp-kv">
        <dt>Process</dt><dd>{c.process}</dd>
        <dt>Today</dt>
        <dd>
          {c.peopleCount ?? '?'} people, {c.hoursPerWeek ?? '?'} hrs/week
          {c.hoursPerYear ? ` (${c.hoursPerYear.toLocaleString('en-US')} hrs/year)` : ''}
        </dd>
        <dt>AI must return</dt><dd>{c.requiredReturn || 'not stated'}</dd>
        <dt>Service</dt><dd>{c.service || 'not stated'}</dd>
        <dt>Start</dt><dd>{c.startTiming || 'not stated'}</dd>
        <dt>Also decides</dt><dd>{c.otherDeciders || 'not stated'}</dd>
        <dt>Website</dt><dd>{c.website || 'not stated'}</dd>
        <dt>Phone</dt><dd>{c.phone}</dd>
        {c.leadId ? <><dt>Lead</dt><dd><Link to={`/admin/leads/${c.leadId}`}>Lead {c.leadId}</Link></dd></> : null}
      </dl>
    </SectionCard>
  );
}

export default function ClientFacts({ c }: { c: ClientDetail }): React.ReactElement {
  return (
    <div className="row g-3" data-testid="tab-interview">
      <div className="col-lg-7"><InterviewCard c={c} /></div>
      <div className="col-lg-5"><FormFacts c={c} /></div>
    </div>
  );
}
