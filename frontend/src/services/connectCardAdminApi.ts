import api from '../utils/api';

/**
 * Synapse Connect (Ali's business card) admin API client, SC1.3. Not to be confused with synapseConnectApi.ts, which is
 * the SYNAPSE School VS Code sign-in. Every call is `quiet`: the page shows its own states (sign in, private, not found
 * when the flag is off), so the global error toast must not fire on top of them.
 */
export type SourceKind = 'event' | 'walk' | 'meeting' | 'standing';

export interface ConnectSource {
  id: string;
  slug: string;
  code: string;
  name: string;
  kind: SourceKind;
  city: string | null;
  area: string | null;
  starts_on: string | null;
  ends_on: string | null;
  is_default: boolean;
  is_active: boolean;
  connect_url: string;
}

export interface NewSourceInput {
  name: string;
  kind: SourceKind;
  city?: string;
  starts_on?: string;
}

const BASE = '/api/admin/connect';
const quiet = { quiet: true } as const;

export async function fetchSources(): Promise<{ current: ConnectSource; sources: ConnectSource[] }> {
  return (await api.get(`${BASE}/sources`, quiet)).data;
}

export async function createSource(input: NewSourceInput): Promise<{ source: ConnectSource; created: boolean }> {
  return (await api.post(`${BASE}/sources`, input, quiet)).data;
}

export async function startWalk(area: string): Promise<{ source: ConnectSource; created: boolean }> {
  return (await api.post(`${BASE}/sources/walk`, { area }, quiet)).data;
}

export async function activateSource(id: string): Promise<{ source: ConnectSource }> {
  return (await api.post(`${BASE}/sources/${encodeURIComponent(id)}/activate`, {}, quiet)).data;
}

export async function fetchQrSvg(id: string): Promise<string> {
  return (await api.get(`${BASE}/sources/${encodeURIComponent(id)}/qr`, { ...quiet, responseType: 'text' })).data;
}

/** The HTTP status of a failed call, or 0 for a network failure. */
export function statusOf(err: unknown): number {
  return (err as { response?: { status?: number } })?.response?.status ?? 0;
}

/** The server's plain error sentence for a 400, else a generic one. */
export function messageOf(err: unknown): string {
  const data = (err as { response?: { data?: { error?: string } } })?.response?.data;
  return statusOf(err) === 400 && data?.error ? data.error : 'That did not save. Try again.';
}
