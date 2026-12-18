/**
 * Open House live build. Public and embeddable.
 *   /open-house/live/:sessionId               the audience votes on their phones
 *   /open-house/live/:sessionId?view=screen   the presenter screen (embedded in the deck); controls
 *                                              appear only for a signed-in admin
 *   ...?view=screen&show=video|product-demo|command-center
 *                                              ONE built surface, full frame, for its own deck slide:
 *                                              a waiting card until it exists, then the surface itself
 * The room answers the ten guided-outline questions, the presenter approves, and the platform builds a
 * real Command Center and Demo. Polls every 2 s; no "Sharpen it" step.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { ControlAction, LiveBuildSnapshot, absolute, controlLiveBuild, readLiveBuild, voteLiveBuild, voterId } from './liveBuildApi';
import { SurfaceKey, parseSurface, surfaceView } from './liveBuildSurface';

const RED = '#e8212e';
const INK = '#191919';
const MUTED = '#5f6670';

function Bar({ label, n, total, win, onClick, active }: { label: string; n: number; total: number; win: boolean; onClick?: () => void; active?: boolean }) {
  const pct = total ? Math.round((n / total) * 100) : 0;
  return (
    <button
      type="button" onClick={onClick} disabled={!onClick}
      style={{ display: 'block', width: '100%', textAlign: 'left', border: `2px solid ${active ? RED : win ? '#067647' : '#dde1e7'}`, borderRadius: 12, padding: 0, marginBottom: 10, background: '#fff', cursor: onClick ? 'pointer' : 'default', overflow: 'hidden', position: 'relative' }}
    >
      <div style={{ position: 'absolute', inset: 0, width: `${pct}%`, background: win ? '#e7f6ee' : '#f1f3f6', transition: 'width .4s' }} />
      <div style={{ position: 'relative', display: 'flex', justifyContent: 'space-between', gap: 12, padding: '14px 16px', fontSize: 18, color: INK }}>
        <span>{label}</span>
        <span style={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{n} · {pct}%</span>
      </div>
    </button>
  );
}

/** One surface filling the frame. The iframe keeps its src across polls (React keeps the element), so it never reloads mid-demo. */
function SurfaceFrame({ snap, show, error }: { snap: LiveBuildSnapshot | null; show: SurfaceKey; error: string }) {
  const view = snap ? surfaceView(snap.build, show) : { kind: 'waiting' as const, headline: error || 'Connecting to the live build...', detail: '' };
  if (view.kind === 'ready') {
    const src = absolute(view.url) as string;
    return <iframe title={`Live build ${show}`} src={src} style={{ position: 'fixed', inset: 0, width: '100%', height: '100%', border: 0, background: '#fff' }} allow="autoplay; fullscreen" allowFullScreen />;
  }
  return (
    <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#fff', color: INK, fontFamily: '"Segoe UI", system-ui, Arial, sans-serif', padding: 32, textAlign: 'center' }}>
      <div style={{ maxWidth: 760 }}>
        <div style={{ color: RED, fontWeight: 800, letterSpacing: 2, fontSize: 14 }}>{view.kind === 'failed' ? 'LIVE BUILD' : 'LIVE · BUILDING NOW'}</div>
        {view.kind === 'waiting' && <div className="spinner-border" role="status" aria-label="Building" style={{ color: RED, width: 48, height: 48, margin: '22px auto' }} />}
        <h1 style={{ fontSize: 34, fontWeight: 800, margin: '10px 0' }}>{view.headline}</h1>
        {view.detail && <p style={{ fontSize: 20, color: MUTED }}>{view.detail}</p>}
      </div>
    </div>
  );
}

