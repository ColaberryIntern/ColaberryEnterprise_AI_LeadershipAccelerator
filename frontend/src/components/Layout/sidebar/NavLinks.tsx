import React from 'react';
import { Link } from 'react-router-dom';
import type { NavLink as NavLinkT } from '../adminNav';
import { NeedsYouBadge } from './NeedsYou';

/** A nested nav sub-item (gov contract / agent): the title on one line, the OWNER on a muted second line,
 *  so both nested nodes make clear who owns the tasks. */
export function NavSubLink(
  { to, label, owner, icon, active, onNavigate, daysLeft }:
  { to: string; label: string; owner?: string; icon: string; active: boolean; onNavigate: () => void; daysLeft?: number | null },
) {
  // Urgency colour for the always-visible "days left" KPI: <=3 danger, <=7 warning, else calm. Mirrors deadlineTone.
  const dueColor = daysLeft == null ? undefined : daysLeft <= 3 ? '#ff6b6b' : daysLeft <= 7 ? '#ffc23d' : 'rgba(255,255,255,0.72)';
  return (
    <Link
      to={to}
      className={`admin-nav-link${active ? ' active' : ''}`}
      onClick={onNavigate}
      aria-current={active ? 'page' : undefined}
    >
      <i className={`${icon} admin-nav-ricon`} aria-hidden="true" />
      <span style={{ display: 'flex', flexDirection: 'column', minWidth: 0, lineHeight: 1.2, flex: 1 }}>
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{label}</span>
        {owner && (
          <span style={{ fontSize: '0.75em', opacity: 0.65, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {owner}
          </span>
        )}
      </span>
      {daysLeft != null && (
        <span
          data-testid="gov-nav-daysleft"
          title={`${daysLeft} day${daysLeft === 1 ? '' : 's'} until the proposal is due`}
          style={{ marginLeft: 'auto', alignSelf: 'flex-end', fontSize: '0.72em', fontWeight: 700, color: dueColor, whiteSpace: 'nowrap' }}
        >
          {daysLeft}d
        </span>
      )}
    </Link>
  );
}

export function NavItem(
  { link, active, onNavigate, railed, badge }:
  { link: NavLinkT; active: boolean; onNavigate: () => void; railed?: boolean; badge?: number },
) {
  // Railed, the glyph is the only thing on screen, so the label has to survive in the
  // accessibility tree or the link loses its accessible name entirely. `visually-hidden`
  // (clip-path, defined in admin-shell.css) keeps it readable to assistive technology while
  // taking no space; `title` gives a sighted user the same word on hover. `display:none` or
  // dropping the span would have made 8 icons with no names, which is worse than no rail.
  const inner = (
    <>
      <i className={`ri-${link.icon} admin-nav-ricon`} aria-hidden="true" />
      <span className={railed ? 'visually-hidden' : undefined}>{link.label}</span>
      {/* AN3.2: how many items in this hub wait on the viewer (Needs you). Railed, the rail's hand icon carries it. */}
      {!railed && badge ? <NeedsYouBadge count={badge} /> : null}
    </>
  );
  const title = railed ? link.label : undefined;
  // External destinations / bridge-landing pages open in a new tab so the
  // current admin session stays put (mirrors the portal sidebar's Management
  // Portal link).
  if (link.newTab) {
    return (
      /* The visually-hidden suffix is not decoration. A sighted user sees the link move them to
         a new tab; a screen-reader user is given no warning at all unless the accessible name
         says so, and arrives somewhere with no way back. WCAG 3.2.5. */
      <a href={link.path} className="admin-nav-link" target="_blank" rel="noopener noreferrer" onClick={onNavigate} title={title}>
        {inner}
        <span className="visually-hidden"> (opens in a new tab)</span>
      </a>
    );
  }
  return (
    <Link
      to={link.path}
      className={`admin-nav-link${active ? ' active' : ''}`}
      onClick={onNavigate}
      aria-current={active ? 'page' : undefined}
      title={title}
    >
      {inner}
    </Link>
  );
}
