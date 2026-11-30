import api from '../utils/api';
import type { SystemId } from './admissionsOpsApi';

/**
 * Students, universal search, saved views and the possible-duplicates queue (AO4.1). Mirrors
 * backend/src/routes/admin/admissionsOpsStudentsRoutes.ts and services/admissionsOps/students/studentsSchema.ts.
 * Kept apart from admissionsOpsApi.ts so screens that never touch Students do not depend on it.
 */
export interface StatusCell { value: string; detail: string | null; source: SystemId | null; as_of: string | null }
export interface StudentRow {
  ref: string; name: string; program: string; cohort: string | null; payment_plan: string;
  academic: StatusCell; contract: StatusCell; financial: StatusCell; placement: StatusCell;
  last_contact: { summary: string; at: string; source: SystemId } | null;
  needs_attention: string | null;
  priority: 'high' | 'normal' | 'none';
}
export interface StudentsPayload { sample: boolean; generated_at: string; rows: StudentRow[] }

export type SearchBy = 'auto' | 'name' | 'email' | 'phone' | 'student_id' | 'ghl_contact' | 'tfc_contract';
export interface SearchHit { system: SystemId; system_id: string; display_name: string; email: string | null; phone: string | null; enterprise_ref: string | null }
export interface SearchResult { query: string; by: Exclude<SearchBy, 'auto'>; hits: SearchHit[]; not_connected: SystemId[]; skipped: Array<{ system: SystemId; error_class: string }> }

export interface ViewFilters {
  program?: string; cohort?: string; academic?: string; contract?: string; payment_plan?: string;
  priority?: StudentRow['priority']; attention_only?: boolean;
}
export interface SavedView { id: string; name: string; filters: ViewFilters; updated_at: string }
export interface ReviewItem { id: string; enterprise_ref: string; system: string; system_id: string; reason: string | null; created_at: string }

const BASE = '/api/admin/admissions-ops';

export async function getStudents(): Promise<StudentsPayload> {
  return (await api.get<StudentsPayload>(`${BASE}/students`)).data;
}
export async function searchStudents(q: string, by: SearchBy = 'auto'): Promise<SearchResult> {
  return (await api.get<SearchResult>(`${BASE}/students/search`, { params: { q, by } })).data;
}
export async function listViews(): Promise<SavedView[]> {
  return (await api.get<{ views: SavedView[] }>(`${BASE}/saved-views`)).data.views;
}
export async function saveView(name: string, filters: ViewFilters): Promise<SavedView> {
  return (await api.post<SavedView>(`${BASE}/saved-views`, { name, filters })).data;
}
export async function deleteView(id: string): Promise<void> {
  await api.delete(`${BASE}/saved-views/${encodeURIComponent(id)}`);
}
export async function getReviewQueue(): Promise<ReviewItem[]> {
  return (await api.get<{ items: ReviewItem[] }>(`${BASE}/identity/review`)).data.items;
}
