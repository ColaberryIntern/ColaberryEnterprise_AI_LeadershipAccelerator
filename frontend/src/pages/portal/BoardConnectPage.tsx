import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { PARTICIPANT_TOKEN_KEY } from '../../utils/participantToken';

/**
 * /board/connect — the Tab Board (VS Code extension) sign-in landing.
 *
 * The board opens this page with a one-time `state`. If this browser is signed in (portal or admin), we ask the API for a
 * 90-second, single-use code bound to that state and hand it back to VS Code. The code, never a token, goes in the URL;
 * the board trades it for its own session. Only the REAL sign-in is used (never a "View as" preview), and the API
 * refuses read-only tokens as well. The only place this page sends anyone is the board's own vscode:// address.
 */
export const BOARD_CALLBACK = 'vscode://ali-local.tab-board/auth';
const STATE_RE = /^[0-9a-f]{32,96}$/;

type Phase = { kind: 'working' } | { kind: 'signin' } | { kind: 'done' } | { kind: 'error'; message: string };

async function handoff(token: string, state: string): Promise<{ status: number; code?: string; error?: string }> {
  const res = await fetch('/api/board/session/handoff', {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ state }),
  });
  let body: any = null;
  try { body = await res.json(); } catch { /* not JSON */ }
  return { status: res.status, code: body?.code, error: typeof body?.error === 'string' ? body.error : undefined };
}

export default function BoardConnectPage(): React.ReactElement {
  const [params] = useSearchParams();
  const [phase, setPhase] = useState<Phase>({ kind: 'working' });
  const state = params.get('state') || '';
  const redirect = params.get('redirect') || '';

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!STATE_RE.test(state) || redirect !== BOARD_CALLBACK) {
        setPhase({ kind: 'error', message: 'This link did not come from your Tab Board. Open the board in VS Code and press Sign in again.' });
        return;
      }
      const tokens = [localStorage.getItem(PARTICIPANT_TOKEN_KEY), localStorage.getItem('admin_token')].filter((t): t is string => !!t);
      if (!tokens.length) { setPhase({ kind: 'signin' }); return; }
      try {
        for (const t of tokens) {
          const r = await handoff(t, state);
          if (cancelled) return;
          if (r.status === 200 && r.code) {
            setPhase({ kind: 'done' });
            window.location.assign(`${BOARD_CALLBACK}?state=${encodeURIComponent(state)}&code=${encodeURIComponent(r.code)}`);
            return;
          }
          if (r.status !== 401) { setPhase({ kind: 'error', message: r.error || 'Enterprise could not connect your board just now. Try again in a minute.' }); return; }
        }
        setPhase({ kind: 'signin' }); // every stored sign-in was refused (expired or read-only)
      } catch {
        if (!cancelled) setPhase({ kind: 'error', message: 'Enterprise could not be reached. Check your connection and try again.' });
      }
    })();
    return () => { cancelled = true; };
  }, [state, redirect]);

  return (
    <main className="container py-5" style={{ maxWidth: 560 }}>
      <h1 className="h4 mb-3">Connect your Tab Board</h1>
      {phase.kind === 'working' && <p className="text-muted" role="status">Checking your sign-in…</p>}
      {phase.kind === 'done' && (
        <div className="alert alert-success" role="status">
          Your board is connecting. VS Code may ask to open the link; allow it. You can close this tab.
        </div>
      )}
      {phase.kind === 'signin' && (
        <div className="alert alert-info">
          <p className="mb-2">Sign in to the portal with the email you use for work, then press <strong>Sign in</strong> on your board again.</p>
          <Link className="btn btn-primary btn-sm" to="/portal/login">Sign in to the portal</Link>
        </div>
      )}
      {phase.kind === 'error' && <div className="alert alert-warning" role="alert">{phase.message}</div>}
    </main>
  );
}
