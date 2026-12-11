import React from 'react';

/**
 * The brand's voice, read-only (BE1.4). The voice is seeded from the brand profile and changed only
 * through the API for now; this card shows what the drafting agent will be told.
 */

const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);
/** The seed stores positioning as { one_line, method_name, ... }; older shapes are a plain string. */
const positioningLine = (v: unknown): string | null =>
  text(v) ?? (v && typeof v === 'object' ? text((v as Record<string, unknown>).one_line) : null);

export default function ProgramVoice({ voice }: { voice: Record<string, unknown> | null | undefined }) {
  const v = voice ?? {};
  const summary = text(v.summary);
  const positioning = positioningLine(v.positioning);
  const doList = list(v.do);
  const dont = list(v.do_not);
  const empty = !summary && !positioning && doList.length === 0 && dont.length === 0;
  return (
    <section className="small mt-3" data-testid="program-voice" aria-labelledby="cp-voice-h">
      <h6 id="cp-voice-h" className="mb-2">Voice <span className="text-muted fw-normal">(read-only here)</span></h6>
      {empty ? <p className="text-muted mb-0">No voice set for this brand.</p> : (
        <>
          {summary && <p className="mb-2">{summary}</p>}
          {positioning && <p className="mb-2 text-muted">{positioning}</p>}
          <div className="row g-3">
            {doList.length > 0 && (
              <div className="col-md-6">
                <div className="fw-semibold mb-1">Do</div>
                <ul className="mb-0 ps-3">{doList.map((d) => <li key={d}>{d}</li>)}</ul>
              </div>
            )}
            {dont.length > 0 && (
              <div className="col-md-6">
                <div className="fw-semibold mb-1">Don&apos;t</div>
                <ul className="mb-0 ps-3">{dont.map((d) => <li key={d}>{d}</li>)}</ul>
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
}
