import React, { useState } from 'react';
import { useToast } from '../../../../components/ui/ToastProvider';
import { answerEscalation, answerQuestion, type LiveStatus } from '../../../../services/weeklyLiveLiveApi';

/**
 * The questions waiting for Ali (WL5.3). Chat escalations (the class assistant could not answer a question
 * asked in the chat) take one of the assistant's options, a typed answer, or Skip; the answer is posted to
 * the class chat as a reply to the public message. Private questions (from the check-in page) take a typed
 * answer, posted under Ali's name with the question and never with who asked, or "Answered out loud".
 */
interface Props { sessionId: string; status: LiveStatus; onAnswered: () => void }

const errorOf = (e: unknown) => {
  const r = (e as { response?: { status?: number; data?: { error?: string } } })?.response;
  return r?.status === 409 ? 'Already answered.' : r?.data?.error || 'That did not post. Try again.';
};

export default function LiveQuestions({ sessionId, status, onAnswered }: Props): React.ReactElement {
  const { showToast } = useToast();
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const run = async (id: string, work: () => Promise<{ posted: boolean }>) => {
    setBusy(id);
    try { const r = await work(); showToast(r.posted ? 'Posted to the class chat' : 'Closed without posting', 'success'); setTyped((t) => ({ ...t, [id]: '' })); }
    catch (e) { showToast(errorOf(e), 'error'); }
    setBusy(null); onAnswered();
  };
  const text = (id: string) => (typed[id] || '').trim();
  const input = (id: string, label: string) => (
    <input className="cls-input" aria-label={label} placeholder="Type an answer" maxLength={500} value={typed[id] || ''} onChange={(e) => setTyped((t) => ({ ...t, [id]: e.target.value }))} />
  );
  const total = status.escalations.length + status.questions.length;

  return (
    <section className="cls-card" aria-labelledby="lv-q-h" data-testid="lv-questions">
      <h2 className="cls-card-title" id="lv-q-h">Questions for you{total ? ` (${total})` : ''}</h2>
      {total === 0 && <p className="cls-empty">No questions waiting. New ones appear here within a few seconds.</p>}
      {status.escalations.map((e) => (
        <div key={e.id} className="clw-q" data-testid={`lv-esc-${e.id}`}>
          <p className="clw-q-text"><b>{e.question}</b><span className="clw-detail">Asked in the chat{e.askedBy ? ` by ${e.askedBy}` : ''}. The answer replies to that message.</span></p>
          <div className="clw-actions">
            {e.options.map((o, k) => <button key={o} type="button" className="cls-btn" disabled={busy === e.id} onClick={() => run(e.id, () => answerEscalation(sessionId, e.id, { choice: k }))}>{o}</button>)}
            <button type="button" className="cls-btn cls-btn-ghost" disabled={busy === e.id} onClick={() => run(e.id, () => answerEscalation(sessionId, e.id, { choice: 'skip' }))}>Skip</button>
          </div>
          <div className="clw-answer">
            {input(e.id, `Your answer to: ${e.question}`)}
            <button type="button" className="cls-btn cls-btn-primary" disabled={busy === e.id || !text(e.id)} onClick={() => run(e.id, () => answerEscalation(sessionId, e.id, { text: text(e.id) }))}>Post</button>
          </div>
        </div>
      ))}
      {status.questions.map((q) => (
        <div key={q.id} className="clw-q" data-testid={`lv-q-${q.id}`}>
          <p className="clw-q-text"><b>{q.content}</b><span className="clw-detail">Private, from {q.askedBy}. Posted with the question, never with who asked.</span></p>
          <div className="clw-answer">
            {input(q.id, `Your answer to: ${q.content}`)}
            <button type="button" className="cls-btn cls-btn-primary" disabled={busy === q.id || !text(q.id)} onClick={() => run(q.id, () => answerQuestion(sessionId, q.id, { text: text(q.id) }))}>Post answer</button>
            <button type="button" className="cls-btn cls-btn-ghost" disabled={busy === q.id} onClick={() => run(q.id, () => answerQuestion(sessionId, q.id, { outLoud: true }))}>Answered out loud</button>
          </div>
        </div>
      ))}
    </section>
  );
}
