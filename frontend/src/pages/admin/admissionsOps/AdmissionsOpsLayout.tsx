import React, { useEffect, useState } from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';
import { PageHeader } from '../../../components/admin/shell';
import { getApprovalCount } from '../../../services/admissionsOpsApi';
import { TOOL_SECTIONS, WORK_SECTIONS, screenHref, type OpsScreen } from './screens';
import { currentScreen } from './currentScreen';
import { AgentSurfaceProvider } from './agent/agentSurface';
import { GuideProvider } from './agent/guideContext';
import AgentDock from './agent/AgentDock';
import OpsSearchBox from './OpsSearchBox';
import OpsTour from './tour/OpsTour';
import ReportAProblem from '../marketing/bugReport/ReportAProblem';
import './admissionsOps.css';

/** Its own endpoint, gated by the admissions_ops section (Marketing's is gated by campaigns, which Taiwo does not hold). */
export const OPS_BUG_REPORT_ENDPOINT = '/api/admin/admissions-ops/bug-report';

/**
 * The Admissions & Ops Command Center shell (AO1.4): one sidebar entry opens this layout, and the section bar
 * reaches every section, as the Marketing consolidation did. Each screen is a child route, so a refresh keeps
 * the screen. Work sections sit left and tools right (kit SPEC 2.2). A screen opened from inside another
 * (Student 360, the TFC audit, the Weekly Report) highlights the section it belongs to.
 * AO2.3: the agent dock sits under the bar on every screen except Ask AURA, and Approvals shows its open count.
 * AO4.1: the header search box is on every screen.
 * AO11.2: so is Take the tour. The tour lives here, above the screens, so it stays open as they change.
 */
function SectionLink({ s, active, badge }: { s: OpsScreen; active: boolean; badge?: number | null }): React.ReactElement {
  return (
    <li className="nav-item">
      <Link
        to={screenHref(s.id)}
        className={`nav-link ops-section-link${active ? ' active' : ''}`}
        aria-current={active ? 'page' : undefined}
        data-testid={`ops-section-${s.id}`}
      >
        {s.title}
        {badge ? <span className="ops-badge" data-testid={`ops-badge-${s.id}`} aria-label={`${badge} waiting`}>{badge}</span> : null}
      </Link>
    </li>
  );
}

export default function AdmissionsOpsLayout(): React.ReactElement {
  const { pathname } = useLocation();
  const here = currentScreen(pathname);
  const activeId = here?.parent ?? null;
  const [openApprovals, setOpenApprovals] = useState<number | null>(null);
  // Refreshed on every move between screens; a failed count shows no badge rather than a wrong number.
  useEffect(() => {
    let live = true;
    getApprovalCount().then((n) => { if (live) setOpenApprovals(n); }).catch(() => { if (live) setOpenApprovals(null); });
    return () => { live = false; };
  }, [pathname]);

  return (
    <AgentSurfaceProvider>
    <GuideProvider>
      <div className="admissions-ops">
        <PageHeader
          title="Admissions & Academic Ops"
          subtitle="One student. One profile. One workspace. All times are Central."
          icon="graduation-cap-line"
          actions={<OpsTour><OpsSearchBox /></OpsTour>}
        />
        <nav aria-label="Admissions and Ops sections" className="ops-section-bar mb-3">
          <ul className="nav ops-section-group">
            {WORK_SECTIONS.map((s) => <SectionLink key={s.id} s={s} active={activeId === s.id} />)}
          </ul>
          <ul className="nav ops-section-group ops-section-tools">
            {TOOL_SECTIONS.map((s) => (
              <SectionLink key={s.id} s={s} active={activeId === s.id} badge={s.id === 'approvals' ? openApprovals : null} />
            ))}
          </ul>
        </nav>
        {here && <AgentDock screenId={here.id} />}
        <Outlet />
        {/* Report a problem, bottom right on every screen, like Marketing and the Communications Hub (Ali 2026-11-29). */}
        <ReportAProblem brandLabel="Admissions & Ops" endpoint={OPS_BUG_REPORT_ENDPOINT} extra={{ area: 'admissions-ops' }} />
      </div>
    </GuideProvider>
    </AgentSurfaceProvider>
  );
}
