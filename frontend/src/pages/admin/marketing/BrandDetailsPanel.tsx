import React from 'react';
import type { Brand } from '../../../services/adminBrandApi';
import { BrandPixelField } from './BrandPixelField';
import { BrandSnackbarField } from './BrandSnackbarField';

/**
 * The Details tab of a brand (moved out of AdminBrandsPage unchanged, BE1.4, to keep that page from
 * growing further past the file-size ceiling).
 */
export default function BrandDetailsPanel({ brand, onSaved }: { brand: Brand | undefined; onSaved: (updated: Brand) => void }) {
  if (!brand) return <p className="text-muted small mb-0">Choose a brand in the bar above.</p>;
  return (
    <>
      <dl className="row mb-3 small">
        <dt className="col-sm-3 text-muted">Name</dt><dd className="col-sm-9">{brand.name}</dd>
        <dt className="col-sm-3 text-muted">Slug</dt><dd className="col-sm-9"><code>{brand.slug}</code></dd>
        <dt className="col-sm-3 text-muted">Status</dt><dd className="col-sm-9">{brand.status}</dd>
        <dt className="col-sm-3 text-muted">Public address</dt>
        <dd className="col-sm-9">{brand.default_public_url ?? <span className="text-muted">not set</span>}</dd>
        <dt className="col-sm-3 text-muted">Support email</dt>
        <dd className="col-sm-9">{brand.support_email ?? <span className="text-muted">not set</span>}</dd>
      </dl>
      {/* The pixel and the snack bar ARE editable; the fields above are not, and
          saying which is which beats one sentence that used to claim nothing here
          could be edited. */}
      <p className="small text-muted mb-0">
        The fields above are read-only here. Posting times are set per post in the
        composer, not as recurring slots.
      </p>
      <BrandPixelField brand={brand} onSaved={onSaved} />
      <BrandSnackbarField brand={brand} onSaved={onSaved} />
    </>
  );
}
