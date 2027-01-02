import React, { useEffect, useState, useCallback, useMemo } from 'react';
import { Link } from 'react-router-dom';
import api from '../../utils/api';
import CreateCampaignModal from '../../components/admin/campaigns/CreateCampaignModal';
import { useAssignableBrands } from '../../hooks/useAssignableBrands';
import { UNBRANDED_FILTER, type CampaignBrand } from '../../services/campaignBrandApi';
import OutreachJourneyFlow from '../../components/admin/campaigns/journey/OutreachJourneyFlow';
import { PageHeader, StatCard, StatusBadge, SectionCard } from '../../components/admin/shell';
import { TrustSignal, TrustLevel } from '../../components/admin/shell/trust';
import { brandTagColors } from '../../theme/brandTagColors';

interface Campaign {
  id: string;
  name: string;
  description: string;
  type: string;
  status: string;
  sequence?: { id: string; name: string };
  creator?: { id: string; email: string };
  lead_count: number;
  active_lead_count: number;
  budget_total: number | null;
  budget_spent: number;
  started_at: string | null;
  created_at: string;
  campaign_mode?: string;
  ramp_state?: any;
  evolution_config?: any;
  brand_id?: string | null;
  /** Attached by the list API; null when the campaign has no brand. */
  brand?: CampaignBrand | null;
}

const TYPE_LABELS: Record<string, string> = {
  warm_nurture: 'Warm Nurture',
  cold_outbound: 'Cold Outbound',
  re_engagement: 'Re-Engagement',
  behavioral_trigger: 'Behavioral Trigger',
  alumni: 'Alumni',
  alumni_re_engagement: 'Alumni Re-Engagement',
  payment_readiness: 'Payment Readiness',
  executive_outreach: 'Executive Outreach',
};

// Campaign status -> StatusBadge tone (active→success, paused→warning, draft→neutral, completed→info).
const STATUS_TONE: Record<string, 'success' | 'warning' | 'neutral' | 'info'> = {
  draft: 'neutral',
  active: 'success',
  paused: 'warning',
  completed: 'info',
};

// Campaign type -> brand chart token used as the card's top-border accent.
const TYPE_BORDER_COLORS: Record<string, string> = {
  cold_outbound: 'var(--chart-1)',
  warm_nurture: 'var(--chart-4)',
  re_engagement: 'var(--chart-5)',
  behavioral_trigger: 'var(--chart-3)',
  alumni: 'var(--chart-2)',
  alumni_re_engagement: 'var(--chart-4)',
  payment_readiness: 'var(--chart-6)',
  executive_outreach: 'var(--chart-7)',
};

type CampaignTab = 'intelligence' | 'campaigns';

interface BrandPillProps {
  brand: CampaignBrand | null;
  brandId: string | null;
}

/** Which brand a campaign sends as. An unbranded campaign says so, in a warning tone. */
function BrandPill({ brand, brandId }: BrandPillProps) {
  if (brand) {
    const colors = brandTagColors(brand.default_theme_key);
    return (
      <span
        className={colors ? 'badge rounded-pill border' : 'badge rounded-pill bg-primary-subtle text-primary-emphasis border'}
        style={colors ?? undefined}
        title={`Brand: ${brand.name}`}
      >
        {brand.name}
      </span>
    );
  }
  return (
    <span className="badge rounded-pill bg-warning-subtle text-warning-emphasis border" title="This campaign has no brand">
      {brandId ? 'Unknown brand' : 'No brand'}
    </span>
  );
}

