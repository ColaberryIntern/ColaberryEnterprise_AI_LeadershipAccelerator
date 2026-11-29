import React, { useEffect, useState } from 'react';
import { card, h2, muted, pillBtn } from './companyUi';
import { getOrgClientDemo, OrgClientDemo } from '../../../services/orgApi';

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
  const ready = demo.state === 'ready' && (demo.commandCenterUrl || demo.demoUrl);

  return (
    <section data-testid="client-project-card" style={{ ...card, borderTop: '4px solid var(--brand-accent)' }} aria-labelledby="client-project-title">
      <h2 id="client-project-title" style={h2}>{CLIENT_PROJECT_TITLE}</h2>
      <p style={{ ...muted, marginBottom: ready ? 'var(--space-4)' : 0 }}>{demo.message}</p>
      {ready ? (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-3)' }}>
          {demo.commandCenterUrl ? (
            <a href={demo.commandCenterUrl} target="_blank" rel="noopener noreferrer" style={{ ...pillBtn, textDecoration: 'none', display: 'inline-flex', alignItems: 'center', minHeight: 44 }}>
              Open Command Center
            </a>
          ) : null}
          {demo.demoUrl ? (
            <a href={demo.demoUrl} target="_blank" rel="noopener noreferrer" style={{ ...pillBtn, textDecoration: 'none', display: 'inline-flex', alignItems: 'center', minHeight: 44 }}>
              Open demo
            </a>
          ) : null}
        </div>
      ) : null}
    </section>
  );
};

export default ClientProjectCard;
