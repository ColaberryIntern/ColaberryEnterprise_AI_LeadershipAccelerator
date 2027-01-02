import React, { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { SectionCard } from '../shell';
import {
  finishPractice, listAgents, practiceTurn, statusOf, studioErrorMessage,
  type AgentCard, type PracticeLine, type PracticeToolUse,
} from '../../../services/voiceStudioApi';

/**
 * Practice chat: type as the caller and the agent's PUBLISHED version answers the way it would on its phone
 * line (same script, knowledge, call rules and model). Under each answer: what it looked up, and any action it
 * would have taken (never run here). "End practice" shows the post-call email the call would send, unsent.
 * Phone-line (Engine A) agents only. Nothing is stored; a reload starts over. ?agent=<profile id> preselects.
 */
type Turn = PracticeLine & { tools?: PracticeToolUse[]; failed?: boolean; blockedPrices?: number };
type Email = { to: string; subject: string; text: string } | null;

const found = (result: string): string => {
  const titles = [...result.matchAll(/^- ([^:\n]{1,80}):/gm)].map((m) => m[1]);
  return titles.length ? `found ${titles.join(', ')}` : /No approved answer/.test(result) ? 'found nothing' : 'done';
};

export default function PracticeChat(): React.ReactElement {
  const [params] = useSearchParams();
  const [agents, setAgents] = useState<AgentCard[] | null>(null);
  const [agentId, setAgentId] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  const [header, setHeader] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [email, setEmail] = useState<Email | undefined>(undefined);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    Promise.resolve().then(() => listAgents()).then((all) => {
      const ok = (all ?? []).filter((a) => a.active && a.active.engine === 'conversation_relay');
      setAgents(ok);
      const want = params.get('agent');
      setAgentId((cur) => cur || (want && ok.some((a) => a.profile.id === want) ? want : ok[0]?.profile.id ?? ''));
    }).catch(() => setAgents([]));
  }, [params]);
  useEffect(() => { end.current?.scrollIntoView?.({ block: 'nearest' }); }, [turns, email]);

  const fail = (e: unknown, fallback: string) => setError(statusOf(e) === 403 ? 'Practice needs a full administrator.' : studioErrorMessage(e, fallback));
  const lines = (ts: Turn[]): PracticeLine[] => ts.filter((t) => !t.failed).map(({ role, text: x }) => ({ role, text: x }));

  const start = async () => {
    setBusy(true); setError(null); setEmail(undefined); setTurns([]);
    try {
      const r = await practiceTurn(agentId, []);
      setHeader(`${r.agent}, live version ${r.version}`);
      setTurns([{ role: 'agent', text: r.reply }]);
    } catch (e) { setHeader(null); fail(e, 'The practice chat could not start.'); } finally { setBusy(false); }
  };
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    const said = text.trim();
    if (!said) return;
    const next: Turn[] = [...turns, { role: 'caller', text: said }];
    setTurns(next); setText(''); setBusy(true); setError(null);
    try {
      // The greeting is the first agent line; the server adds it itself, so it is not sent back.
      const r = await practiceTurn(agentId, lines(next).slice(1));
      // A failed answer leaves the conversation with its question, so the next turn does not send two caller lines.
      setTurns([...turns, { role: 'caller', text: said, failed: !r.ok }, { role: 'agent', text: r.reply, tools: r.tools, failed: !r.ok, blockedPrices: r.blockedPrices }]);
    } catch (err) { fail(err, 'The agent did not answer. Send it again.'); setTurns(turns); setText(said); } finally { setBusy(false); }
  };
  const finish = async () => {
    setBusy(true); setError(null);
    try { setEmail((await finishPractice(agentId, lines(turns).slice(1))).email); } catch (e) { fail(e, 'The practice could not be finished.'); } finally { setBusy(false); }
  };

  const live = turns.length > 0;
  return (
    <SectionCard title="Practice chat" icon="chat-3-line" subtitle="Type as the caller. The agent answers the way it would on its phone line, with its knowledge. Nothing is sent or stored.">
      {agents === null ? <p className="small text-muted mb-0">Loading agents...</p> : agents.length === 0 ? (
        <p className="small text-muted mb-0" data-testid="practice-none">No phone-line agent has a published version to practice with.</p>
      ) : (
        <>
          <div className="d-flex flex-wrap gap-2 align-items-end mb-2">
            <div className="flex-grow-1">
              <label className="form-label small fw-semibold" htmlFor="practice-agent">Agent</label>
              <select id="practice-agent" className="form-select form-select-sm" value={agentId} disabled={busy} onChange={(e) => { setAgentId(e.target.value); setTurns([]); setHeader(null); setEmail(undefined); }}>
                {agents.map((a) => <option key={a.profile.id} value={a.profile.id}>{a.profile.name} (live version {a.active!.version})</option>)}
              </select>
            </div>
            <button type="button" className="btn btn-sm btn-primary" disabled={busy || !agentId} onClick={() => { void start(); }}>{live ? 'Start over' : 'Start practice'}</button>
            {live && <button type="button" className="btn btn-sm btn-outline-secondary" disabled={busy || turns.length < 2} onClick={() => { void finish(); }}>End practice</button>}
          </div>
          {header && <p className="small text-muted mb-2" data-testid="practice-header">Talking to {header}. Actions such as a transfer are shown, never run.</p>}
          {live && (
            <div className="border rounded p-2 mb-2 bg-light" style={{ maxHeight: 420, overflowY: 'auto' }} data-testid="practice-log" aria-label="Practice conversation" role="log" aria-live="polite">
              {turns.map((t, i) => (
                <div key={i} className={`d-flex mb-2 ${t.role === 'caller' ? 'justify-content-end' : ''}`}>
                  <div className={`rounded px-2 py-1 small ${t.role === 'caller' ? 'bg-primary text-white' : t.failed ? 'bg-warning-subtle' : 'bg-white border'}`} style={{ maxWidth: '80%' }}>
                    <span className="visually-hidden">{t.role === 'caller' ? 'You: ' : 'Agent: '}</span>{t.text}
                    {t.tools && t.tools.length > 0 && (
                      <ul className="list-unstyled mb-0 mt-1 text-muted" data-testid="practice-tools">
                        {t.tools.map((u, j) => (
                          <li key={j}>
                            <i className={`${u.ran ? 'ri-search-line' : 'ri-forbid-line'} me-1`} aria-hidden="true" />
                            {u.ran ? `Looked up "${u.question ?? u.tool}": ${found(u.result)}` : `Would use ${u.tool} (not run in practice)`}
                          </li>
                        ))}
                      </ul>
                    )}
                    {t.blockedPrices ? (
                      <p className="mb-0 mt-1 text-muted" data-testid="practice-price-blocked">
                        <i className="ri-shield-check-line me-1" aria-hidden="true" />
                        Price check: the agent tried to say a price it had no source for, so the caller hears the safe line instead.
                      </p>
                    ) : null}
                  </div>
                </div>
              ))}
              {busy && <p className="small text-muted mb-0"><span className="spinner-border spinner-border-sm me-1" aria-hidden="true" />The agent is answering...</p>}
              <div ref={end} />
            </div>
          )}
          {live && email === undefined && (
            <form onSubmit={send} aria-label="Say something as the caller" className="d-flex gap-2">
              <label className="visually-hidden" htmlFor="practice-text">What you say as the caller</label>
              <input id="practice-text" className="form-control form-control-sm" maxLength={1000} value={text} disabled={busy} onChange={(e) => setText(e.target.value)} placeholder="How much is an oil change?" />
              <button type="submit" className="btn btn-sm btn-outline-primary" disabled={busy || !text.trim()}>Send</button>
            </form>
          )}
          {email !== undefined && (
            <div className="border rounded p-2 mt-2" data-testid="practice-email">
              {email ? (
                <>
                  <p className="small fw-semibold mb-1">The call would email {email.to} (not sent in practice):</p>
                  <p className="small mb-1"><strong>{email.subject}</strong></p>
                  <pre className="small mb-0 text-wrap" style={{ whiteSpace: 'pre-wrap' }}>{email.text}</pre>
                </>
              ) : <p className="small mb-0">This agent sends no email after a call.</p>}
            </div>
          )}
          <div role="status" aria-live="polite">{error && <p className="small text-danger mt-2 mb-0" data-testid="practice-error">{error}</p>}</div>
        </>
      )}
    </SectionCard>
  );
}
