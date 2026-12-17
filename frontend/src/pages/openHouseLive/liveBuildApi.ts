import api from '../../utils/api';

export interface LiveBuildBuild {
  state: 'none' | 'planning' | 'building' | 'ready' | 'failed';
  project_id: string | null;
  command_center_url: string | null;
  demo_url: string | null;
  /** Optional: older backends do not send these. */
  product_demo_url?: string | null;
  walkthrough_video_url?: string | null;
  link_expires_at: string | null;
}

export interface LiveBuildSnapshot {
  phase: 'lobby' | 'voting' | 'review' | 'building';
  current_q: number;
  questions: Array<{ key: string; short: string; question: string; options: string[] }>;
  tallies: number[][];
  winners: number[];
  chosen: number[] | null;
  build: LiveBuildBuild;
  offer_ends_at: string;
}

export type ControlAction = 'start' | 'goto' | 'review' | 'approve' | 'build' | 'reset';

export async function readLiveBuild(sessionId: string): Promise<LiveBuildSnapshot> {
  const { data } = await api.get<LiveBuildSnapshot>(`/api/public/live-build/${sessionId}`);
  return data;
}

export async function voteLiveBuild(sessionId: string, voterId: string, question: number, option: number): Promise<void> {
  await api.post(`/api/public/live-build/${sessionId}/vote`, { voter_id: voterId, question, option });
}

export async function controlLiveBuild(sessionId: string, action: ControlAction, extra: { question?: number; chosen?: number[] } = {}): Promise<LiveBuildSnapshot> {
  const { data } = await api.post<LiveBuildSnapshot>(`/api/admin/live-build/${sessionId}/control`, { action, ...extra });
  return data;
}

/** A stable random voter id for this browser, so a re-vote replaces rather than adds. */
export function voterId(): string {
  const k = 'oh-live-build-voter';
  let v = localStorage.getItem(k);
  if (!v) {
    v = (window.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`).replace(/[^A-Za-z0-9_-]/g, '');
    localStorage.setItem(k, v);
  }
  return v;
}

/** Signed platform links are relative; make them absolute against the API origin. */
export function absolute(url: string | null): string | null {
  if (!url) return null;
  if (/^https?:/i.test(url)) return url;
  return `${process.env.REACT_APP_API_URL || ''}${url}`;
}