export default function OpenHouseLiveBuildPage() {
  const { sessionId = '' } = useParams();
  const [params] = useSearchParams();
  const screen = params.get('view') === 'screen';
  const show = screen ? parseSurface(params.get('show')) : null;
  const isAdmin = screen && !!localStorage.getItem('admin_token');
  const [snap, setSnap] = useState<LiveBuildSnapshot | null>(null);
  const [error, setError] = useState('');
  const [myVotes, setMyVotes] = useState<Record<number, number>>({});
  const [override, setOverride] = useState<Record<number, number>>({});
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setSnap(await readLiveBuild(sessionId)); setError(''); } catch { setError('Reconnecting...'); }
  }, [sessionId]);

  useEffect(() => { load(); const t = window.setInterval(load, 2000); return () => window.clearInterval(t); }, [load]);

  const control = async (action: ControlAction, extra: { question?: number; chosen?: number[] } = {}) => {
    setBusy(true);
    try { setSnap(await controlLiveBuild(sessionId, action, extra)); setError(''); }
    catch (e: any) { setError(e?.response?.data?.error || 'That did not work. Try again.'); }
    finally { setBusy(false); }
  };

  const vote = async (q: number, o: number) => {
    setMyVotes((v) => ({ ...v, [q]: o }));
    try { await voteLiveBuild(sessionId, voterId(), q, o); load(); } catch { setError('Your vote did not go through. Tap again.'); }
  };

  if (show) return <SurfaceFrame snap={snap} show={show} error={error} />;
  if (!snap) return <div style={{ padding: 40, fontSize: 18, color: MUTED }}>{error || 'Loading the live build...'}</div>;

  const q = snap.questions[snap.current_q];
  const tally = snap.tallies[snap.current_q] || [0, 0, 0, 0];
  const total = tally.reduce((a, b) => a + b, 0);
  const chosenFor = (i: number) => override[i] ?? snap.chosen?.[i] ?? snap.winners[i];
  const voteUrl = `${window.location.origin}/open-house/live/${sessionId}`;
  const btn = (label: string, onClick: () => void, primary = false) => (
    <button type="button" disabled={busy} onClick={onClick} className={`btn ${primary ? 'btn-danger' : 'btn-outline-secondary'} btn-lg me-2 mb-2`}>{label}</button>
  );

  return (
    <div style={{ minHeight: '100vh', background: '#fff', color: INK, fontFamily: '"Segoe UI", system-ui, Arial, sans-serif' }}>
      <div style={{ maxWidth: screen ? 1200 : 640, margin: '0 auto', padding: screen ? '28px 32px' : '18px 16px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12, marginBottom: 18 }}>
          <div>
            <div style={{ color: RED, fontWeight: 800, letterSpacing: 2, fontSize: 13 }}>LIVE · THE ROOM BUILDS IT</div>
            <h1 style={{ fontSize: screen ? 40 : 26, fontWeight: 800, margin: '4px 0 0' }}>Let&apos;s build a business, together.</h1>
          </div>
          {/* No offer countdown on this page (removed 2026-12-04): the presenter deck owns the offer moment. */}
        </div>
        {error && <div className="alert alert-warning py-2">{error}</div>}

        {snap.phase === 'lobby' && !screen && (
          <div style={{ display: 'flex', gap: 32, alignItems: 'center', flexWrap: 'wrap' }}>
            {screen && <img src={`/api/public/live-build/${sessionId}/qr.svg`} alt="QR code to vote" width={260} height={260} />}
            <div style={{ fontSize: screen ? 26 : 18 }}>
              <p>You answer ten questions. The room&apos;s choice wins. Then the platform builds it, live.</p>
              {screen && snap.tallies.some((t) => t.some((n) => n > 0)) && (
                <p style={{ fontWeight: 700, color: '#067647' }}>
                  The room has voted on {snap.tallies.filter((t) => t.some((n) => n > 0)).length} of {snap.questions.length} questions.
                </p>
              )}
              {screen && <p style={{ fontWeight: 700 }}>Scan to vote, or go to <span style={{ color: RED }}>{voteUrl.replace(/^https?:\/\//, '')}</span></p>}
              {!screen && <p style={{ color: MUTED }}>Keep this page open. The first question appears here in a moment.</p>}
            </div>
          </div>
        )}

        {snap.phase === 'voting' && q && (
          <div>
            <div style={{ color: MUTED, fontWeight: 600 }}>Question {snap.current_q + 1} of {snap.questions.length} · {q.short}</div>
            <h2 style={{ fontSize: screen ? 34 : 22, fontWeight: 700, margin: '6px 0 18px' }}>{q.question}</h2>
            {q.options.map((o, i) => (
              <Bar key={i} label={o} n={screen ? tally[i] : 0} total={screen ? total : 0} win={screen && total > 0 && snap.winners[snap.current_q] === i}
                active={!screen && myVotes[snap.current_q] === i} onClick={screen ? undefined : () => vote(snap.current_q, i)} />
            ))}
            {!screen && myVotes[snap.current_q] !== undefined && <p style={{ color: '#067647', fontWeight: 600 }}>Vote counted. You can change it until the next question.</p>}
            {screen && <p style={{ color: MUTED, fontSize: 18 }}>{total} vote{total === 1 ? '' : 's'} · vote at {voteUrl.replace(/^https?:\/\//, '')}</p>}
          </div>
        )}

        {(snap.phase === 'review' || snap.phase === 'building' || (screen && snap.phase === 'lobby')) && (
          <div>
            <h2 style={{ fontSize: screen ? 30 : 22, fontWeight: 700 }}>{snap.phase === 'building' ? 'What we built' : "The room's answers"}</h2>
            <table className="table" style={{ fontSize: screen ? 17 : 15 }}>
              <tbody>
                {snap.questions.map((qq, i) => (
                  <tr key={qq.key}>
                    <td style={{ color: MUTED, width: '24%' }}>{i + 1}. {qq.short}</td>
                    <td>
                      {isAdmin && snap.phase !== 'building' && snap.phase !== 'voting' ? (
                        <select className="form-select" value={chosenFor(i)} onChange={(e) => setOverride((o) => ({ ...o, [i]: Number(e.target.value) }))}>
                          {qq.options.map((o, k) => <option key={k} value={k}>{o} ({snap.tallies[i][k]} votes)</option>)}
                        </select>
                      ) : qq.options[chosenFor(i)]}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {snap.build.state !== 'none' && (
          <div style={{ marginTop: 18 }}>
            {snap.build.state === 'planning' && <p style={{ fontSize: 20 }}>Writing the build plan from your answers...</p>}
            {snap.build.state === 'building' && <p style={{ fontSize: 20 }}>Building the Command Center, the Product Demo and the Video...</p>}
            {snap.build.state === 'failed' && <p style={{ fontSize: 20, color: RED }}>The build stopped. The team will finish it and share the link after the session.</p>}
            {snap.build.state === 'ready' && (
              <div>
                <div className="mb-3">
                  {absolute(snap.build.command_center_url) && <a className="btn btn-danger btn-lg me-2" href={absolute(snap.build.command_center_url) as string} target="_blank" rel="noreferrer">Open the Command Center</a>}
                  {absolute(snap.build.demo_url) && <a className="btn btn-outline-danger btn-lg" href={absolute(snap.build.demo_url) as string} target="_blank" rel="noreferrer">Open the Demo</a>}
                </div>
                {screen && absolute(snap.build.demo_url) && (
                  <iframe title="Live build demo" src={absolute(snap.build.demo_url) as string} style={{ width: '100%', height: 560, border: '1px solid #dde1e7', borderRadius: 12 }} />
                )}
              </div>
            )}
          </div>
        )}

        {isAdmin && (
          <div style={{ marginTop: 24, paddingTop: 16, borderTop: '1px dashed #dde1e7' }}>
            {snap.phase === 'voting' && snap.current_q > 0 && btn('Back', () => control('goto', { question: snap.current_q - 1 }))}
            {snap.phase === 'voting' && snap.current_q < snap.questions.length - 1 && btn('Next question', () => control('goto', { question: snap.current_q + 1 }), true)}
            {snap.phase === 'voting' && snap.current_q === snap.questions.length - 1 && btn('Show the answers', () => control('review'), true)}
            {(snap.phase === 'review' || snap.phase === 'lobby') && btn('Approve and build', async () => {
              const chosen = snap.questions.map((_, i) => chosenFor(i));
              await control('approve', { chosen });
              await control('build');
            }, true)}
            
            {btn('Reset (rehearsal)', () => { if (window.confirm('Clear every vote and start over?')) control('reset'); })}
          </div>
        )}
      </div>
    </div>
  );
}
