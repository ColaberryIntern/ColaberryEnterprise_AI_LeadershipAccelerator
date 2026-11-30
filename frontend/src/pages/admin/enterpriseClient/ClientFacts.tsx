import React from 'react';
import { Link } from 'react-router-dom';
import { SectionCard } from '../../../components/admin/shell';
import type { ClientDetail } from './clientTypes';

/** What the client told us (form) and the AI interview write-up and transcript. Moved in EP1.3, markup unchanged. */

function FormFacts({ c }: { c: ClientDetail }): React.ReactElement {
  return (
    <SectionCard title="What they told us" icon="file-list-3-line">
      <dl className="row small mb-0">
        <dt className="col-5">Process</dt>
        <dd className="col-7">{c.process}</dd>
        <dt className="col-5">Today</dt>
        <dd className="col-7">
          {c.peopleCount ?? '?'} people, {c.hoursPerWeek ?? '?'} hrs/week
          {c.hoursPerYear ? ` (${c.hoursPerYear.toLocaleString('en-US')} hrs/year)` : ''}
        </dd>
        <dt className="col-5">AI must return</dt>
        <dd className="col-7">{c.requiredReturn || 'not stated'}</dd>
        <dt className="col-5">Service</dt>
        <dd className="col-7">{c.service || 'not stated'}</dd>
        <dt className="col-5">Start</dt>
        <dd className="col-7">{c.startTiming || 'not stated'}</dd>
        <dt className="col-5">Also decides</dt>
        <dd className="col-7">{c.otherDeciders || 'not stated'}</dd>
        <dt className="col-5">Website</dt>
        <dd className="col-7">{c.website || 'not stated'}</dd>
        <dt className="col-5">Phone</dt>
        <dd className="col-7">{c.phone}</dd>
        {c.leadId ? (
          <>
            <dt className="col-5">Lead</dt>
            <dd className="col-7">
              <Link to={`/admin/leads/${c.leadId}`}>Lead {c.leadId}</Link>
            </dd>
          </>
        ) : null}
      </dl>
    </SectionCard>
  );
}

function InterviewCard({ c }: { c: ClientDetail }): React.ReactElement {
  return (
    <SectionCard title={`AI interview${c.interviewedVia ? ` (${c.interviewedVia === 'call' ? 'phone' : 'typed'})` : ''}`} icon="chat-voice-line">
      {c.writeup.length ? (
        <ul className="small mb-2" data-testid="writeup">
          {c.writeup.map((w, n) => (
            <li key={n}>
              <span className="text-muted">{w.dimension.replace(/_/g, ' ')}:</span> {w.value}
            </li>
          ))}
        </ul>
      ) : (
        <p className="small text-muted mb-0">Not interviewed yet.</p>
      )}
      {c.transcript ? (
        <details className="small">
          <summary>Transcript</summary>
          <pre className="small mb-0" style={{ whiteSpace: 'pre-wrap' }}>{c.transcript}</pre>
        </details>
      ) : null}
    </SectionCard>
  );
}

export default function ClientFacts({ c }: { c: ClientDetail }): React.ReactElement {
  return (
    <>
      <FormFacts c={c} />
      <InterviewCard c={c} />
    </>
  );
}
