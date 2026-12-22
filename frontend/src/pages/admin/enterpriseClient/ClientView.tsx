import React, { useCallback, useEffect, useState } from 'react';
import api from '../../../utils/api';
import { PageHeader, StatusBadge } from '../../../components/admin/shell';
import EnterpriseClientMeetingCard from '../EnterpriseClientMeetingCard';
import EnterpriseClientDemoCard from '../EnterpriseClientDemoCard';
import ClientFacts from './ClientFacts';
import EngagementCard from './EngagementCard';
import ClientResearch from './ClientResearch';
import ClientActions from './ClientActions';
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
import StaffBuildsPanel from './StaffBuildsPanel';
import { STAGE_TONE, errorOf, type ClientDetail } from './clientTypes';

/** The client header: company, person, stage, and links to their Basecamp list and project. Moved verbatim. */
function ClientHeader({ c }: { c: ClientDetail }): React.ReactElement {
  return (
    <PageHeader
      title={c.company}
      subtitle={`${c.fullName}${c.role ? `, ${c.role}` : ''} · ${c.email}`}
      icon="briefcase-line"
      breadcrumb={[{ label: 'Enterprise Clients', to: '/admin/enterprise-clients' }, { label: c.company }]}
      actions={
        <>
          <StatusBadge label={c.stage} tone={STAGE_TONE[c.stage]} />{' '}
          {c.basecampUrl ? (
            <a className="btn btn-outline-primary btn-sm ms-2" href={c.basecampUrl} target="_blank" rel="noreferrer">
              Basecamp list
            </a>
          ) : null}
          {c.projectUrl ? (
            <a className="btn btn-outline-success btn-sm ms-2" href={c.projectUrl} target="_blank" rel="noreferrer">
              Client project
            </a>
          ) : null}
        </>
      }
    />
  );
}

/** One Enterprise Client: header, what we know (left), research and the person-only steps (right). */
export default function ClientView({ id }: { id: string }): React.ReactElement {
  const [c, setC] = useState<ClientDetail | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const r = await api.get(`/api/admin/enterprise-clients/${id}`);
      setC(r.data.client);
    } catch (e) {
      setError(errorOf(e));
    }
  }, [id]);
  useEffect(() => {
    load();
  }, [load]);

  if (error && !c) return <div className="alert alert-danger">{error}</div>;
  if (!c) return <div className="text-muted small">Loading...</div>;

  return (
    <div data-testid="client-view">
      <ClientHeader c={c} />
      {error ? (
        <div className="alert alert-danger py-2" role="alert">
          {error}
        </div>
      ) : null}

      <div className="row g-3">
        <div className="col-lg-5">
          <EnterpriseClientMeetingCard plan={c.plan} interviewed={Boolean(c.interviewedAt)} />
          <EnterpriseClientDemoCard demo={c.demo} businessAccount={c.businessAccount} clientId={c.id} />
          <EngagementCard clientId={c.id} engagement={c.engagement} override={c.engagementOverride} service={c.service} reload={load} />
          <ClientFacts c={c} />
        </div>

        <div className="col-lg-7">
          <ClientResearch c={c} reload={load} />
          <ClientActions c={c} reload={load} />
          {/* EP1.3: the client portal's switch, stage and milestone plan (staff side). */}
          <PortalSwitchCard clientId={c.id} />
          <MilestonesPanel clientId={c.id} />
          <StaffRequestsPanel clientId={c.id} />
          <StaffFilesPanel clientId={c.id} />
          <StaffMeetingsPanel clientId={c.id} />
          <StaffDiscoveryPanel clientId={c.id} />
          <StaffProposalsPanel clientId={c.id} />
          <StaffDecisionsPanel clientId={c.id} />
          <StaffIssuesPanel clientId={c.id} />
          <StaffBillingPanel clientId={c.id} />
          {c.engagement === 'guide' && <StaffBuildsPanel clientId={c.id} />}
          <StaffTrainingPanel clientId={c.id} />
          <StaffTeamPanel clientId={c.id} />
        </div>
      </div>
    </div>
  );
}
