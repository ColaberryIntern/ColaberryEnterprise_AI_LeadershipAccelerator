import React, { useEffect, useState } from 'react';
import api from '../../../utils/api';
import Modal from '../../ui/Modal';
import type { CampaignBrand } from '../../../services/campaignBrandApi';

/**
 * The "New Campaign" modal, lifted out of AdminCampaignsPage (which had passed the 500-line
 * ceiling) when the brand became required.
 *
 * BRAND IS REQUIRED. The server refuses a create with no brand (400), because a campaign
 * with no brand is invisible to the brand filters and ungoverned by the brand gate. The
 * picker therefore has no "Unattributed" option and the submit stays disabled until one is
 * chosen, so the operator meets the rule here rather than as an error after submitting.
 */

interface Sequence {
  id: string;
  name: string;
}

interface Props {
  show: boolean;
  brands: CampaignBrand[];
  brandsFailed: boolean;
  onClose: () => void;
  onCreated: () => void;
}

const EMPTY_FORM = {
  name: '',
  description: '',
  type: 'cold_outbound',
  sequence_id: '',
  budget_total: '',
  ai_system_prompt: '',
  brand_id: '',
};

const DEFAULT_TRIGGER_SETTINGS = {
  min_intent_score: 45,
  require_all_rules: true,
  cooldown_hours: 72,
  auto_start_chat: false,
  exclude_identified: false,
};

