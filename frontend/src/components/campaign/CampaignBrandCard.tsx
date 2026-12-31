import React, { useEffect, useState } from 'react';
import { useAssignableBrands } from '../../hooks/useAssignableBrands';
import {
  previewBrandChange,
  saveCampaignBrand,
  type BrandChangeImpact,
} from '../../services/campaignBrandApi';

interface Props {
  campaignId: string;
  /** The brand the campaign has now; null for an unbranded campaign. */
  currentBrandId: string | null;
  onSaved?: (brandId: string | null) => void;
}

interface ApiErrorShape {
  response?: { status?: number; data?: { error?: string; blocked_sends?: number } };
}

/**
 * The campaign's brand, editable, with a warning before a change that cancels mail.
 *
 * A brand change is not cosmetic: the send-time brand gate permanently cancels a queued send
 * whose lead has no consent for the campaign's brand. So picking a new brand first asks the
 * server (read-only) how many queued sends that would cancel, and saving a change that
 * cancels any requires an explicit confirmation. The server enforces the same rule (409), so
 * this card is the explanation, not the protection.
 */
export default function CampaignBrandCard({ campaignId, currentBrandId, onSaved }: Props) {
  const { brands, loading, failed } = useAssignableBrands();
  const [savedBrandId, setSavedBrandId] = useState<string | null>(currentBrandId);
  const [selected, setSelected] = useState<string>(currentBrandId ?? '');
  const [impact, setImpact] = useState<BrandChangeImpact | null>(null);
  const [checking, setChecking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    setSavedBrandId(currentBrandId);
    setSelected(currentBrandId ?? '');
  }, [currentBrandId]);

  const target = selected || null;
  const dirty = target !== savedBrandId;

  useEffect(() => {
    setImpact(null);
    setError(null);
    if (!dirty) return;
    let cancelled = false;
    setChecking(true);
    previewBrandChange(campaignId, target)
      .then((res) => { if (!cancelled) setImpact(res); })
      .catch(() => { if (!cancelled) setError('Could not check how this change affects queued emails.'); })
      .finally(() => { if (!cancelled) setChecking(false); });
    return () => { cancelled = true; };
  }, [campaignId, target, dirty]);

  const blocked = impact?.blocked_sends ?? 0;
  const needsConfirm = blocked > 0;

  const handleSave = async () => {
    // Double-submit guard: the button is disabled while saving, and this returns early too.
    if (saving || !dirty) return;
    if (needsConfirm) {
      const ok = window.confirm(
        `This change would cancel ${blocked} queued email${blocked === 1 ? '' : 's'}. ` +
          'Those leads have not consented to the new brand. Save anyway?',
      );
      if (!ok) return;
    }
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await saveCampaignBrand(campaignId, target, needsConfirm);
      setSavedBrandId(target);
      setImpact(null);
      setNotice('Brand saved.');
      onSaved?.(target);
    } catch (err) {
      const e = err as ApiErrorShape;
      if (e.response?.status === 409) {
        const n = e.response.data?.blocked_sends ?? 0;
        setError(`Not saved: this change would cancel ${n} queued email${n === 1 ? '' : 's'}. Review and confirm to proceed.`);
      } else {
        setError(e.response?.data?.error ?? 'Could not save the brand.');
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="card border-0 shadow-sm mb-4">
      <div className="card-header bg-white fw-semibold">Brand</div>
      <div className="card-body">
        <label htmlFor="campaign-brand-select" className="form-label small fw-medium">Sends as</label>
        <div className="d-flex gap-2 align-items-start flex-wrap">
          <select
            id="campaign-brand-select"
            className="form-select form-select-sm"
            style={{ maxWidth: 320 }}
            value={selected}
            onChange={(e) => setSelected(e.target.value)}
            disabled={loading || failed || saving}
            aria-describedby="campaign-brand-help"
          >
            <option value="">No brand (unattributed)</option>
            {brands.map((b) => (
              <option key={b.id} value={b.id}>{b.name}</option>
            ))}
          </select>
          <button
            type="button"
            className={`btn btn-sm ${needsConfirm ? 'btn-outline-danger' : 'btn-primary'}`}
            onClick={handleSave}
            disabled={!dirty || saving || checking || (dirty && !impact && !error)}
          >
            {saving ? 'Saving...' : needsConfirm ? 'Save and cancel queued emails' : 'Save brand'}
          </button>
        </div>
        <div id="campaign-brand-help" className="form-text">
          {failed
            ? 'The brand list could not be loaded, so the brand cannot be changed right now.'
            : 'B2B outreach is Colaberry Enterprise; admissions, students and alumni are Colaberry Training.'}
        </div>
        <div aria-live="polite">
          {checking && <div className="small text-muted mt-2">Checking queued emails...</div>}
          {impact && dirty && (
            blocked > 0 ? (
              <div className="alert alert-warning py-2 small mt-2 mb-0" role="status">
                This change would cancel <strong>{blocked}</strong> of {impact.queued_sends} queued email
                {impact.queued_sends === 1 ? '' : 's'}: those leads have no consent on record for the new brand.
              </div>
            ) : (
              <div className="small text-muted mt-2">
                No queued emails would be cancelled ({impact.queued_sends} queued).
              </div>
            )
          )}
          {error && <div className="alert alert-danger py-2 small mt-2 mb-0" role="alert">{error}</div>}
          {notice && !dirty && <div className="small text-success mt-2">{notice}</div>}
        </div>
      </div>
    </div>
  );
}
