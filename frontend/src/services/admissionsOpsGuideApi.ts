import api from '../utils/api';

/**
 * Guide mode (AO9.1). Mirrors backend routes/admin/admissionsOpsGuideRoutes.ts. The stream is opened with fetch so the
 * admin Bearer token travels in a header (EventSource cannot send one, and a token in a URL ends up in logs). It
 * reconnects on its own, sending Last-Event-ID so nothing is missed or repeated; the wait between tries grows to 30
 * seconds at most and resets on a good connection. A 401 or 403 ends it: retrying cannot sign anyone back in.
 */
export type GuideEvent =
  | { type: 'navigate'; screen: string; params: Record<string, string> }
  | { type: 'annotate'; screen: string; target: string; note: string }
  | { type: 'mode'; mode: 'answer' | 'guide'; reason: string }
  | { type: 'agent'; enabled: boolean };
export interface ModeState { mode: 'answer' | 'guide'; run: number; set_by: string | null; updated_at: string | null; enabled: boolean; may_raise: boolean }

const BASE = '/api/admin/admissions-ops/agent';
export async function getMode(): Promise<ModeState> { return (await api.get<ModeState>(`${BASE}/mode`)).data; }
export async function setMode(person: string, mode: 'answer' | 'guide'): Promise<{ mode: string; run: number }> { return (await api.put<{ mode: string; run: number }>(`${BASE}/mode`, { person, mode })).data; }
export async function stopAgent(): Promise<{ mode: string; run: number }> { return (await api.post<{ mode: string; run: number }>(`${BASE}/stop`)).data; }
export async function setAgentEnabled(enabled: boolean): Promise<{ enabled: boolean }> { return (await api.put<{ enabled: boolean }>(`${BASE}/enabled`, { enabled })).data; }

/** Split a growing SSE text buffer into complete events; returns them and whatever is left over. */
export function parseSse(buffer: string): { events: Array<{ id: number | null; data: string }>; rest: string } {
  const parts = buffer.replace(/\r\n/g, '\n').split('\n\n');
  const rest = parts.pop() ?? '';
  const events: Array<{ id: number | null; data: string }> = [];
  for (const block of parts) {
    let id: number | null = null; const data: string[] = [];
    for (const line of block.split('\n')) {
      if (line.startsWith('id:')) id = Number(line.slice(3).trim());
      else if (line.startsWith('data:')) data.push(line.slice(5).trim());
    }
    if (data.length) events.push({ id, data: data.join('\n') });
  }
  return { events, rest };
}

export const backoff = (attempt: number) => Math.min(30_000, 1_000 * 2 ** Math.max(0, attempt));

/** Open the stream; call the returned function to close it for good. */
export function openGuideStream(onEvent: (e: GuideEvent) => void, onState: (s: 'open' | 'retrying' | 'off') => void, fetchImpl: typeof fetch = fetch): () => void {
  let closed = false; let lastId: number | null = null; let attempt = 0; let ctrl: AbortController | null = null; let timer: ReturnType<typeof setTimeout> | null = null;
  const run = async () => {
    if (closed) return;
    ctrl = new AbortController();
    try {
      const token = localStorage.getItem('admin_token');
      const res = await fetchImpl(`${api.defaults.baseURL ?? ''}${BASE}/stream`, { signal: ctrl.signal, headers: { Accept: 'text/event-stream',
        ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(lastId !== null ? { 'Last-Event-ID': String(lastId) } : {}) } });
      // Signed out or no longer allowed: retrying cannot help, so the stream ends and says so.
      if (res.status === 401 || res.status === 403) { closed = true; onState('off'); return; }
      if (!res.ok || !res.body) throw new Error(`stream ${res.status}`);
      attempt = 0; onState('open');
      const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        const parsed = parseSse(buf + dec.decode(value, { stream: true }));
        buf = parsed.rest;
        for (const ev of parsed.events) { if (ev.id !== null) lastId = ev.id; try { onEvent(JSON.parse(ev.data) as GuideEvent); } catch { /* a malformed event is skipped; the stream goes on */ } }
      }
    } catch { /* closed by us, or the network: retried below */ }
    if (closed) return;
    onState('retrying');
    timer = setTimeout(run, backoff(attempt++));
  };
  void run();
  return () => { closed = true; ctrl?.abort(); if (timer) clearTimeout(timer); };
}
