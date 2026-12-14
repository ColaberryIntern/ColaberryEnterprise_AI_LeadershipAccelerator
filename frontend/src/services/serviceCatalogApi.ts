/**
 * serviceCatalogApi - frontend client for Colaberry's service catalog (/api/admin/factory/services*). Split out of
 * factoryApi.ts unchanged in Marketplace Intake MK1.1 (CC-20261206-ab28) because that file was past the 500-line
 * ceiling; factoryApi re-exports everything here, so existing imports keep working.
 */
import api from '../utils/api';

// ── Our Services catalog ─────────────────────────────────────────────────────
/** How a service's price range is quoted (Marketplace Intake MK1.1). */
/** 'person' (C0.7) is for offers sold per head, such as the six-month cohort. */
export type ServicePriceUnit = 'project' | 'month' | 'hour' | 'person';

/** A Colaberry service offering — the catalog an opportunity is later matched against. Retired, never deleted. */
export interface ServiceOffering {
  id: string;
  name: string;
  description?: string | null;
  category?: string | null;
  keywords?: string[];
  naicsCodes?: string[];
  pscCodes?: string[];
  pastPerformance?: string | null;
  owner?: string | null;
  /** 'growth' = in development; excluded from fit matching, kept in reporting (P3). */
  status: 'active' | 'growth' | 'retired';
  /** Marketplace Intake MK1.1: pricing + delivery. null = not priced yet. */
  priceMin?: number | null;
  priceMax?: number | null;
  priceUnit?: ServicePriceUnit | null;
  typicalWeeks?: number | null;
  demoUrl?: string | null;
  /** C0.7: one-off deposit taken alongside the recurring price, never instead of it. */
  deposit?: number | null;
  createdBy?: string | null;
  createdAt?: string;
  updatedAt?: string;
}
/** The editable fields of a service offering (what the add/edit form submits). */
export interface ServiceOfferingInput {
  name: string;
  description?: string;
  category?: string;
  keywords?: string[];
  naicsCodes?: string[];
  pscCodes?: string[];
  pastPerformance?: string;
  owner?: string;
  /** Create as 'growth' (in development) instead of the default 'active'. */
  status?: 'active' | 'growth';
  /** null clears the field on edit; omitted leaves it unchanged. */
  priceMin?: number | null;
  priceMax?: number | null;
  priceUnit?: ServicePriceUnit | null;
  typicalWeeks?: number | null;
  demoUrl?: string | null;
  deposit?: number | null;
}

/** List the team's service offerings (active by default, or growth only, or every status). */
export async function listServiceOfferings(status: 'active' | 'growth' | 'all' = 'active'): Promise<ServiceOffering[]> {
  const { data } = await api.get<{ services: ServiceOffering[] }>(`/api/admin/factory/services?status=${status}`);
  return data.services;
}

/** Add a service offering. */
export async function createServiceOffering(body: ServiceOfferingInput): Promise<ServiceOffering> {
  const { data } = await api.post<{ service: ServiceOffering }>('/api/admin/factory/services', body);
  return data.service;
}

/** Edit a service offering. */
export async function updateServiceOffering(id: string, patch: Partial<ServiceOfferingInput>): Promise<ServiceOffering> {
  const { data } = await api.patch<{ service: ServiceOffering }>(`/api/admin/factory/services/${encodeURIComponent(id)}`, patch);
  return data.service;
}

/** Soft-retire a service offering (status flip; reversible by editing it back to active is not exposed — retire is one-way in the UI). */
export async function retireServiceOffering(id: string): Promise<ServiceOffering> {
  const { data } = await api.post<{ service: ServiceOffering }>(`/api/admin/factory/services/${encodeURIComponent(id)}/retire`, {});
  return data.service;
}

/** Flip a service to 'growth' (in development; excluded from fit matching, kept in reporting). Idempotent. */
export async function markGrowthServiceOffering(id: string): Promise<ServiceOffering> {
  const { data } = await api.post<{ service: ServiceOffering }>(`/api/admin/factory/services/${encodeURIComponent(id)}/growth`, {});
  return data.service;
}
