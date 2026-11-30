import api from '../utils/api';

/** Knowledge (AO5.4). Mirrors backend routes/admin/admissionsOpsKnowledgeRoutes.ts. Its own module so screens and
 *  tests that mock admissionsOpsApi are not affected. */
export type KnowledgeKind = 'policy' | 'procedure' | 'decision' | 'template';
export type KnowledgeStatus = 'draft' | 'under_review' | 'approved' | 'retired';
export interface KnowledgeDoc {
  doc_key: string; title: string; kind: KnowledgeKind | string; area: string; channel: string | null;
  current: { version: number; effective_on: string } | null; latest: { version: number; status: KnowledgeStatus | string; effective_on: string };
}
export interface Finding { id: string; enterprise_ref: string; subject_label: string; conclusion: string; open_questions: string[]; created_by: string; created_at: string }
export interface KnowledgeOverview { today: string; documents: KnowledgeDoc[]; findings: Finding[] }
export interface Version { doc_key: string; kind: string; title: string; area: string; version: number; effective_on: string; status: string; body: string; channel: string | null; created_by: string }
export interface DocumentInput { doc_key?: string; kind: KnowledgeKind; title: string; area: string; effective_on: string; status: KnowledgeStatus; body: string; channel?: string }
export type SearchResult = { known: true; matches: Array<{ doc_key: string; title: string; version: number; effective_on: string; excerpt: string }> } | { known: false; answer: 'not known' };

const BASE = '/api/admin/admissions-ops';
export async function getKnowledge(): Promise<KnowledgeOverview> { return (await api.get<KnowledgeOverview>(`${BASE}/knowledge`)).data; }
export async function getVersions(docKey: string): Promise<Version[]> {
  return (await api.get<{ versions: Version[] }>(`${BASE}/knowledge/${encodeURIComponent(docKey)}/versions`)).data.versions;
}
export async function addDocument(input: DocumentInput): Promise<Version> { return (await api.post<Version>(`${BASE}/knowledge`, input)).data; }
export async function searchKnowledge(q: string): Promise<SearchResult> { return (await api.get<SearchResult>(`${BASE}/knowledge/search`, { params: { q } })).data; }
