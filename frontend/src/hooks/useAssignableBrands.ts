import { useEffect, useState } from 'react';
import { fetchAssignableBrands, type CampaignBrand } from '../services/campaignBrandApi';

export interface AssignableBrandsState {
  brands: CampaignBrand[];
  loading: boolean;
  /** True when the list could not be loaded, so a form can say so instead of looking empty. */
  failed: boolean;
}

/** Loads the active brands a campaign can be assigned to. */
export function useAssignableBrands(): AssignableBrandsState {
  const [state, setState] = useState<AssignableBrandsState>({ brands: [], loading: true, failed: false });

  useEffect(() => {
    let cancelled = false;
    fetchAssignableBrands()
      .then((brands) => { if (!cancelled) setState({ brands, loading: false, failed: false }); })
      .catch((err) => {
        console.error('Failed to load assignable brands:', err);
        if (!cancelled) setState({ brands: [], loading: false, failed: true });
      });
    return () => { cancelled = true; };
  }, []);

  return state;
}
