import api from '../utils/api';

/** Brand Content Engine: the brand's content program (BE1.4). Backend: routes/admin/brandContentProgramRoutes.ts. */

export interface Pillar { key: string; label: string; min_per_week: number; max_per_week: number }
export interface Cta { text: string; destination: string | null; open_decision?: boolean }
export interface GridSlot { day: string; slot_key: string; pillar: string; format: string; fallback_format?: string; label?: string; cta?: string }

export interface ProgramFields {
  voice: Record<string, unknown>;
  pillars: Pillar[];
  slot_grid: { slot_times_local: Record<string, string>; slots: GridSlot[] };
  ctas: Record<string, Cta>;
  approver_admin_id: string | null;
  /** BE6.2: who produces the brand's videos (admin ids). They see briefs and deliver masters; they never approve. */
  producer_admin_ids?: string[];
  channel_account_id?: string | null;
  autonomy_level: 1 | 2;
  link_placement: 'end_of_post' | 'first_comment';
  digest_time_local: string;
  daily_ai_cap_usd: number;
  [k: string]: unknown;
}

export interface Program { id: string; brand_id: string; updated_at: string; fields: ProgramFields }
export interface HistoryRow { id: string; actor_admin_id: string | null; diff: Record<string, { before: unknown; after: unknown }>; created_at: string }

export type ProgramEdit = Partial<Pick<ProgramFields,
  'pillars' | 'slot_grid' | 'ctas' | 'approver_admin_id' | 'producer_admin_ids' | 'channel_account_id' | 'autonomy_level' | 'link_placement' | 'digest_time_local' | 'daily_ai_cap_usd'>>;

const BASE = '/api/admin/marketing/brand-content/program';

/** The program, or null when the brand has none or the engine is switched off (both answer 404). */
export async function getProgram(brandId: string): Promise<Program | null> {
  try {
    const res = await api.get(BASE, { params: { brandId } });
    return res.data.program as Program;
  } catch (err: unknown) {
    if ((err as { response?: { status?: number } })?.response?.status === 404) return null;
    throw err;
  }
}

export async function saveProgram(brandId: string, edit: ProgramEdit): Promise<{ program: Program; changed: string[] }> {
  const res = await api.put(BASE, edit, { params: { brandId } });
  return res.data;
}

export async function getProgramHistory(brandId: string): Promise<HistoryRow[]> {
  const res = await api.get(`${BASE}/history`, { params: { brandId } });
  return res.data.history as HistoryRow[];
}

/** BE1.5: the brand's LinkedIn member account and whether it needs reconnecting (Central calendar days). */
export type LinkedInVerdict =
  | { kind: 'ok'; daysLeft: number | null }
  | { kind: 'expiring' | 'expired'; daysLeft: number }
  | { kind: 'needs_reconnect'; daysLeft: number | null }
  | { kind: 'no_account' };

export interface LinkedInStatus {
  account: { id: string; display_name: string | null; status: string; connected_by: string | null; access_token_expires_at: string | null } | null;
  bound: boolean;
  choices: Array<{ id: string; display_name: string | null }>;
  verdict: LinkedInVerdict;
  line: string;
}

export async function getLinkedInStatus(brandId: string): Promise<LinkedInStatus> {
  const res = await api.get('/api/admin/marketing/brand-content/linkedin', { params: { brandId } });
  return res.data as LinkedInStatus;
}

/** The server's 400 issues as one readable line. */
export function editErrorText(err: unknown): string {
  const data = (err as { response?: { status?: number; data?: { error?: string; issues?: Array<{ path: string; message: string }> } } })?.response;
  if (data?.status === 403) return 'Only Ali or a brand admin of this brand can change its content program.';
  const issues = data?.data?.issues;
  if (issues?.length) return issues.map((i) => (i.path ? `${i.path}: ${i.message}` : i.message)).join('; ');
  return data?.data?.error ?? 'Could not save the content program.';
}
