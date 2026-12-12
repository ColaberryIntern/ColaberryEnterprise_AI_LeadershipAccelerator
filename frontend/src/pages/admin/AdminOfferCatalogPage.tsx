import React, { useCallback, useEffect, useState } from 'react';
import OfferCatalogTable from '../../components/admin/offerCatalog/OfferCatalogTable';
import OfferFormModal, { emptyOfferForm, offerFormFrom, offerInputFrom, type OfferFormState } from '../../components/admin/offerCatalog/OfferFormModal';
import OfferCapabilityModal from '../../components/admin/offerCatalog/OfferCapabilityModal';
import {
  listOffers, createOffer, updateOffer, activateOffer, retireOffer, draftOffer, setOfferCapabilities,
  type CommercialOffer, type CommercialOfferLink, type CommercialOfferStatus,
} from '../../services/commercialOfferApi';
import { listServiceOfferings, type ServiceOffering } from '../../services/serviceCatalogApi';

/**
 * AdminOfferCatalogPage — the one screen where a price enters this system.
 *
 * A SEPARATE PAGE from Our Services, not another tab on it, for two reasons. The practical one: that page is
 * already 359 lines against this repo's 500-line ceiling. The real one: the two screens answer different
 * questions. Our Services asks "what can we do, and what proves it" and feeds government bid matching. This
 * one asks "what do we sell, and for how much" and feeds quoting. Putting them on one screen is what made a
 * single `status` field try to serve both, which is the confusion this whole piece of work exists to undo.
 *
 * A thin composer: the table, the two modals and the API client hold the logic.
 */
type StatusFilter = CommercialOfferStatus | 'all';