export default function CreateCampaignModal({ show, brands, brandsFailed, onClose, onCreated }: Props) {
  const [form, setForm] = useState(EMPTY_FORM);
  const [sequences, setSequences] = useState<Sequence[]>([]);
  const [triggerRules, setTriggerRules] = useState<{ signal_type: string; min_count: number }[]>([]);
  const [triggerSettings, setTriggerSettings] = useState(DEFAULT_TRIGGER_SETTINGS);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!show) return;
    api
      .get('/api/admin/sequences')
      .then((res) => setSequences(Array.isArray(res.data) ? res.data : []))
      .catch((err) => console.error('Failed to fetch sequences:', err));
  }, [show]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    // Double-submit guard: one create per click, even if the button is pressed twice.
    if (submitting) return;
    if (!form.brand_id) {
      setError('Choose the brand this campaign sends as.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const payload: Record<string, unknown> = {
        ...form,
        budget_total: form.budget_total ? parseFloat(form.budget_total) : null,
        sequence_id: form.sequence_id || null,
      };

      if (form.type === 'behavioral_trigger') {
        payload.targeting_criteria = {
          trigger_rules: triggerRules.filter(r => r.signal_type),
          ...triggerSettings,
        };
      }

      await api.post('/api/admin/campaigns', payload);
      setForm(EMPTY_FORM);
      setTriggerRules([]);
      setTriggerSettings(DEFAULT_TRIGGER_SETTINGS);
      onCreated();
      onClose();
    } catch (err) {
      const apiErr = err as { response?: { data?: { error?: string } } };
      setError(apiErr.response?.data?.error ?? 'Failed to create campaign.');
      console.error('Failed to create campaign:', err);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      show={show}
      onClose={onClose}
      title="New Campaign"
      size="lg"
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button
            type="submit"
            form="create-campaign-form"
            className="btn btn-primary"
            disabled={!form.name || !form.brand_id || submitting}
          >
            {submitting ? 'Creating...' : 'Create Campaign'}
          </button>
        </>
      }
    >
        <form id="create-campaign-form" onSubmit={handleCreate}>
          {error && <div className="alert alert-danger py-2 small" role="alert">{error}</div>}
          <div className="mb-3">
            <label htmlFor="camp-name" className="form-label">Campaign Name *</label>
            <input
              id="camp-name"
              className="form-control"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              required
            />
          </div>
          <div className="mb-3">
            <label htmlFor="camp-desc" className="form-label">Description</label>
            <textarea
              id="camp-desc"
              className="form-control"
              rows={2}
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
            />
          </div>
          <div className="mb-3">
            <label htmlFor="camp-brand" className="form-label">Brand *</label>
            <select
              id="camp-brand"
              className="form-select"
              value={form.brand_id}
              onChange={(e) => setForm({ ...form, brand_id: e.target.value })}
              disabled={brands.length === 0}
              required
              aria-describedby="camp-brand-help"
            >
              <option value="">Select a brand...</option>
              {brands.map((b) => (
                <option key={b.id} value={b.id}>{b.name}</option>
              ))}
            </select>
            <div id="camp-brand-help" className="form-text">
              {brandsFailed || brands.length === 0
                ? 'The brand list could not be loaded, so a campaign cannot be created right now.'
                : 'Who this campaign sends as. B2B outreach is Colaberry Enterprise; admissions, students and alumni are Colaberry Training.'}
            </div>
          </div>
          <div className="row">
            <div className="col-md-6 mb-3">
              <label htmlFor="camp-type" className="form-label">Campaign Type *</label>
              <select
                id="camp-type"
                className="form-select"
                value={form.type}
                onChange={(e) => setForm({ ...form, type: e.target.value })}
              >
                <option value="cold_outbound">Cold Outbound</option>
                <option value="warm_nurture">Warm Nurture</option>
                <option value="re_engagement">Re-Engagement</option>
                <option value="behavioral_trigger">Behavioral Trigger</option>
                <option value="executive_outreach">Executive Outreach</option>
              </select>
            </div>
            <div className="col-md-6 mb-3">
              <label htmlFor="camp-seq" className="form-label">Sequence</label>
              <select
                id="camp-seq"
                className="form-select"
                value={form.sequence_id}
                onChange={(e) => setForm({ ...form, sequence_id: e.target.value })}
              >
                <option value="">-- Select Sequence --</option>
                {sequences.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </div>
          </div>
          <div className="mb-3">
            <label htmlFor="camp-budget" className="form-label">Budget ($)</label>
            <input
              id="camp-budget"
              type="number"
              className="form-control"
              value={form.budget_total}
              onChange={(e) => setForm({ ...form, budget_total: e.target.value })}
              placeholder="Optional"
            />
          </div>
          <div className="mb-3">
            <label htmlFor="camp-prompt" className="form-label">AI System Prompt (Campaign Persona)</label>
            <textarea
              id="camp-prompt"
              className="form-control"
              rows={3}
              value={form.ai_system_prompt}
              onChange={(e) => setForm({ ...form, ai_system_prompt: e.target.value })}
              placeholder="Define the AI's persona and brand voice for this campaign. Leave blank to use the default system prompt."
            />
          </div>

          {/* Behavioral Trigger Rules — shown when type is behavioral_trigger */}
          {form.type === 'behavioral_trigger' && (
            <div className="card border-0 bg-light mb-3">
              <div className="card-body">
                <h6 className="card-title fw-semibold mb-3">Trigger Rules</h6>

                <div className="row mb-3">
                  <div className="col-md-6">
                    <label className="form-label small fw-medium">Min Intent Score (0-100)</label>
                    <input
                      type="range"
                      className="form-range"
                      min={0}
                      max={100}
                      value={triggerSettings.min_intent_score}
                      onChange={(e) => setTriggerSettings({ ...triggerSettings, min_intent_score: Number(e.target.value) })}
                    />
                    <small className="text-muted">{triggerSettings.min_intent_score}</small>
                  </div>
                  <div className="col-md-6">
                    <label className="form-label small fw-medium">Cooldown Hours</label>
                    <input
                      type="number"
                      className="form-control form-control-sm"
                      value={triggerSettings.cooldown_hours}
                      onChange={(e) => setTriggerSettings({ ...triggerSettings, cooldown_hours: Number(e.target.value) })}
                      min={0}
                    />
                  </div>
                </div>

                <div className="mb-3">
                  <label className="form-label small fw-medium">Signal Rules</label>
                  {triggerRules.map((rule, idx) => (
                    <div key={idx} className="d-flex gap-2 mb-2 align-items-center">
                      <select
                        className="form-select form-select-sm"
                        value={rule.signal_type}
                        onChange={(e) => {
                          const updated = [...triggerRules];
                          updated[idx] = { ...updated[idx], signal_type: e.target.value };
                          setTriggerRules(updated);
                        }}
                      >
                        <option value="">Select signal...</option>
                        <option value="pricing_visit">Pricing Visit</option>
                        <option value="enroll_page_visit">Enroll Page Visit</option>
                        <option value="contact_page_visit">Contact Page Visit</option>
                        <option value="strategy_call_visit">Strategy Call Visit</option>
                        <option value="cta_click_enroll">CTA Click - Enroll</option>
                        <option value="cta_click_strategy">CTA Click - Strategy</option>
                        <option value="form_started">Form Started</option>
                        <option value="form_submitted">Form Submitted</option>
                        <option value="return_visit">Return Visit</option>
                        <option value="deep_scroll_pricing">Deep Scroll - Pricing</option>
                        <option value="deep_scroll_program">Deep Scroll - Program</option>
                        <option value="evaluation_pattern">Evaluation Pattern</option>
                        <option value="research_pattern">Research Pattern</option>
                        <option value="long_session">Long Session</option>
                        <option value="multi_page_session">Multi-Page Session</option>
                      </select>
                      <input
                        type="number"
                        className="form-control form-control-sm"
                        style={{ width: '80px' }}
                        value={rule.min_count}
                        onChange={(e) => {
                          const updated = [...triggerRules];
                          updated[idx] = { ...updated[idx], min_count: Number(e.target.value) };
                          setTriggerRules(updated);
                        }}
                        min={1}
                        placeholder="Min"
                      />
                      <button
                        type="button"
                        className="btn btn-sm btn-outline-danger"
                        onClick={() => setTriggerRules(triggerRules.filter((_, i) => i !== idx))}
                      >
                        &times;
                      </button>
                    </div>
                  ))}
                  <button
                    type="button"
                    className="btn btn-sm btn-outline-secondary"
                    onClick={() => setTriggerRules([...triggerRules, { signal_type: '', min_count: 1 }])}
                  >
                    + Add Signal Rule
                  </button>
                </div>

                <div className="d-flex flex-wrap gap-3">
                  <div className="form-check">
                    <input
                      type="checkbox"
                      className="form-check-input"
                      id="trigger-all"
                      checked={triggerSettings.require_all_rules}
                      onChange={(e) => setTriggerSettings({ ...triggerSettings, require_all_rules: e.target.checked })}
                    />
                    <label className="form-check-label small" htmlFor="trigger-all">Require all rules (AND)</label>
                  </div>
                  <div className="form-check">
                    <input
                      type="checkbox"
                      className="form-check-input"
                      id="trigger-chat"
                      checked={triggerSettings.auto_start_chat}
                      onChange={(e) => setTriggerSettings({ ...triggerSettings, auto_start_chat: e.target.checked })}
                    />
                    <label className="form-check-label small" htmlFor="trigger-chat">Auto-start proactive chat</label>
                  </div>
                  <div className="form-check">
                    <input
                      type="checkbox"
                      className="form-check-input"
                      id="trigger-exclude"
                      checked={triggerSettings.exclude_identified}
                      onChange={(e) => setTriggerSettings({ ...triggerSettings, exclude_identified: e.target.checked })}
                    />
                    <label className="form-check-label small" htmlFor="trigger-exclude">Exclude identified leads</label>
                  </div>
                </div>
              </div>
            </div>
          )}
        </form>
    </Modal>
  );
}
