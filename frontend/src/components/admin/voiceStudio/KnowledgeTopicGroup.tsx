import React, { useEffect, useRef } from 'react';

/**
 * One collapsible group of knowledge answers or drafts (a topic, "Needs a look", "Retired"). The header is a
 * button with aria-expanded; with `tick`, a checkbox beside it ticks or unticks every item in the group that can
 * be ticked, and shows "some" (indeterminate) when only part of the group is ticked.
 */
export interface GroupTick { ticked: number; total: number; onAll: (on: boolean) => void }

export default function KnowledgeTopicGroup({ id, title, count, open, onToggle, tone, tick, note, children }: {
  id: string; title: string; count: number; open: boolean; onToggle: () => void; tone?: 'warning';
  tick?: GroupTick; note?: string; children: React.ReactNode;
}): React.ReactElement {
  const box = useRef<HTMLInputElement>(null);
  const all = !!tick && tick.total > 0 && tick.ticked === tick.total;
  useEffect(() => { if (box.current) box.current.indeterminate = !!tick && tick.ticked > 0 && !all; }, [tick, all]);
  const bodyId = `kb-group-body-${id}`;
  return (
    <section className={`border rounded mb-2 ${tone === 'warning' ? 'border-warning' : ''}`} data-testid={`kb-group-${id}`} aria-label={title}>
      <div className={`d-flex align-items-center gap-2 px-2 py-1 ${tone === 'warning' ? 'bg-warning-subtle' : 'bg-light'}`}>
        {tick && (
          <input ref={box} type="checkbox" className="form-check-input m-0" aria-label={`Tick every answer in ${title}`}
            checked={all} disabled={tick.total === 0} onChange={() => tick.onAll(!all)} />
        )}
        <button type="button" className="btn btn-sm btn-link text-start text-decoration-none text-body flex-grow-1 p-0"
          aria-expanded={open} aria-controls={bodyId} onClick={onToggle}>
          <i className={`ri-arrow-${open ? 'down' : 'right'}-s-line me-1`} aria-hidden="true" />
          <strong>{title}</strong>
          <span className="text-muted ms-1">· {count}{tick ? ` · ${tick.ticked} ticked` : ''}</span>
        </button>
      </div>
      {open && (
        <div id={bodyId} className="px-2 pt-1">
          {note && <p className="small text-muted mb-1">{note}</p>}
          <ul className="list-unstyled mb-1">{children}</ul>
        </div>
      )}
    </section>
  );
}
