import React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useParticipantAuth } from '../../contexts/ParticipantAuthContext';
import EnterpriseLockup from '../../components/publicV2/EnterpriseLockup';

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

/**
 * EP5.1 (Ali, 2026-12-04: "this is enterprise branding for this website"). The client site is part of
 * enterprise.colaberry.ai, so it wears the Colaberry Enterprise brand in BOTH states (switch off and the
 * portal): the Enterprise lockup in the header, and berry blue (#2E6A86) as the accent instead of the
 * training red the default --brand-accent resolves to. The public site scopes these to .cbv2-shell, which
 * this frame is not inside, so they are restated here, scoped to the client site (the portal login page
 * does the same: portalLoginEnterpriseStyles.ts).
 */
export const CLIENT_ENTERPRISE_BRAND = {
  '--brand-accent': 'var(--blue-600, #2E6A86)', '--brand-primary': 'var(--blue-600, #2E6A86)', '--action-bg': 'var(--blue-600, #2E6A86)',
} as React.CSSProperties;
const LOCKUP_CSS = `
[data-testid="client-site"] .cbv2-lockup{display:inline-flex;align-items:center;gap:10px;color:var(--text-strong);white-space:nowrap}
[data-testid="client-site"] .cbv2-lockup__mark{width:28px;height:28px;flex:0 0 auto;display:block;color:#2E6A86}
[data-testid="client-site"] .cbv2-lockup__word{font-family:'Roboto',system-ui,sans-serif;font-size:19px;font-weight:700;letter-spacing:-0.01em;line-height:1}
[data-testid="client-site"] .cbv2-lockup__tag{font-family:'Roboto',system-ui,sans-serif;font-size:10px;font-weight:700;letter-spacing:0.16em;text-transform:uppercase;line-height:1;color:#2E6A86;border:1px solid currentColor;border-radius:4px;padding:3px 6px}
`;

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
    <div data-testid="client-site" data-brand="enterprise" style={{ ...CLIENT_ENTERPRISE_BRAND, minHeight: '100vh', background: 'var(--surface-page, var(--neutral-50, #F5F7FA))' }}>
      <style>{LOCKUP_CSS}</style>
      <header style={bar}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-4)', minWidth: 0 }}>
          <EnterpriseLockup />
          <span style={{ color: 'var(--text-muted)', fontSize: 'var(--fs-body-sm)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', borderLeft: 'var(--border-1) solid var(--border-subtle)', paddingLeft: 'var(--space-4)' }}>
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
