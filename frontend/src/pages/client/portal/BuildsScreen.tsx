import React, { useEffect, useState } from 'react';
import { card, h2, muted } from '../../portal/company/companyUi';
import { getClientBuilds, type TeamBuild } from '../../../services/clientPortalApi';
import { fmtAgo } from './clientPortalFormat';

/**
 * EV1.3 (Ali Q2 B) "Your team's builds", for a Guide client: their own people build AI solutions with Colaberry
 * guiding them through the SYNAPSE program. Read only: who is building, what, the stage and how far along.
 * Colaberry staff keep the list current from the admin client page.
 */

const STAGE_LABEL: Record<TeamBuild['stage'], string> = { planning: 'Planning', building: 'Building', testing: 'Testing', live: 'Live' };

function BuildRow({ b }: { b: TeamBuild }): React.ReactElement {
  return (
    <li style={{ ...card, display: 'grid', gap: 'var(--space-2)' }} data-testid="team-build">
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 'var(--space-3)', flexWrap: 'wrap', alignItems: 'baseline' }}>
        <h2 style={{ ...h2, margin: 0 }}>{b.title}</h2>
        <span style={{ ...muted, fontWeight: 700, color: b.stage === 'live' ? 'var(--text-success, #2F7D32)' : 'var(--text-strong)' }}>{STAGE_LABEL[b.stage]}</span>
      </div>
      <p style={muted}>Built by {b.builderName}</p>
      <div role="progressbar" aria-label={`${b.title} progress`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={b.progress}
        style={{ height: 8, borderRadius: 4, background: 'var(--border-default)', overflow: 'hidden' }}>
        <div style={{ width: `${b.progress}%`, height: '100%', background: 'var(--brand-accent)' }} />
      </div>
      <p style={muted}>{b.progress}% complete{b.lastUpdate ? ` · ${b.lastUpdate}` : ''} · updated {fmtAgo(b.updatedAt)}</p>
    </li>
  );
}

export default function BuildsScreen(): React.ReactElement {
  const [builds, setBuilds] = useState<TeamBuild[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    getClientBuilds().then((r) => { if (live) setBuilds(r.builds); }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, []);

  if (failed) return <p role="alert" style={muted} data-testid="builds-error">We could not load your team's builds just now. Please refresh in a minute.</p>;
  if (!builds) return <p style={muted} aria-busy="true">Loading...</p>;

  return (
    <div data-testid="client-builds" style={{ display: 'grid', gap: 'var(--space-4)' }}>
      <p style={muted}>Your people build their own AI solutions, with Colaberry guiding each one from plan to live.</p>
      {builds.length === 0
        ? <p style={{ ...card, ...muted }} data-testid="builds-empty">No builds yet. Once your first builders start, each build and its progress shows here.</p>
        : <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 'var(--space-4)' }}>{builds.map((b) => <BuildRow key={b.id} b={b} />)}</ul>}
    </div>
  );
}
