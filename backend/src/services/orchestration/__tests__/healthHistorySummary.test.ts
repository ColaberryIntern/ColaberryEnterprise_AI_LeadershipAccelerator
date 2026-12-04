import { summarizeHealthHistory, GAP_THRESHOLD_MINUTES } from '../healthHistorySummary';

const NOW = new Date('2026-12-03T12:00:00.000Z');
const at = (minAgo: number, status = 'healthy', score: number | null = 90) => ({
  scan_timestamp: new Date(NOW.getTime() - minAgo * 60_000),
  status,
  health_score: score,
});

describe('summarizeHealthHistory', () => {
  it('reports a fresh, gap-free, steady history (happy path)', () => {
    const pts = [20, 15, 10, 5, 2].map((m) => at(m));
    const s = summarizeHealthHistory(pts, NOW, 24);
    expect(s.snapshot_count).toBe(5);
    expect(s.expected_count).toBe(288);
    expect(s.latest_age_minutes).toBe(2);
    expect(s.is_fresh).toBe(true);
    expect(s.gaps).toEqual([]);
    expect(s.current_status).toBe('healthy');
    expect(s.status_since).toBe(at(20).scan_timestamp.toISOString());
    expect(s.status_since_is_window_start).toBe(true);
  });

  it('finds when the status last changed', () => {
    const pts = [at(30, 'healthy'), at(25, 'healthy'), at(20, 'degraded'), at(15, 'critical'), at(10, 'critical'), at(5, 'critical')];
    const s = summarizeHealthHistory(pts, NOW, 24);
    expect(s.current_status).toBe('critical');
    expect(s.status_since).toBe(at(15).scan_timestamp.toISOString());
    expect(s.status_since_is_window_start).toBe(false);
  });

  it('flags a gap between snapshots longer than two intervals', () => {
    const s = summarizeHealthHistory([at(60), at(55), at(20), at(15), at(1)], NOW, 24);
    expect(s.gaps).toHaveLength(2);
    expect(s.gaps[0].minutes).toBe(35);
    expect(s.gaps[0].from).toBe(at(55).scan_timestamp.toISOString());
  });

  it('treats one late run as jitter, not a gap (boundary)', () => {
    // Exactly GAP_THRESHOLD_MINUTES apart is not a gap; one minute more is.
    const exact = summarizeHealthHistory([at(GAP_THRESHOLD_MINUTES + 1), at(1)], NOW, 24);
    expect(exact.gaps).toEqual([]);
    const over = summarizeHealthHistory([at(GAP_THRESHOLD_MINUTES + 2), at(1)], NOW, 24);
    expect(over.gaps).toHaveLength(1);
  });

  it('marks a stale latest snapshot and counts the silence since as a gap', () => {
    const s = summarizeHealthHistory([at(40), at(35)], NOW, 24);
    expect(s.is_fresh).toBe(false);
    expect(s.latest_age_minutes).toBe(35);
    expect(s.gaps.at(-1)).toEqual({ from: at(35).scan_timestamp.toISOString(), to: NOW.toISOString(), minutes: 35 });
  });

  it('is not fresh at exactly five minutes old (boundary: "under 5 minutes")', () => {
    expect(summarizeHealthHistory([at(5)], NOW, 24).is_fresh).toBe(false);
    expect(summarizeHealthHistory([at(4)], NOW, 24).is_fresh).toBe(true);
  });

  it('returns an explicit empty summary for no data (failure path)', () => {
    const s = summarizeHealthHistory([], NOW, 24);
    expect(s).toMatchObject({ snapshot_count: 0, latest_at: null, is_fresh: false, current_status: null, gaps: [] });
  });

  it('drops invalid timestamps and ignores input order', () => {
    const pts = [at(2), { scan_timestamp: 'not-a-date', status: 'critical', health_score: 0 }, at(7)];
    const s = summarizeHealthHistory(pts, NOW, 24);
    expect(s.snapshot_count).toBe(2);
    expect(s.current_status).toBe('healthy');
  });

  it('is deterministic: the same input twice gives the same output', () => {
    const pts = [at(30, 'degraded'), at(12, 'healthy'), at(3, 'healthy')];
    expect(summarizeHealthHistory(pts, NOW, 24)).toEqual(summarizeHealthHistory(pts, NOW, 24));
  });
});
