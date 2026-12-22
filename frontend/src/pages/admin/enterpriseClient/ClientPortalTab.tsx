import React, { useState } from 'react';
import PortalSwitchCard from './PortalSwitchCard';
import MilestonesPanel from './MilestonesPanel';
import StaffRequestsPanel from './StaffRequestsPanel';
import StaffFilesPanel from './StaffFilesPanel';
import StaffMeetingsPanel from './StaffMeetingsPanel';
import StaffTeamPanel from './StaffTeamPanel';
import StaffDiscoveryPanel from './StaffDiscoveryPanel';
import StaffProposalsPanel from './StaffProposalsPanel';
import StaffDecisionsPanel from './StaffDecisionsPanel';
import StaffIssuesPanel from './StaffIssuesPanel';
import StaffBillingPanel from './StaffBillingPanel';
import StaffTrainingPanel from './StaffTrainingPanel';

/**
 * The Client portal tab (2026-12-22 redesign): the portal switch on top, then one staff panel at a time
 * picked from a side menu, instead of eleven panels stacked under the research. Each panel loads its own
 * data when shown, so the page no longer fetches all eleven on every visit.
 */
const PANELS: Array<{ key: string; label: string; render: (id: string) => React.ReactElement }> = [
  { key: 'milestones', label: 'Milestones', render: (id) => <MilestonesPanel clientId={id} /> },
  { key: 'requests', label: 'Requests', render: (id) => <StaffRequestsPanel clientId={id} /> },
  { key: 'files', label: 'Files', render: (id) => <StaffFilesPanel clientId={id} /> },
  { key: 'meetings', label: 'Meetings', render: (id) => <StaffMeetingsPanel clientId={id} /> },
  { key: 'discovery', label: 'Discovery', render: (id) => <StaffDiscoveryPanel clientId={id} /> },
  { key: 'proposals', label: 'Proposals', render: (id) => <StaffProposalsPanel clientId={id} /> },
  { key: 'decisions', label: 'Decisions', render: (id) => <StaffDecisionsPanel clientId={id} /> },
  { key: 'issues', label: 'Issues', render: (id) => <StaffIssuesPanel clientId={id} /> },
  { key: 'billing', label: 'Billing', render: (id) => <StaffBillingPanel clientId={id} /> },
  { key: 'training', label: 'Training', render: (id) => <StaffTrainingPanel clientId={id} /> },
  { key: 'team', label: 'Team and access', render: (id) => <StaffTeamPanel clientId={id} /> },
];

export default function ClientPortalTab({ clientId }: { clientId: string }): React.ReactElement {
  const [panel, setPanel] = useState(PANELS[0].key);
  const current = PANELS.find((p) => p.key === panel) || PANELS[0];
  return (
    <div data-testid="tab-portal">
      <PortalSwitchCard clientId={clientId} />
      <div className="ecp-portal">
        <nav className="ecp-rnav" aria-label="Client portal panels">
          {PANELS.map((p) => (
            <button key={p.key} type="button" aria-pressed={p.key === current.key} onClick={() => setPanel(p.key)}
              style={p.key === current.key ? { background: 'var(--cherry-bg)', color: 'var(--cherry-deep)', fontWeight: 600 } : undefined}>
              {p.label}
            </button>
          ))}
        </nav>
        <div key={current.key}>{current.render(clientId)}</div>
      </div>
    </div>
  );
}
