import React, { useEffect, useState } from 'react';
import { getBriefing, type StoredBriefing } from '../../../../services/admissionsOpsBriefingApi';
import { centralTime } from './todayFormat';

/**
 * Your stored morning briefing (AO8.3), under the live one on Today: what was stored for you at the scheduled time, so
 * the morning starts from a fixed list. Not on the list, or not yet time: it says which. Never blocks Today.
 */
export default function ScheduledBriefing(): React.ReactElement | null {
  const [state, setState] = useState<{ briefing: StoredBriefing | null; schedule_time: string } | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => { getBriefing().then(setState).catch(() => setFailed(true)); }, []);
  if (failed || !state) return null;
  if (!state.briefing) return <p className="small mb-0 mt-2" data-testid="scheduled-briefing-none">No stored briefing for you today (the briefing is stored at {state.schedule_time} Central for the people listed in Setup).</p>;
  const b = state.briefing.body;
  return (
    <div className="small mt-2" data-testid="scheduled-briefing">
      <p className="mb-1"><strong>Stored for you at {centralTime(state.briefing.created_at)}:</strong> {b.headline}</p>
      {b.start_with.length > 0 && <ol className="mb-0 ps-3">{b.start_with.map((s) => <li key={s.alert_id}>{s.subject}: {s.reason}</li>)}</ol>}
    </div>
  );
}
