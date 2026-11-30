import React, { useCallback, useState } from 'react';
import { NavLink, useParams } from 'react-router-dom';
import ClientLayout from '../ClientLayout';
import { builtScreens, screenFor, SCREENS, type ScreenKey } from './clientScreens';
import HomeScreen from './HomeScreen';

/**
 * EP1.2 the Enterprise Client Portal shell, shown on /ai-project only when the company's per-client
 * switch is on. Same ClientLayout header as today's page (outside the training, one button into it).
 * The navigation lists only the screens built so far, grouped as in the approved mockup.
 */

const nav: React.CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: 'var(--space-2) var(--space-4)', alignItems: 'baseline', marginBottom: 'var(--space-5)', paddingBottom: 'var(--space-3)', borderBottom: 'var(--border-1) solid var(--border-subtle)' };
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

const SCREEN_BODY: Partial<Record<ScreenKey, React.ComponentType<{ onCompany?: (name: string | null) => void }>>> = { home: HomeScreen };

export default function ClientPortalShell(): React.ReactElement {
  const { screen: segment } = useParams<{ screen?: string }>();
  const screen = screenFor(segment);
  const [company, setCompany] = useState<string | null>(null);
  const onCompany = useCallback((name: string | null) => setCompany(name), []);
  const Body = SCREEN_BODY[screen] || HomeScreen;
  const built = builtScreens();
  const groups = Array.from(new Set(built.map((s) => s.group)));
  const title = SCREENS.find((s) => s.key === screen)?.label || 'Home';

  return (
    <div style={ENTERPRISE_ACCENT} data-testid="client-portal" data-brand="enterprise">
    <ClientLayout company={company}>
      <nav aria-label="Client portal" style={nav} data-testid="client-portal-nav">
        {groups.map((g) => (
          <React.Fragment key={g}>
            <span style={groupLabel}>{g}</span>
            {built.filter((s) => s.group === g).map((s) => (
              <NavLink key={s.key} to={s.key === 'home' ? '/ai-project' : `/ai-project/${s.key}`} end style={linkStyle}>{s.label}</NavLink>
            ))}
          </React.Fragment>
        ))}
      </nav>
      <h1 style={{ fontFamily: 'var(--font-display)', fontSize: 'var(--fs-h2)', color: 'var(--text-strong)', margin: '0 0 var(--space-5)' }}>{title}</h1>
      <Body onCompany={onCompany} />
    </ClientLayout>
    </div>
  );
}
