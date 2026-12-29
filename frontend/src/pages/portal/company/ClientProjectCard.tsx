import React, { useEffect, useState } from 'react';
import { card, h2, muted, pillBtn } from './companyUi';
import { getOrgClientDemo, OrgClientDemo } from '../../../services/orgApi';
import CommandCenterLink from './CommandCenterLink';

/**
 * ClientProjectCard (W40) - an Enterprise Client's own Command Center and demo, on their company
 * page. Renders nothing for a company that never booked a demo pilot (state 'none') or when the read
 * fails, so the page is unchanged for every other business account.
 *
 * The links are signed and short-lived; they are fetched fresh on every visit and never stored.
 */
export const CLIENT_PROJECT_TITLE = 'Your AI project';

const ClientProjectCard: React.FC = () => {
  const [demo, setDemo] = useState<OrgClientDemo | null>(null);

  useEffect(() => {
    let live = true;
    getOrgClientDemo()
      .then((d) => { if (live) setDemo(d); })
      .catch(() => { if (live) setDemo(null); });
    return () => { live = false; };
  }, []);

  if (!demo || demo.state === 'none') return null;
  // 2026-12-11: a client sees only their demo. CommandCenterLink shows only when the server sends a link.
  const ready = demo.state === 'ready' && demo.demoUrl;

  return (
    <section data-testid="client-project-card" style={{ ...card, borderTop: '4px solid var(--brand-accent)' }} aria-labelledby="client-project-title">
      <h2 id="client-project-title" style={h2}>{CLIENT_PROJECT_TITLE}</h2>
      <p style={{ ...muted, marginBottom: ready ? 'var(--space-4)' : 0 }}>{demo.message}</p>
      {ready && demo.demoUrl ? (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-3)' }}>
          <a href={demo.demoUrl} target="_blank" rel="noopener noreferrer" style={{ ...pillBtn, textDecoration: 'none', display: 'inline-flex', alignItems: 'center', minHeight: 44 }}>
            Open my demo
          </a>
          {/* 2026-12-14: the same two doors the AI project page offers, so a manager who lands
              here first is not shown less than a manager who lands there first. */}
          {demo.videoUrl ? (
            <a href={demo.videoUrl} target="_blank" rel="noopener noreferrer" data-testid="client-project-watch" style={{ ...pillBtn, textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 8, minHeight: 44 }}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
                <rect x="2.5" y="4.5" width="19" height="15" rx="3" stroke="currentColor" strokeWidth="2" />
                <path d="M10 9.2v5.6l4.8-2.8L10 9.2Z" fill="currentColor" />
              </svg>
              <span>Watch the walkthrough</span>
            </a>
          ) : null}
        </div>
      ) : null}
      <CommandCenterLink demo={demo} />
    </section>
  );
};

export default ClientProjectCard;
