import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import api from '../../../utils/api';
import EnterpriseClientDemoCard from '../EnterpriseClientDemoCard';
import ClientPageHeader from './ClientPageHeader';
import ClientOverview from './ClientOverview';
import ClientResearch from './ClientResearch';
import ClientOptions from './ClientOptions';
import ClientFacts from './ClientFacts';
import ClientPortalTab from './ClientPortalTab';
import EngagementCard from './EngagementCard';
import ClientPlanCard from './ClientPlanCard';
import StaffBuildsPanel from './StaffBuildsPanel';
import { isClientTab, type ClientTab } from './clientStages';
import { errorOf, type ClientDetail } from './clientTypes';
import './clientPage.css';

/**
 * One Enterprise Client. 2026-12-22 redesign (Ali approved the mockup: "it looks like a bunch of things
 * thrown together"): a header with the stage line, then six tabs, one per job. The tab is kept in the URL
 * (?tab=research) so a reload or a shared link opens the same view.
 */
function DemoTab({ c, reload }: { c: ClientDetail; reload: () => Promise<void> }): React.ReactElement {
  return (
    <div className="row g-3" data-testid="tab-demo">
      <div className="col-lg-7">
        <EnterpriseClientDemoCard demo={c.demo} businessAccount={c.businessAccount} clientId={c.id} />
        {c.engagement === 'guide' ? <StaffBuildsPanel clientId={c.id} /> : null}
      </div>
      <div className="col-lg-5">
        <EngagementCard clientId={c.id} engagement={c.engagement} override={c.engagementOverride} service={c.service} reload={reload} />
      </div>
      {c.engagement === 'build' ? <div className="col-12"><ClientPlanCard clientId={c.id} /></div> : null}
    </div>
  );
}

export default function ClientView({ id }: { id: string }): React.ReactElement {
  const [c, setC] = useState<ClientDetail | null>(null);
  const [error, setError] = useState('');
  const [params, setParams] = useSearchParams();
  const asked = params.get('tab');
  const tab: ClientTab = isClientTab(asked) ? asked : 'overview';
  const onTab = useCallback((t: ClientTab) => {
    setParams(t === 'overview' ? {} : { tab: t }, { replace: true });
    window.scrollTo?.({ top: 0 });
  }, [setParams]);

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
      <ClientPageHeader c={c} tab={tab} onTab={onTab} />
      {error ? <div className="alert alert-danger py-2" role="alert">{error}</div> : null}
      <div role="tabpanel">
        {tab === 'overview' ? <ClientOverview c={c} onTab={onTab} /> : null}
        {tab === 'research' ? <ClientResearch c={c} reload={load} /> : null}
        {tab === 'options' ? <ClientOptions c={c} reload={load} /> : null}
        {tab === 'interview' ? <ClientFacts c={c} /> : null}
        {tab === 'demo' ? <DemoTab c={c} reload={load} /> : null}
        {tab === 'portal' ? <ClientPortalTab clientId={c.id} /> : null}
      </div>
    </div>
  );
}
