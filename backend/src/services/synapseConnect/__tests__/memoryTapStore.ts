import type { Tap, TapRow, TapStore } from '../connectEvents';

/** In-memory connect_events for tests: UNIQUE (session_id, seq) like the table; leadOf maps a session to its lead. */
export function memoryTapStore(leadOf: Record<string, number> = {}, claimed: ReadonlySet<string> = new Set()): TapStore & { rows: Array<TapRow & { session_id: string; correlation_id: string }> } {
  const rows: Array<TapRow & { session_id: string; correlation_id: string }> = [];
  let clock = Date.UTC(2026, 11, 28, 15, 0, 0);
  return {
    rows,
    async count(sessionId) { return rows.filter((r) => r.session_id === sessionId).length; },
    async insert(sessionId, taps: Tap[], correlationId) {
      let n = 0;
      for (const t of taps) {
        if (rows.some((r) => r.session_id === sessionId && r.seq === t.seq)) continue;
        rows.push({ session_id: sessionId, seq: t.seq, name: t.name, target: t.target ?? null, correlation_id: correlationId, created_at: new Date((clock += 1000)) });
        n += 1;
      }
      return n;
    },
    async listForSession(sessionId) {
      return rows.filter((r) => r.session_id === sessionId).sort((a, b) => a.seq - b.seq).map(({ name, target, seq, created_at }) => ({ name, target, seq, created_at }));
    },
    async listForLead(leadId, limit) {
      return rows
        .filter((r) => leadOf[r.session_id] === leadId)
        .sort((a, b) => (a.session_id === b.session_id ? a.seq - b.seq : b.session_id.localeCompare(a.session_id)))
        .slice(0, limit)
        .map(({ session_id, name, target, seq, created_at }) => ({ session_id, session_started: new Date(Date.UTC(2026, 11, 28, 14, 0, 0)), claimed: claimed.has(session_id), name, target, seq, created_at }));
    },
  };
}
