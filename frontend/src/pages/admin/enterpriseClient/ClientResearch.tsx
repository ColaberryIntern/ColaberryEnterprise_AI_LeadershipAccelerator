import React from 'react';
import { SectionCard, StatusBadge } from '../../../components/admin/shell';
import type { ClientDetail } from './clientTypes';

/** The AI research and pilot options. Moved verbatim in EP1.3. */
export default function ClientResearch({ c }: { c: ClientDetail }): React.ReactElement {
  return (
    <SectionCard title="Research and pilot options (AI)" icon="search-eye-line">
      {c.research ? (
        <div className="small">
          <p className="mb-2">{c.research.summary}</p>
          {c.research.open_questions?.length ? (
            <>
              <div className="fw-semibold">Still to learn</div>
              <ul>
                {c.research.open_questions.map((q, n) => (
                  <li key={n}>{q}</li>
                ))}
              </ul>
            </>
          ) : null}
          <ol className="mb-0" data-testid="options">
            {(c.pilotOptions || []).map((o, n) => (
              <li key={n} className="mb-2">
                <strong>{o.title}</strong> <StatusBadge label={o.service} tone="teal" />
                <div>{o.what_it_does}</div>
                <div className="text-muted">Success: {o.success_measure}</div>
                {o.roi ? <div className="text-muted">Potential return (internal): {o.roi.hours_high !== null ? `about ${o.roi.hours_low} to ${o.roi.hours_high} hours a year` : 'no hours given'}, {o.roi.share_low}-{o.roi.share_high}%</div> : null}
              </li>
            ))}
          </ol>
        </div>
      ) : (
        <p className="small text-muted mb-0">The AI researches the company a few minutes after the interview.</p>
      )}
    </SectionCard>
  );
}
