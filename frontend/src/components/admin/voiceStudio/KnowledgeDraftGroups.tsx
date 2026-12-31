import React, { useState } from 'react';
import { StatusBadge } from '../shell';
import KnowledgeTopicGroup from './KnowledgeTopicGroup';
import { groupByTopic } from './knowledgeTopics';
import type { ImportDraft } from '../../../services/voiceStudioApi';

/**
 * The drafts of one website import, grouped for review. Drafts with a flag (a number not on its page, a dropped
 * "up to") come first under "Needs a look", open and unticked, each with its reason. The rest are grouped by
 * topic, collapsed, ticked by default (KnowledgeImportPanel decides the ticks), with a tick-all per group.
 * "Already there" drafts cannot be ticked. Each draft is one compact row: title, answer, the page it came from.
 */
const STATE_LABEL: Record<Exclude<ImportDraft['state'], 'new'>, { label: string; tone: 'warning' | 'neutral' }> = {
  changed: { label: 'changes an answer', tone: 'warning' }, same: { label: 'already there', tone: 'neutral' },
};
export const LOOK = 'needs-a-look';
export const needsLook = (d: ImportDraft): boolean => (d.flags?.length ?? 0) > 0;
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const pathOf = (u: string) => { try { return new URL(u).pathname; } catch { return u; } };

export function draftGroups(drafts: readonly ImportDraft[]): Array<{ id: string; title: string; items: ImportDraft[] }> {
  const look = drafts.filter(needsLook);
  return [
    ...(look.length ? [{ id: LOOK, title: 'Needs a look', items: look }] : []),
    ...groupByTopic(drafts.filter((d) => !needsLook(d))).map((g) => ({ id: slug(g.topic), title: g.topic, items: g.items })),
  ];
}

export default function KnowledgeDraftGroups({ drafts, picked, onToggle, onSetMany }: {
  drafts: readonly ImportDraft[]; picked: ReadonlySet<string>; onToggle: (id: string) => void; onSetMany: (ids: string[], on: boolean) => void;
}): React.ReactElement {
  const groups = draftGroups(drafts);
  const [open, setOpen] = useState<Set<string>>(new Set([LOOK]));
  const allOpen = groups.every((g) => open.has(g.id));
  const flip = (id: string) => setOpen((cur) => { const n = new Set(cur); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  return (
    <div data-testid="kb-import-drafts">
      <div className="d-flex justify-content-end mb-1">
        <button type="button" className="btn btn-sm btn-link p-0" onClick={() => setOpen(allOpen ? new Set() : new Set(groups.map((g) => g.id)))}>
          {allOpen ? 'Collapse all' : 'Expand all'}
        </button>
      </div>
      {groups.map((g) => {
        const tickable = g.items.filter((d) => d.state !== 'same').map((d) => d.id);
        return (
          <KnowledgeTopicGroup key={g.id} id={g.id} title={g.title} count={g.items.length} open={open.has(g.id)} onToggle={() => flip(g.id)}
            tone={g.id === LOOK ? 'warning' : undefined}
            note={g.id === LOOK ? 'Left unticked: read each one, and tick it only if the page backs it up.' : undefined}
            tick={{ ticked: tickable.filter((id) => picked.has(id)).length, total: tickable.length, onAll: (on) => onSetMany(tickable, on) }}>
            {g.items.map((d) => (
              <li key={d.id} className="border-bottom py-1">
                <div className="form-check mb-0">
                  <input className="form-check-input" type="checkbox" id={`kb-d-${d.id}`} checked={picked.has(d.id)} disabled={d.state === 'same'} onChange={() => onToggle(d.id)} />
                  <label className="form-check-label small" htmlFor={`kb-d-${d.id}`}><strong>{d.title}</strong> <span>{d.content}</span></label>
                </div>
                <div className="ms-4 small d-flex flex-wrap align-items-center gap-2">
                  <a href={d.url} target="_blank" rel="noopener noreferrer">From {pathOf(d.url)}</a>
                  {d.state !== 'new' && <StatusBadge label={STATE_LABEL[d.state].label} tone={STATE_LABEL[d.state].tone} />}
                </div>
                {needsLook(d) && (
                  <ul className="ms-4 small mb-0 ps-3 text-warning-emphasis" aria-label={`Why ${d.title} needs a look`}>
                    {d.flags!.map((f) => <li key={f}>{f}</li>)}
                  </ul>
                )}
              </li>
            ))}
          </KnowledgeTopicGroup>
        );
      })}
    </div>
  );
}
