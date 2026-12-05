import React, { useCallback, useState } from 'react';
import { NavLink, useParams } from 'react-router-dom';
import ClientLayout from '../ClientLayout';
import { builtScreens, screenFor, SCREENS, type ScreenKey } from './clientScreens';
import HomeScreen from './HomeScreen';
import ProjectScreen from './ProjectScreen';
import FilesScreen from './FilesScreen';
import MeetingsScreen from './MeetingsScreen';
import TeamScreen from './TeamScreen';
import DiscoveryScreen from './DiscoveryScreen';
import ProposalScreen from './ProposalScreen';
import IssuesScreen from './IssuesScreen';
import BillingScreen from './BillingScreen';
import TrainingScreen from './TrainingScreen';
import BuildsScreen from './BuildsScreen';
import type { Engagement, PortalRole } from '../../../services/clientPortalApi';

/**
 * EP1.2 the Enterprise Client Portal shell, shown on /ai-project only when the company's per-client
 * switch is on. Same ClientLayout header as today's page (outside the training, one button into it).
 * The navigation lists only the screens built so far, grouped as in the approved mockup.
 */

/**
 * Navigation placement as in the approved mockup: a 232 px left sidebar from 900 px wide, a wrapping strip
 * above the content below that (phones). Inline styles cannot hold a media query, hence this small sheet,
 * scoped by class names only the portal uses.
 */
const FRAME_CSS = `
.cp-frame{display:grid;gap:var(--space-5)}
.cp-nav{display:flex;flex-wrap:wrap;gap:var(--space-2) var(--space-4);align-items:baseline;padding-bottom:var(--space-3);border-bottom:var(--border-1) solid var(--border-subtle)}
@media (min-width:900px){
  .cp-frame{grid-template-columns:232px minmax(0,1fr);align-items:start}
  .cp-nav{flex-direction:column;flex-wrap:nowrap;align-items:stretch;gap:var(--space-1);padding:0 var(--space-4) 0 0;border-bottom:none;border-right:var(--border-1) solid var(--border-subtle);position:sticky;top:var(--space-5)}
  .cp-nav .cp-group{margin-top:var(--space-3)}
}`;
const groupLabel: React.CSSProperties = { fontSize: 'var(--fs-overline)', fontWeight: 700, letterSpacing: 'var(--ls-overline)', textTransform: 'uppercase', color: 'var(--text-muted)' };
const linkStyle = ({ isActive }: { isActive: boolean }): React.CSSProperties => ({
  display: 'inline-flex', alignItems: 'center', minHeight: 44, padding: '0 var(--space-3)', borderRadius: 'var(--radius-pill)', textDecoration: 'none', fontWeight: 700,
  fontSize: 'var(--fs-body-sm)', color: isActive ? 'var(--text-strong)' : 'var(--text-link)', background: isActive ? 'var(--surface-subtle, #EEF2F6)' : 'transparent',
});

/**
 * Colaberry Enterprise accent (#2E6A86), as in the approved mockup and styles/enterprise-brand.css: cherry
 * is for the logo only. That stylesheet scopes the accent to the public site's .cbv2-shell, which the
 * client site is not inside, so the portal restates the same token mapping here. Scoped to the portal
 * shell only: today's /ai-project page (switch off) keeps its look.
 */
const ENTERPRISE_ACCENT = {
  '--brand-accent': 'var(--blue-600, #2E6A86)', '--brand-primary': 'var(--blue-600, #2E6A86)', '--action-bg': 'var(--blue-600, #2E6A86)',
  '--surface-subtle': 'var(--blue-50, #EAF2F6)',
} as React.CSSProperties;

type ScreenProps = { onCompany?: (name: string | null) => void; role?: PortalRole; company?: string | null; engagement?: Engagement };
const SCREEN_BODY: Partial<Record<ScreenKey, React.ComponentType<ScreenProps>>> = { home: HomeScreen, project: ProjectScreen, files: FilesScreen, meetings: MeetingsScreen, team: TeamScreen, questions: DiscoveryScreen, proposal: ProposalScreen, issues: IssuesScreen, billing: BillingScreen, training: TrainingScreen, builds: BuildsScreen };

export default function ClientPortalShell({ role, company: initialCompany = null, engagement, screens }: { role?: PortalRole; company?: string | null; engagement?: Engagement; screens?: string[] }): React.ReactElement {
  const { screen: segment } = useParams<{ screen?: string }>();
  // EV1.2: only the screens this client signed up for (Build, Guide or Train); anything else falls back to Home.
  const screen = screenFor(segment, screens);
  // The company comes with portal-status, so every screen's header shows it; Home and Project may refresh it.
  const [company, setCompany] = useState<string | null>(initialCompany);
  const onCompany = useCallback((name: string | null) => setCompany(name), []);
  const Body = SCREEN_BODY[screen] || HomeScreen;
  const built = builtScreens(screens);
  const groups = Array.from(new Set(built.map((s) => s.group)));
  const title = SCREENS.find((s) => s.key === screen)?.label || 'Home';

  return (
    <div style={ENTERPRISE_ACCENT} data-testid="client-portal" data-brand="enterprise">
    <ClientLayout company={company}>
      <style>{FRAME_CSS}</style>
      <div className="cp-frame">
      <nav aria-label="Client portal" className="cp-nav" data-testid="client-portal-nav">
        {groups.map((g) => (
          <React.Fragment key={g}>
            <span className="cp-group" style={groupLabel}>{g}</span>
            {built.filter((s) => s.group === g).map((s) => (
              <NavLink key={s.key} to={s.key === 'home' ? '/ai-project' : `/ai-project/${s.key}`} end style={linkStyle}>{s.label}</NavLink>
            ))}
          </React.Fragment>
        ))}
      </nav>
      <div style={{ minWidth: 0 }}>
        <h1 style={{ fontFamily: 'var(--font-display)', fontSize: 'var(--fs-h2)', color: 'var(--text-strong)', margin: '0 0 var(--space-5)' }}>{title}</h1>
        <Body onCompany={onCompany} role={role} company={company} engagement={engagement} />
      </div>
      </div>
    </ClientLayout>
    </div>
  );
}
