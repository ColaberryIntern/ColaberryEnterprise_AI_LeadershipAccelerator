import React from 'react';
import type { ClientDetail } from './clientTypes';

/** The at-a-glance strip: industry, location, size and systems, only what the research actually holds. */
export default function ClientGlance({ c }: { c: ClientDetail }): React.ReactElement | null {
  const r = c.research;
  if (!r) return null;
  const cells: Array<[string, string | undefined]> = [
    ['Industry', r.dossier?.industry || r.industry],
    ['Location', r.dossier?.location],
    ['Size', r.size_signals],
    ['Systems they use', r.systems?.length ? r.systems.join(', ') : undefined],
  ];
  const shown = cells.filter(([, v]) => v);
  if (!shown.length) return null;
  return (
    <div className="ecp-glance" data-testid="glance">
      {shown.map(([l, v]) => (
        <div key={l}><div className="ecp-glance__l">{l}</div><div className="ecp-glance__v">{v}</div></div>
      ))}
    </div>
  );
}
