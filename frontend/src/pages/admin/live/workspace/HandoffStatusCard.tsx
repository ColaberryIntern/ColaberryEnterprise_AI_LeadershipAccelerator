import React, { useEffect, useState } from 'react';
import { getHandoff, type HandoffView } from '../../../../services/weeklyLiveHandoffApi';

/**
 * Same-night handoff (WL9.4): did the class video and transcript reach Piyush and Sohail? Read only.
 * The post itself is made by the recording sweep, never from this page.
 */
const centralTime = (iso: string) =>
  new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(iso)) + ' CT';

/** done = green, fail = red, waiting and off = muted (existing workspace.css state classes). */
const STATE_CLASS = { done: 'clw-done', fail: 'clw-todo', todo: 'clw-manual', off: 'clw-manual' } as const;

export function handoffLine(v: HandoffView): { state: 'done' | 'todo' | 'fail' | 'off'; label: string; detail: string } {
  const h = v.handoff;
  if (h?.status === 'sent') {
    return { state: 'done', label: 'Sent to the team', detail: `${h.videoMode === 'link' ? 'Video as a Zoom link' : 'Video attached'}${h.sentAt ? `, posted ${centralTime(h.sentAt)}` : ''}` };
  }
  if (h?.status === 'failed') return { state: 'fail', label: 'Not sent', detail: h.lastError || 'Stopped without a reason recorded.' };
  if (h?.status === 'posting') return { state: 'todo', label: 'Posting now', detail: 'Uploading the video and transcript.' };
  if (!v.enabled) return { state: 'off', label: 'Handoff is off', detail: 'Turn on WEEKLY_LIVE_HANDOFF_ENABLED to post after class.' };
  return { state: 'todo', label: 'Waiting', detail: h?.lastError || 'Posts after class, once Zoom has the recording.' };
}

export default function HandoffStatusCard({ sessionId }: { sessionId: string }): React.ReactElement {
  const [view, setView] = useState<HandoffView | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let live = true;
    getHandoff(sessionId).then((v) => { if (live) setView(v); }).catch(() => { if (live) setError(true); });
    return () => { live = false; };
  }, [sessionId]);

  const line = view ? handoffLine(view) : null;
  return (
    <section aria-labelledby="ws-handoff-h" data-testid="ws-handoff" style={{ marginTop: 20 }}>
      <h2 className="cls-card-title" id="ws-handoff-h">Video to the team</h2>
      {error && <p className="cls-sub" role="alert">Could not load the handoff status.</p>}
      {!error && !line && <p className="cls-sub">Loading...</p>}
      {line && (
        <div role="status">
          <span className={`clw-state ${STATE_CLASS[line.state]}`}>{line.label}</span>
          <p className="cls-sub" style={{ marginTop: 6 }}>{line.detail}</p>
          {view?.handoff?.todoUrl && <a className="cls-link" href={view.handoff.todoUrl} target="_blank" rel="noopener noreferrer">Open the to-do</a>}
        </div>
      )}
    </section>
  );
}
