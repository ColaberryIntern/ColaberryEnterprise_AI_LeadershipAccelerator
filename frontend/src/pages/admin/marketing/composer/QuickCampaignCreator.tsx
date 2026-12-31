import React from 'react';
import { useAssignableBrands } from '../../../../hooks/useAssignableBrands';

/**
 * Create a marketing campaign without leaving the post (the composer's quick-create).
 *
 * BRAND IS REQUIRED. The admin create API refuses a campaign with no brand (400), so the
 * creator asks for one here, pre-selected to the post's brand when that brand can own a
 * campaign. "Create and use" stays disabled until a brand and a name are chosen, and an inline
 * message says what is missing, so the operator never meets the rule as a failed request.
 */

interface Props {
  /** The post's brand; pre-selected when it is one of the assignable brands. */
  defaultBrandId: string;
  busy: boolean;
  onCreate: (name: string, brandId: string) => void;
  onCancel: () => void;
}

export default function QuickCampaignCreator({ defaultBrandId, busy, onCreate, onCancel }: Props) {
  const { brands, loading, failed } = useAssignableBrands();
  const [name, setName] = React.useState('');
  const [brandId, setBrandId] = React.useState('');

  // Pre-select the post's brand once the list arrives, but only if it can own a campaign.
  React.useEffect(() => {
    if (!brandId && brands.some((b) => b.id === defaultBrandId)) setBrandId(defaultBrandId);
  }, [brands, defaultBrandId, brandId]);

  const nameOk = name.trim().length >= 3;
  const canCreate = !busy && nameOk && !!brandId;
  const missing = failed
    ? 'The brand list could not be loaded, so a campaign cannot be created here right now.'
    : !brandId && !loading
      ? 'Choose the brand this campaign sends as.'
      : null;

  return (
    <div className="d-flex flex-wrap gap-2 mt-2" data-testid="campaign-creator">
      <input
        className="form-control form-control-sm" style={{ minWidth: '10rem', flex: 1 }}
        placeholder="Name it, e.g. October $0 class"
        aria-label="New campaign name"
        value={name} disabled={busy}
        onChange={(e) => setName(e.target.value)}
        data-testid="new-campaign-name"
      />
      <select
        className="form-select form-select-sm" style={{ minWidth: '10rem', flex: 1 }}
        aria-label="New campaign brand"
        value={brandId}
        disabled={busy || loading || failed}
        onChange={(e) => setBrandId(e.target.value)}
        required
        aria-describedby={missing ? 'new-campaign-brand-msg' : undefined}
        data-testid="new-campaign-brand"
      >
        <option value="">{loading ? 'Loading brands...' : 'Choose a brand *'}</option>
        {brands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
      </select>
      <button
        type="button" className="btn btn-sm btn-primary"
        disabled={!canCreate}
        onClick={() => {
          if (!canCreate) return;
          onCreate(name.trim(), brandId);
          setName('');
        }}
        data-testid="create-campaign"
      >
        Create and use
      </button>
      <button type="button" className="btn btn-sm btn-link" disabled={busy} onClick={() => { setName(''); onCancel(); }}>
        Cancel
      </button>
      {missing && (
        <div id="new-campaign-brand-msg" className="form-text small text-warning-emphasis w-100" role="status" data-testid="new-campaign-brand-msg">
          {missing}
        </div>
      )}
      <div className="form-text small w-100">Its tracked-link slug is made for you, so clicks can be attributed.</div>
    </div>
  );
}
