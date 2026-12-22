import React from 'react';
import type { ClientDossier as Dossier } from './clientTypes';

/** The section order and labels match the backend's SECTIONS (companyDossier.ts). */
const SECTIONS: Array<[keyof Dossier['sections'], string]> = [
  ['profile', 'The company'],
  ['customers_and_work', 'Customers and typical work'],
  ['how_they_work', 'How they work today'],
  ['industry_problem', 'How their industry handles this problem'],
  ['ai_in_industry', 'AI in their industry'],
  ['competitors', 'Peers and competitors'],
  ['unknowns', 'What we could not confirm'],
];

const hostOf = (url: string): string => {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return 'source'; }
};

/** The public research dossier: every fact with its source, the interview or a page the search read. */
export default function ClientDossier({ d }: { d: Dossier }): React.ReactElement {
  const total = SECTIONS.reduce((n, [k]) => n + (d.sections[k]?.length || 0), 0);
  return (
    <div className="mb-3" data-testid="dossier">
      <div className="fw-semibold">Public research ({total} facts, {d.sources.length} sources)</div>
      <div className="text-muted mb-2">{d.industry}. {d.location}.</div>
      {SECTIONS.map(([key, label]) => {
        const facts = d.sections[key] || [];
        if (!facts.length) return null;
        return (
          <div key={key} className="mb-2">
            <div className="fw-semibold">{label}</div>
            <ul className="mb-1">
              {facts.map((f, n) => (
                <li key={n}>
                  {f.text}{' '}
                  {f.source === 'interview' ? (
                    <span className="text-muted">(interview)</span>
                  ) : !/^https?:\/\//i.test(f.source) ? (
                    <span className="text-muted">(source not shown)</span>
                  ) : (
                    <a href={f.source} target="_blank" rel="noopener noreferrer">({hostOf(f.source)})</a>
                  )}
                </li>
              ))}
            </ul>
          </div>
        );
      })}
      {d.dropped ? <div className="text-muted fst-italic">{d.dropped} statement(s) dropped because their source was not a page the search read.</div> : null}
    </div>
  );
}
