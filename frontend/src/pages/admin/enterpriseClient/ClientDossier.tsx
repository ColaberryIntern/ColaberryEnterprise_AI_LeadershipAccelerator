import React from 'react';
import { SectionCard } from '../../../components/admin/shell';
import type { ClientDossier as Dossier, DossierFact } from './clientTypes';

/**
 * The public research dossier, one card per section. Every fact carries its source: the interview, or a
 * numbered tag linking to a page the search read. Only http(s) sources are ever linked.
 * The section order matches the backend's SECTIONS (companyDossier.ts); "unknowns" render in ClientResearch.
 */
export const DOSSIER_SECTIONS: Array<[keyof Dossier['sections'], string, string]> = [
  ['profile', 'Company profile', 'Who they are'],
  ['customers_and_work', 'Customers and work', 'Who they serve and what they do'],
  ['how_they_work', 'How they work today', 'The process we would change'],
  ['industry_problem', 'The industry problem', 'How their industry handles this'],
  ['ai_in_industry', 'AI in their industry', 'What others already use'],
  ['competitors', 'Peers and competitors', 'Who they are measured against'],
];

const hostOf = (url: string): string => {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return 'source'; }
};
export const isWeb = (s: string): boolean => /^https?:\/\//i.test(s);

/** One fact's source tag. `index` maps a URL to its number in the source list. */
export function SourceTag({ source, index }: { source: string; index: Map<string, number> }): React.ReactElement {
  if (source === 'interview') return <span className="ecp-src ecp-src--int" title="Said in the AI interview">Interview</span>;
  if (!isWeb(source)) return <span className="ecp-src ecp-src--none">Source not shown</span>;
  const n = index.get(source);
  return (
    <a className="ecp-src" href={source} target="_blank" rel="noopener noreferrer" title={source}>
      {n ? <b>{n}</b> : null}{hostOf(source)}
    </a>
  );
}

export function FactList({ facts, index, testId }: { facts: DossierFact[]; index: Map<string, number>; testId?: string }): React.ReactElement {
  return (
    <ul className="ecp-facts" data-testid={testId}>
      {facts.map((f, n) => (
        <li key={n}><span className="ecp-facts__t">{f.text}</span><SourceTag source={f.source} index={index} /></li>
      ))}
    </ul>
  );
}

export const sourceIndex = (d: Dossier): Map<string, number> => {
  const m = new Map<string, number>();
  d.sources.forEach((u) => { if (!m.has(u)) m.set(u, m.size + 1); });
  return m;
};

export default function ClientDossier({ d }: { d: Dossier }): React.ReactElement {
  const index = sourceIndex(d);
  return (
    <div data-testid="dossier">
      {DOSSIER_SECTIONS.map(([key, label, sub]) => {
        const facts = d.sections[key] || [];
        if (!facts.length) return null;
        return (
          <div key={key} id={`ecp-r-${key}`}>
            <SectionCard title={label} subtitle={sub} actions={<span className="ecp-count">{facts.length}</span>}>
              <FactList facts={facts} index={index} />
            </SectionCard>
          </div>
        );
      })}
    </div>
  );
}
