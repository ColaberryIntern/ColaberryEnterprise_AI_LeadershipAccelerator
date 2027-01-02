import React, { useEffect, useState } from 'react';
import api from '../../../utils/api';
import { useAssignableBrands } from '../../../hooks/useAssignableBrands';
import { CAMPAIGN_TYPES, CHANNELS } from './campaignFormOptions';

/**
 * "Create Tracked Campaign", lifted out of AdminMarketingPerformancePage (1600+ lines) when
 * the admin create API started requiring a brand. Without a picker here this form would
 * have begun failing with a 400 the operator had no way to satisfy.
 */

interface Props {
  onClose: () => void;
  onCreated: () => void;
}

export default function TrackedCampaignCreateModal({ onClose, onCreated }: Props) {
  const { brands, failed: brandsFailed } = useAssignableBrands();
  const [form, setForm] = useState({
    name: '', type: 'warm_nurture', channel: 'email', destination_path: '', brand_id: '',
    objective: '', budget_cap: '', cost_per_lead_target: '', expected_roi: '',
  });
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const [landingPages, setLandingPages] = useState<{ value: string; label: string }[]>([]);

  useEffect(() => {
    api.get('/api/admin/landing-pages?marketing=true')
      .then(res => {
        setLandingPages(
          (res.data || []).map((p: { path: string; name: string }) => ({ value: p.path, label: p.name }))
        );
      })
      .catch(() => {});
  }, []);

  const set = (k: string, v: string) => setForm(prev => ({ ...prev, [k]: v }));

  const handleSubmit = async () => {
    if (saving) return;
    if (!form.name.trim()) { setErr('Name is required'); return; }
    if (!form.brand_id) { setErr('Brand is required'); return; }
    if (!form.destination_path.trim()) { setErr('Destination path is required'); return; }
    setSaving(true);
    setErr('');
    try {
      const payload: Record<string, string | number> = {
        name: form.name, type: form.type, channel: form.channel, brand_id: form.brand_id,
        destination_path: form.destination_path, objective: form.objective,
      };
      if (form.budget_cap) payload.budget_cap = Number(form.budget_cap);
      if (form.cost_per_lead_target) payload.cost_per_lead_target = Number(form.cost_per_lead_target);
      if (form.expected_roi) payload.expected_roi = Number(form.expected_roi);

      const res = await api.post('/api/admin/campaigns', payload);
      const id = res.data?.campaign?.id || res.data?.id;
      if (id) {
        await api.post(`/api/admin/campaigns/${id}/generate-link`).catch(() => {});
      }
      onCreated();
      onClose();
    } catch (e) {
      const apiErr = e as { response?: { data?: { error?: string } } };
      setErr(apiErr.response?.data?.error || 'Failed to create campaign');
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <div className="modal-backdrop show" style={{ zIndex: 1050 }} />
      <div className="modal show d-block" style={{ zIndex: 1055 }} role="dialog" aria-modal="true">
        <div className="modal-dialog modal-lg">
          <div className="modal-content">
            <div className="modal-header">
              <h5 className="modal-title fw-semibold">Create Tracked Campaign</h5>
              <button type="button" className="btn-close" onClick={onClose} aria-label="Close" />
            </div>
            <div className="modal-body">
              {err && <div className="alert alert-danger py-2 small">{err}</div>}
              <div className="row g-3">
                <div className="col-md-8">
                  <label className="form-label small fw-medium">Campaign Name *</label>
                  <input className="form-control form-control-sm" value={form.name} onChange={e => set('name', e.target.value)} />
                </div>
                <div className="col-md-4">
                  <label className="form-label small fw-medium">Type</label>
                  <select className="form-select form-select-sm" value={form.type} onChange={e => set('type', e.target.value)}>
                    {CAMPAIGN_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                  </select>
                </div>
                <div className="col-md-4">
                  <label htmlFor="tracked-camp-brand" className="form-label small fw-medium">Brand *</label>
                  <select
                    id="tracked-camp-brand"
                    className="form-select form-select-sm"
                    value={form.brand_id}
                    onChange={e => set('brand_id', e.target.value)}
                    disabled={brands.length === 0}
                  >
                    <option value="">{brandsFailed ? 'Brands unavailable' : 'Select a brand...'}</option>
                    {brands.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
                  </select>
                </div>
                <div className="col-md-4">
                  <label className="form-label small fw-medium">Channel *</label>
                  <select className="form-select form-select-sm" value={form.channel} onChange={e => set('channel', e.target.value)}>
                    {CHANNELS.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
                  </select>
                </div>
                <div className="col-md-4">
                  <label className="form-label small fw-medium">Landing Page *</label>
                  <select className="form-select form-select-sm" value={form.destination_path} onChange={e => set('destination_path', e.target.value)}>
                    <option value="">Select a landing page...</option>
                    {landingPages.map(p => <option key={p.value} value={p.value}>{p.label} ({p.value})</option>)}
                  </select>
                </div>
                <div className="col-12">
                  <label className="form-label small fw-medium">Objective</label>
                  <textarea className="form-control form-control-sm" rows={2} value={form.objective} onChange={e => set('objective', e.target.value)} />
                </div>
                <div className="col-md-4">
                  <label className="form-label small fw-medium">Budget Cap ($)</label>
                  <input type="number" className="form-control form-control-sm" value={form.budget_cap} onChange={e => set('budget_cap', e.target.value)} />
                </div>
                <div className="col-md-4">
                  <label className="form-label small fw-medium">Target CPL ($)</label>
                  <input type="number" className="form-control form-control-sm" value={form.cost_per_lead_target} onChange={e => set('cost_per_lead_target', e.target.value)} />
                </div>
                <div className="col-md-4">
                  <label className="form-label small fw-medium">Expected ROI (x)</label>
                  <input type="number" step="0.1" className="form-control form-control-sm" value={form.expected_roi} onChange={e => set('expected_roi', e.target.value)} />
                </div>
              </div>
            </div>
            <div className="modal-footer">
              <button className="btn btn-sm btn-outline-secondary" onClick={onClose}>Cancel</button>
              <button className="btn btn-sm btn-primary" onClick={handleSubmit} disabled={saving}>
                {saving ? 'Creating...' : 'Create Campaign'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
