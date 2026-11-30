import api from '../utils/api';
import type { SystemId } from './admissionsOpsApi';

/**
 * Student 360 (AO4.2). Mirrors backend/src/services/admissionsOps/students/student360Schema.ts. Its own module so the
 * screens and tests that mock admissionsOpsStudentsApi are not affected by a new export.
 */
export type StatusKind = 'academic' | 'contract' | 'financial' | 'placement';
export type ReadState = 'ok' | 'sample' | 'down' | 'not_connected' | 'not_linked';
export type CardState = 'known' | 'sample' | 'down' | 'not_connected' | 'not_linked' | 'not_recorded' | 'not_applicable';
export interface CardFact { system: SystemId; value: string; detail: string | null; as_of: string | null }
export interface StatusCard { kind: StatusKind; state: CardState; facts: CardFact[]; source: SystemId | null; synced_at: string | null; note: string | null }
/** AO10.1: the lead stage as GHL states it; changed_at from GHL, pulled_at when this page read it. */
export interface LeadLine { state: CardState; system: SystemId; value: string | null; detail: string | null; changed_at: string | null; pulled_at: string | null; note: string | null }
export interface SystemRead { system: SystemId; name: string; state: ReadState; error_class: string | null; record_ids: string[]; synced_at: string | null }
export interface IdentityLink { id: string | null; system: SystemId; system_id: string; match_method: string; confidence: string; status: 'linked' | 'needs_review' | 'rejected'; reason: string | null }
export interface HistoryEvent { system: SystemId; at: string; kind: string; summary: string }
export interface Student360 {
  sample: boolean;
  generated_at: string;
  identity: { enterprise_ref: string; name: string; email: string | null; phone: string | null; program: string | null; links: IdentityLink[] };
  cards: Record<StatusKind, StatusCard>;
  lead: LeadLine;
  systems: SystemRead[];
  history: HistoryEvent[];
  verified: Array<{ system: SystemId; text: string }>;
  not_known: Array<{ system: SystemId; state: ReadState; text: string }>;
  open_items: Array<{ kind: 'identity_review' | 'source_down' | 'attention'; system: SystemId | null; text: string }>;
}

/** AO4.4: match this student in every live system (POST .../identity/resolve/:ref). Idempotent; a person's action. */
export interface ResolveResult { enterprise_ref: string; found: boolean; systems: Array<{ system: string; outcome: string; detail: string | null }> }
export async function resolveStudent(ref: string): Promise<ResolveResult> {
  return (await api.post<ResolveResult>(`/api/admin/admissions-ops/identity/resolve/${encodeURIComponent(ref)}`)).data;
}
/** AO4.4: a person confirms or rejects a queued match (POST .../identity/:id/decide). The first decision stands. */
export async function decideLink(id: string, decision: 'confirm' | 'reject'): Promise<void> {
  await api.post(`/api/admin/admissions-ops/identity/${encodeURIComponent(id)}/decide`, { decision });
}

export async function getStudent360(ref: string): Promise<Student360> {
  return (await api.get<Student360>(`/api/admin/admissions-ops/students/${encodeURIComponent(ref)}/360`)).data;
}