function AdminCampaignsPage() {
  const [activeTab, setActiveTab] = useState<CampaignTab>('intelligence');
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [loading, setLoading] = useState(true);
  const [showModal, setShowModal] = useState(false);
  /**
   * Brands a campaign can be assigned to: the create modal's picker and the list's Brand
   * filter read the same source (/api/admin/campaigns/assignable-brands).
   */
  const { brands, failed: brandsFailed } = useAssignableBrands();
  const [filterType, setFilterType] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [filterBrand, setFilterBrand] = useState('');

  const fetchCampaigns = useCallback(async () => {
    try {
      const params: Record<string, string> = {};
      if (filterType) params.type = filterType;
      if (filterStatus) params.status = filterStatus;
      if (filterBrand) params.brand = filterBrand;
      const res = await api.get('/api/admin/campaigns', { params });
      setCampaigns(res.data.campaigns || []);
    } catch (err) {
      console.error('Failed to fetch campaigns:', err);
    }
  }, [filterType, filterStatus, filterBrand]);

  useEffect(() => {
    fetchCampaigns().finally(() => setLoading(false));
  }, [fetchCampaigns]);

  // Deterministic KPI roll-up from the loaded campaign list.
  const kpis = useMemo(() => {
    const total = campaigns.length;
    const active = campaigns.filter((c) => c.status === 'active').length;
    const leads = campaigns.reduce((sum, c) => sum + (c.lead_count || 0), 0);
    const budget = campaigns.reduce((sum, c) => sum + (c.budget_total || 0), 0);
    return { total, active, leads, budget };
  }, [campaigns]);

  // Per-page trust signal (Basecamp todo 10027085963) derived from live campaign health.
  const trust: TrustSignal = useMemo(() => {
    const { total, active } = kpis;
    const level: TrustLevel = total > 0 ? 'live' : 'unverified';
    return {
      level,
      source: 'campaigns table',
      updatedAt: new Date().toISOString(),
      summary: `${total} campaigns, ${active} active, ${kpis.leads} leads enrolled.`,
      href: '/admin/trust',
      pillars: [
        {
          name: 'Coverage',
          status: level,
          evidence: [
            { label: 'Total', value: String(total) },
            { label: 'Active', value: String(active) },
          ],
        },
      ],
    };
  }, [kpis]);

  const headerActions = (
    <>
      <Link to="/admin/campaigns/build-cold" className="btn btn-outline-primary btn-sm">
        Build Cold Campaign
      </Link>
      <button className="btn btn-primary btn-sm" onClick={() => setShowModal(true)}>
        + New Campaign
      </button>
    </>
  );

  if (loading) {
    return (
      <>
        <PageHeader
          title="Campaigns"
          icon="megaphone-line"
          subtitle="Design, launch, and monitor every outreach campaign across all audiences."
          breadcrumb={[{ label: 'Admin', to: '/admin/dashboard' }, { label: 'Campaigns' }]}
          trust={trust}
          actions={headerActions}
        />
        <div className="row g-4">
          {[1, 2, 3].map((i) => (
            <div key={i} className="col-md-6 col-lg-4">
              <SectionCard>
                <div className="skeleton mb-2" style={{ width: '60%', height: '18px' }} />
                <div className="skeleton mb-2" style={{ width: '40%', height: '14px' }} />
                <div className="skeleton" style={{ width: '80%', height: '14px' }} />
              </SectionCard>
            </div>
          ))}
        </div>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="Campaigns"
        icon="megaphone-line"
        subtitle="Design, launch, and monitor every outreach campaign across all audiences."
        breadcrumb={[{ label: 'Admin', to: '/admin/dashboard' }, { label: 'Campaigns' }]}
        trust={trust}
        actions={headerActions}
      >
        <div className="row g-3">
          <div className="col-6 col-lg-3">
            <StatCard label="Campaigns" value={kpis.total} icon="megaphone-line" tone="primary" />
          </div>
          <div className="col-6 col-lg-3">
            <StatCard label="Active" value={kpis.active} icon="play-circle-line" tone="success" />
          </div>
          <div className="col-6 col-lg-3">
            <StatCard label="Leads Enrolled" value={kpis.leads} icon="group-line" tone="info" />
          </div>
          <div className="col-6 col-lg-3">
            <StatCard label="Total Budget" value={`$${kpis.budget.toFixed(0)}`} icon="money-dollar-circle-line" tone="neutral" />
          </div>
        </div>
      </PageHeader>

      {/* Tab Navigation */}
      <ul className="nav nav-tabs mb-3">
        <li className="nav-item">
          <button
            className={`nav-link${activeTab === 'intelligence' ? ' active' : ''}`}
            onClick={() => setActiveTab('intelligence')}
            type="button"
          >
            Campaign Intelligence
          </button>
        </li>
        <li className="nav-item">
          <button
            className={`nav-link${activeTab === 'campaigns' ? ' active' : ''}`}
            onClick={() => setActiveTab('campaigns')}
            type="button"
          >
            Campaigns
            {campaigns.length > 0 && (
              <span className="badge bg-secondary ms-2">{campaigns.length}</span>
            )}
          </button>
        </li>
      </ul>

      {/* Outreach Journey Flow.
          Brings its own SectionCard and its own controls, so the fixed-height
          viewport wrapper the force graph needed is gone: a Sankey plus its table,
          KPI strip and insight rail is a page that scrolls, not a canvas that must
          be sized to the window. */}
      {activeTab === 'intelligence' && <OutreachJourneyFlow />}

      {/* Campaign List Tab */}
      {activeTab === 'campaigns' && (
        <>
          <div className="row mb-3">
            <div className="col-auto">
              <select className="form-select form-select-sm" value={filterType} onChange={(e) => setFilterType(e.target.value)}>
                <option value="">All Types</option>
                <option value="cold_outbound">Cold Outbound</option>
                <option value="warm_nurture">Warm Nurture</option>
                <option value="alumni">Alumni</option>
                <option value="executive_outreach">Executive Outreach</option>
                <option value="re_engagement">Re-Engagement</option>
              </select>
            </div>
            <div className="col-auto">
              <select className="form-select form-select-sm" value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)}>
                <option value="">All Statuses</option>
                <option value="draft">Draft</option>
                <option value="active">Active</option>
                <option value="paused">Paused</option>
                <option value="completed">Completed</option>
              </select>
            </div>
            <div className="col-auto">
              <select
                className="form-select form-select-sm"
                value={filterBrand}
                onChange={(e) => setFilterBrand(e.target.value)}
                aria-label="Filter by brand"
              >
                <option value="">All Brands</option>
                {brands.map((b) => (
                  <option key={b.id} value={b.id}>{b.name}</option>
                ))}
                <option value={UNBRANDED_FILTER}>No brand</option>
              </select>
            </div>
          </div>

          {campaigns.length === 0 ? (
            <SectionCard>
              <div className="text-center py-5 text-muted">
                <p className="mb-2">{filterType || filterStatus || filterBrand ? 'No campaigns match these filters.' : 'No campaigns yet.'}</p>
                <button className="btn btn-outline-primary btn-sm" onClick={() => setShowModal(true)}>
                  Create your first campaign
                </button>
              </div>
            </SectionCard>
          ) : (
            <div className="row g-3">
              {campaigns.map((c) => (
                <div key={c.id} className="col-md-6 col-lg-4">
                  <Link to={`/admin/campaigns/${c.id}`} className="text-decoration-none">
                    <div className="card h-100 admin-table-card card-lift" style={{ borderTop: `3px solid ${TYPE_BORDER_COLORS[c.type] || 'var(--text-muted)'}` }}>
                      <div className="card-body">
                        <div className="d-flex justify-content-between align-items-start mb-2">
                          <h6 className="card-title text-dark mb-0">{c.name}</h6>
                          <StatusBadge label={c.status} tone={STATUS_TONE[c.status]} />
                        </div>
                        <div className="d-flex gap-1 mb-2 flex-wrap">
                          <BrandPill brand={c.brand ?? null} brandId={c.brand_id ?? null} />
                          <span className="badge bg-light text-dark border">
                            {TYPE_LABELS[c.type] || c.type}
                          </span>
                          {c.campaign_mode === 'autonomous' && (
                            <span className="badge bg-info text-white">Autonomous</span>
                          )}
                          {c.campaign_mode === 'autonomous' && c.ramp_state && c.ramp_state.status !== 'complete' && (
                            <span className="badge bg-outline-primary border text-primary">
                              Phase {c.ramp_state.current_phase}/{c.ramp_state.phase_sizes?.length || 4}
                            </span>
                          )}
                        </div>
                        {c.description && (
                          <p className="text-muted small mb-2" style={{ WebkitLineClamp: 2, display: '-webkit-box', WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                            {c.description}
                          </p>
                        )}
                        <div className="d-flex gap-3 text-muted small mt-auto">
                          <span>{c.lead_count} leads</span>
                          {c.sequence && <span>Seq: {c.sequence.name}</span>}
                          {c.budget_total != null && c.budget_total > 0 && (
                            <span>${(c.budget_spent || 0).toFixed(0)} / ${c.budget_total.toFixed(0)}</span>
                          )}
                        </div>
                      </div>
                    </div>
                  </Link>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      <CreateCampaignModal
        show={showModal}
        brands={brands}
        brandsFailed={brandsFailed}
        onClose={() => setShowModal(false)}
        onCreated={fetchCampaigns}
      />
    </>
  );
}

export default AdminCampaignsPage;
