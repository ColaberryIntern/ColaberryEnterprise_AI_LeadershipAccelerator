import React from 'react';
import { Link } from 'react-router-dom';
import { SectionCard } from '../../../../components/admin/shell';
import { SCREENS, screenById, screenHref, type RevenueScreenId, type SectionKey } from '../screens';

/**
 * RV2.4: where the nine old Revenue tabs went, generated from screens.ts (each screen's `absorbs`), grouped by the
 * section that now holds them. Nothing is deleted: every old address still opens, inside its new section.
 */
const BLURB: Partial<Record<RevenueScreenId, string>> = {
  traffic: 'Where visitors land, engage and drop off.',
  leads: 'Review queue and every lead, as two tabs.',
  pipeline: 'Board, scores, forecast and at-risk deals together.',
  enterprise: 'Each Book a demo pilot, form to signed.',
  cash: 'Subscriptions, payments and refunds together.',
  revenueRoom: 'Every stream, the proof behind it, and the cost.',
};

export function oldTabGroups(): Array<{ section: RevenueScreenId; title: string; old: string[] }> {
  const groups = new Map<RevenueScreenId, string[]>();
  for (const s of SCREENS) {
    if (!s.absorbs) continue;
    groups.set(s.parent, [...(groups.get(s.parent) ?? []), s.absorbs]);
  }
  return Array.from(groups, ([section, old]) => ({ section, title: screenById(section).title, old }));
}

export default function OldTabMap({ held }: { held: readonly SectionKey[] }): React.ReactElement {
  const groups = oldTabGroups();
  const total = groups.reduce((n, g) => n + g.old.length, 0);
  return (
    <SectionCard title={`Where the ${total} Revenue tabs went`} subtitle="Nothing is deleted. Every old page and bookmark opens inside one of these sections.">
      <ul className="rev-foldmap" data-testid="rev-moved-list">
        {groups.map((g) => (
          <li key={g.section} className="rev-fold" data-testid={`rev-fold-${g.section}`}>
            <Link to={screenHref(g.section, held)}><b>{g.title}</b></Link>
            <span className="rev-muted"> {g.old.length} {g.old.length === 1 ? 'tab' : 'tabs'}</span>
            {BLURB[g.section] && <p className="rev-muted mb-1">{BLURB[g.section]}</p>}
            <div className="rev-fold-old">{g.old.map((p) => <code key={p}>{p}</code>)}</div>
          </li>
        ))}
      </ul>
    </SectionCard>
  );
}
