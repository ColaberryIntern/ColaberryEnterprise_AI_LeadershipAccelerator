import React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useParticipantAuth } from '../../contexts/ParticipantAuthContext';

/**
 * ClientLayout (W48) - the Enterprise Client site's own frame, OUTSIDE the training portal.
 *
 * Ali, 2026-11-29: "When an Enterprise customer creates a new account they should be in a platform
 * that is NOT part of the training. They should have something else that will take them inside the
 * training, but by default they do not come into the portal or training."
 *
 * So: no portal menu, no points bar, no cohort or people panel, no campus, no live-class badge. A plain
 * header with the company's name, one button into the training (the only way into the portal), and
 * sign out. The same login works in both places; the training is a choice, never the default.
 */
export const TRAINING_HOME = '/portal/today';

const bar: React.CSSProperties = {
  display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--space-4)', flexWrap: 'wrap',
  padding: 'var(--space-4) var(--space-5)', background: 'var(--surface-card)', borderBottom: 'var(--border-1) solid var(--border-subtle)',
};
const navBtn: React.CSSProperties = {
  display: 'inline-flex', alignItems: 'center', minHeight: 44, padding: '0 var(--space-4)', borderRadius: 'var(--radius-pill)',
  border: 'var(--border-1) solid var(--border-default)', color: 'var(--text-link)', fontWeight: 700, fontSize: 'var(--fs-body-sm)',
  textDecoration: 'none', background: 'transparent', cursor: 'pointer',
};

const ClientLayout: React.FC<{ company?: string | null; children: React.ReactNode }> = ({ company, children }) => {
  const { logout } = useParticipantAuth();
  const navigate = useNavigate();
  return (
    <div data-testid="client-site" style={{ minHeight: '100vh', background: 'var(--surface-page, var(--neutral-50, #F5F7FA))' }}>
      <header style={bar}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 'var(--space-3)', minWidth: 0 }}>
          <span style={{ fontFamily: 'var(--font-display)', fontWeight: 900, fontSize: 'var(--fs-h5, 18px)', color: 'var(--text-strong)' }}>Colaberry</span>
          <span style={{ color: 'var(--text-muted)', fontSize: 'var(--fs-body-sm)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {company ? `${company} · AI project` : 'AI project'}
          </span>
        </div>
        <nav aria-label="Account" style={{ display: 'flex', gap: 'var(--space-3)', flexWrap: 'wrap' }}>
          <Link to={TRAINING_HOME} style={navBtn} data-testid="go-training">Go to your AI training</Link>
          <button type="button" style={navBtn} onClick={() => { logout(); navigate('/portal/login', { replace: true }); }}>Sign out</button>
        </nav>
      </header>
      <main style={{ maxWidth: 1120, margin: '0 auto', padding: 'var(--space-6) var(--space-5) var(--space-8)' }}>{children}</main>
    </div>
  );
};

export default ClientLayout;