export default function AdminOfferCatalogPage(): React.ReactElement {
  const [offers, setOffers] = useState<CommercialOffer[]>([]);
  const [links, setLinks] = useState<CommercialOfferLink[]>([]);
  const [capabilities, setCapabilities] = useState<ServiceOffering[]>([]);
  const [filter, setFilter] = useState<StatusFilter>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [form, setForm] = useState<{ initial: OfferFormState; editing: CommercialOffer | null } | null>(null);
  const [capsFor, setCapsFor] = useState<CommercialOffer | null>(null);

  const load = useCallback(async (status: StatusFilter) => {
    setLoading(true);
    setError(null);
    try {
      // The capability list is fetched alongside, because the mapping modal cannot name a capability it does
      // not have. 'all' rather than 'active': an offer may legitimately deliver a capability still in
      // development, and hiding those would make the mapping silently incomplete.
      const [cat, caps] = await Promise.all([listOffers(status), listServiceOfferings('all')]);
      setOffers(cat.offers);
      setLinks(cat.links);
      setCapabilities(caps);
    } catch (err: any) {
      setError(err?.response?.data?.error ?? 'Could not load the offer catalog.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(filter); }, [load, filter]);

  /** Every mutating action funnels through here, so one place owns the error message and the reload. */
  const run = async (id: string | null, action: () => Promise<unknown>): Promise<void> => {
    setError(null);
    if (id) setBusyId(id); else setSaving(true);
    try {
      await action();
      await load(filter);
      setForm(null);
      setCapsFor(null);
    } catch (err: any) {
      setError(err?.response?.data?.error ?? 'That did not save. Nothing was changed.');
    } finally {
      setBusyId(null);
      setSaving(false);
    }
  };

  const onSaveForm = (f: OfferFormState): void => {
    const editing = form?.editing ?? null;
    void run(null, () => (editing
      ? updateOffer(editing.id, offerInputFrom(f, form?.initial))
      : createOffer(offerInputFrom(f))));
  };

  const priced = offers.filter((o) => o.priceMonthly !== null && o.priceMonthly !== undefined
    || o.priceOnce !== null && o.priceOnce !== undefined).length;
  const published = offers.filter((o) => o.status === 'active').length;

  // NO <AdminLayout> WRAPPER HERE. AdminLayout takes no props and renders an <Outlet/>; adminRoutes.tsx
  // nests every /admin route under a single `<Route element={<AdminLayout />}>`, so a page that wrapped
  // itself would draw the whole admin shell twice. tsc catches it (TS2559), which is how this was found.
  return (
    <div>
      <div className="d-flex flex-wrap align-items-start justify-content-between gap-2 mb-3">
        <div>
          <h1 className="h4 mb-1">Offer catalog</h1>
          <p className="text-secondary mb-0">
            What we sell, and for how much. Separate from Our Services, which is what we can do.
            Prices live only here, never in the code.
          </p>
        </div>
        <div className="d-flex gap-2 align-items-center">
          <label className="visually-hidden" htmlFor="offer-filter">Filter by status</label>
          <select id="offer-filter" className="form-select form-select-sm" style={{ maxWidth: 170 }}
            value={filter} onChange={(e) => setFilter(e.target.value as StatusFilter)}>
            <option value="all">All statuses</option>
            <option value="draft">Draft only</option>
            <option value="active">Published only</option>
            <option value="retired">Retired only</option>
          </select>
          <button type="button" className="btn btn-primary btn-sm"
            onClick={() => setForm({ initial: emptyOfferForm, editing: null })}>Add offer</button>
        </div>
      </div>

      {!loading && offers.length > 0 && (
        <div className="row g-3 mb-3">
          <div className="col-6 col-md-3">
            <div className="card border-0 shadow-sm"><div className="card-body text-center p-3">
              <div className="fs-4 fw-bold text-primary">{offers.length}</div>
              <div className="text-muted small">Offers</div>
            </div></div>
          </div>
          <div className="col-6 col-md-3">
            <div className="card border-0 shadow-sm"><div className="card-body text-center p-3">
              <div className="fs-4 fw-bold text-primary">{published}</div>
              <div className="text-muted small">Published</div>
            </div></div>
          </div>
          <div className="col-6 col-md-3">
            <div className="card border-0 shadow-sm"><div className="card-body text-center p-3">
              <div className="fs-4 fw-bold text-primary">{priced}</div>
              <div className="text-muted small">Carry a price</div>
            </div></div>
          </div>
          <div className="col-6 col-md-3">
            <div className="card border-0 shadow-sm"><div className="card-body text-center p-3">
              <div className="fs-4 fw-bold text-primary">{links.filter((l) => l.state === 'confirmed').length}</div>
              <div className="text-muted small">Confirmed mappings</div>
            </div></div>
          </div>
        </div>
      )}

      {error && <div className="alert alert-danger" role="alert">{error}</div>}

      <div className="card border-0 shadow-sm">
        <div className="card-body">
          {loading
            ? <div className="text-secondary" role="status">Loading the offer catalog…</div>
            : (
              <OfferCatalogTable
                offers={offers}
                links={links}
                capabilities={capabilities}
                busyId={busyId}
                onEdit={(o) => setForm({ initial: offerFormFrom(o), editing: o })}
                onPublish={(o) => void run(o.id, () => activateOffer(o.id))}
                onRetire={(o) => void run(o.id, () => retireOffer(o.id))}
                onDraft={(o) => void run(o.id, () => draftOffer(o.id))}
                onEditCapabilities={(o) => setCapsFor(o)}
              />
            )}
        </div>
      </div>

      {form && (
        <OfferFormModal
          initial={form.initial}
          title={form.editing ? `Edit ${form.editing.name}` : 'Add an offer'}
          saving={saving}
          onCancel={() => setForm(null)}
          onSave={onSaveForm}
        />
      )}

      {capsFor && (
        <OfferCapabilityModal
          offer={capsFor}
          capabilities={capabilities}
          links={links}
          saving={saving}
          onCancel={() => setCapsFor(null)}
          onSave={(ids) => void run(null, () => setOfferCapabilities(capsFor.id, ids))}
        />
      )}
    </div>
  );
}
