import api from '../utils/api';

/** Same-night handoff status for one class (WL9.4). Status only, never transcript text. */
export interface HandoffView {
  enabled: boolean;
  handoff: null | {
    status: 'waiting' | 'posting' | 'sent' | 'failed';
    videoMode: 'attached' | 'link' | null;
    attempts: number;
    todoUrl: string | null;
    lastError: string | null;
    sentAt: string | null;
    updatedAt: string;
  };
}

export async function getHandoff(sessionId: string): Promise<HandoffView> {
  const { data } = await api.get(`/api/admin/live/sessions/${sessionId}/handoff`);
  return data;
}
