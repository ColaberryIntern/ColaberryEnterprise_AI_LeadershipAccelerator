import portalApi from '../utils/portalApi';

/**
 * EP2.1 Discovery questions, client side. The company and the person always come from the signed-in session
 * on the server; nothing here sends a company id. Saving is an upsert per question, so a retry is harmless.
 */
export interface DiscoveryQuestion { id: string; text: string; answer: string; updatedAt: string | null }
export interface DiscoverySection {
  id: string;
  title: string;
  assignee: { enrollmentId: string; name: string } | null;
  questions: DiscoveryQuestion[];
  answered: number;
  total: number;
  canEdit: boolean;
}
export interface DiscoveryQuestionnaire { id: string; title: string; status: 'open' | 'closed'; sections: DiscoverySection[] }
export interface DiscoveryScreenData { questionnaires: DiscoveryQuestionnaire[]; people: Array<{ enrollmentId: string; name: string }> }

const Q = '/api/portal/client/questions';

export async function getDiscovery(): Promise<DiscoveryScreenData> {
  const { data } = await portalApi.get<DiscoveryScreenData>(Q);
  return { questionnaires: Array.isArray(data?.questionnaires) ? data.questionnaires : [], people: Array.isArray(data?.people) ? data.people : [] };
}

export async function saveDiscoveryAnswers(sectionId: string, answers: Array<{ questionId: string; answer: string }>): Promise<{ savedAt: string }> {
  const { data } = await portalApi.put<{ saved: number; savedAt: string }>(`${Q}/sections/${encodeURIComponent(sectionId)}/answers`, { answers });
  return { savedAt: data.savedAt };
}

/** Hand a section to a colleague, or back to nobody (null). */
export async function handDiscoverySection(sectionId: string, enrollmentId: string | null): Promise<void> {
  await portalApi.put(`${Q}/sections/${encodeURIComponent(sectionId)}/assignee`, { enrollmentId });
}
