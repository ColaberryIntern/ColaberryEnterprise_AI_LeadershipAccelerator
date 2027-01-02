import React from 'react';
import { parseStops } from './stopList';

/** The paste box for planned stops (FJ4), with the list as we read it, so a wrong split is seen before it is saved. */
interface Props { id: string; label: string; value: string; onChange: (v: string) => void; problem: string | null }

export default function StopsField({ id, label, value, onChange, problem }: Props): React.ReactElement {
  const stops = parseStops(value);
  return (
    <div className="fja-stops">
      <label className="form-label small mb-1" htmlFor={id}>{label}</label>
      <textarea id={id} className="form-control form-control-sm" rows={5} value={value} onChange={(e) => onChange(e.target.value)} aria-describedby={`${id}-help`}
        placeholder={'Sample Coffee, 100 Sample St, Plano, TX 75075\nSample Library, 200 Example Ave, Plano, TX 75074'} />
      <p id={`${id}-help`} className="small text-muted mb-1">One stop per line, in driving order: name, then address. You can paste two columns from a spreadsheet. Keep stops at least 150 m apart, or the second flyer will be refused.</p>
      {problem && <p className="text-danger small mb-1" role="alert">{problem}</p>}
      {stops.length > 0 && (
        <ol className="fja-stop-preview" aria-label="Stops as we read them">
          {stops.map((s, i) => <li key={`${i}-${s.address}`}><strong>{s.name}</strong>{s.address !== s.name && <span>{s.address}</span>}</li>)}
        </ol>
      )}
    </div>
  );
}
