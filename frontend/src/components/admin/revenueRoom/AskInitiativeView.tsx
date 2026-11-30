import React from 'react';

/**
 * R6: ask one initiative a question, and show an answer that can be checked.
 *
 * WHAT THIS PANEL IS FOR
 *
 * Every claim on screen here has to be traceable to a document in this initiative's evidence,
 * because the failure this surface invites is specific and quiet: a fluent paragraph assembled
 * from a language model's background knowledge about workforce funding looks exactly like one
 * assembled from Colaberry's own Basecamp history, and would be acted on the same way. So the
 * citation is not decoration on the answer, it IS the answer's claim to being real, and an
 * answer that arrives without one is never drawn.
 *
 * WHY A REFUSAL IS DRAWN AS A FINDING AND NOT AS AN ERROR
 *
 * Four of the five outcomes are not answers, and they are not failures either. "Nothing is
 * linked to this initiative yet" and "199 documents are linked and none of them mention this"
 * are both facts worth reading, and they send the reader to different actions: declare a
 * container, or accept that the work has not happened. Drawing either as a red error would
 * teach people that asking was a mistake. Only `unavailable` is drawn as a fault, because only
 * `unavailable` is one.
 *
 * PURE ON PURPOSE
 *
 * No fetching, no effects. The suite renders components to static markup, where effects never
 * run and a text input cannot be typed into. So every rule that decides what the reader is
 * told lives in this file as a pure function, where it can be tested directly — rather than in
 * the wrapper, where it could only be tested by driving a browser.
 */

export type AskOutcome =
  | 'answered'
  | 'refused_no_evidence'
  | 'refused_no_match'
  | 'refused_ungrounded'
  | 'unavailable';

export interface Citation {
  n: number;
  linkId: string;
  title: string;
  sourceSystem: string;
  sourceUrl: string | null;
  observedAt: string;
}

export interface AskResult {
  outcome: AskOutcome;
  answer: string | null;
  citations: Citation[];
  linksInScope: number;
  passagesUsed: number;
  model: string | null;
  runtimeMs: number;
  logged: boolean;
}

export interface AskHistoryEntry {
  id: string;
  question: string;
  answer: string | null;
  outcome: AskOutcome;
  citations: Citation[];
  passagesUsed: number;
  askedBy: string;
  createdAt: string;
}

export type Tone = 'good' | 'neutral' | 'bad';

export interface OutcomeCopy {
  /** The short label on the badge. */
  label: string;
  /** What the reader should take from this outcome, in one sentence. */
  meaning: string;
  /** The action that would change this outcome, or null when there is nothing to do. */
  remedy: string | null;
  tone: Tone;
}

/**
 * What each outcome means, and what the reader can do about it.
 *
 * Held here as data rather than scattered through JSX so that the distinctions survive. The
 * whole point of five outcomes instead of "no answer" is that they are different facts with
 * different remedies, and that distinction is only worth having if it reaches the screen.
 */
export function outcomeCopy(outcome: AskOutcome, linksInScope: number): OutcomeCopy {
  switch (outcome) {
    case 'answered':
      return {
        label: 'Answered from evidence',
        meaning: 'Every claim below is drawn from a document linked to this initiative.',
        remedy: null,
        tone: 'good',
      };
    case 'refused_no_evidence':
      return {
        label: 'No evidence linked',
        meaning: 'Nothing is linked to this initiative yet, so there was nothing to answer from.',
        remedy: 'Declare a Basecamp container for this initiative on the evidence ingestion panel.',
        tone: 'neutral',
      };
    case 'refused_no_match':
      return {
        label: 'Not in the evidence',
        meaning: linksInScope > 0
          ? `${linksInScope} linked document${linksInScope === 1 ? '' : 's'}, and none of them answer this.`
          : 'None of the linked evidence answers this.',
        remedy: 'Either the work has not happened yet, or the record of it is not linked here.',
        tone: 'neutral',
      };
    case 'refused_ungrounded':
      return {
        label: 'Answer withheld',
        meaning: 'A draft answer was produced but could not be tied to the evidence, so it was discarded.',
        // Deliberately not "try again". The draft failed a check and showing it with a caveat
        // would be worse than showing nothing: a caveat reads as modesty, the paragraph reads
        // as fact.
        remedy: 'Nothing to do. Asking more precisely may help.',
        tone: 'neutral',
      };
    case 'unavailable':
    default:
      return {
        label: 'Could not be reached',
        meaning: 'The evidence or the model could not be reached, so nothing was learned either way.',
        // The one outcome that is a fault. It must never be read as "no evidence".
        remedy: 'This is not a finding about the evidence. Try again shortly.',
        tone: 'bad',
      };
  }
}

const TONE_COLOR: Record<Tone, string> = {
  good: '#38a169',
  neutral: 'var(--color-text-light, #718096)',
  bad: '#C20E1E',
};

export function OutcomeBadge({ outcome, linksInScope }: { outcome: AskOutcome; linksInScope: number }) {
  const copy = outcomeCopy(outcome, linksInScope);
  return (
    <span
      className="badge"
      data-testid={`ask-outcome-${outcome}`}
      style={{ background: TONE_COLOR[copy.tone], color: '#fff' }}
    >
      {copy.label}
    </span>
  );
}

/**
 * Split an answer into text and citation markers so each `[n]` can carry its source.
 *
 * Exported because the splitting is the part that can be wrong. A marker rendered as plain text
 * is a reference the reader cannot follow, which is the same as no reference at all.
 */
export function splitCitations(answer: string): Array<{ text: string } | { cite: number }> {
  const parts: Array<{ text: string } | { cite: number }> = [];
  let last = 0;
  for (const m of answer.matchAll(/\[(\d{1,2})\]/g)) {
    if (m.index! > last) parts.push({ text: answer.slice(last, m.index) });
    parts.push({ cite: Number(m[1]) });
    last = m.index! + m[0].length;
  }
  if (last < answer.length) parts.push({ text: answer.slice(last) });
  return parts;
}

export function AnswerBody({ answer, citations }: { answer: string; citations: Citation[] }) {
  const byNumber = new Map(citations.map((c) => [c.n, c]));
  return (
    <p className="mb-2" data-testid="ask-answer" style={{ lineHeight: 1.6 }}>
      {splitCitations(answer).map((part, i) => {
        if ('text' in part) return <React.Fragment key={i}>{part.text}</React.Fragment>;
        const c = byNumber.get(part.cite);
        // A marker with no citation behind it is shown as plain text rather than as a link to
        // nowhere. The service refuses such an answer, so this is the second line of defence.
        if (!c) return <React.Fragment key={i}>{`[${part.cite}]`}</React.Fragment>;
        const inner = <sup>{`[${part.cite}]`}</sup>;
        return (
          <React.Fragment key={i}>
            {c.sourceUrl
              ? <a href={c.sourceUrl} target="_blank" rel="noreferrer" title={c.title}>{inner}</a>
              : <span title={c.title}>{inner}</span>}
          </React.Fragment>
        );
      })}
    </p>
  );
}

export function CitationList({ citations }: { citations: Citation[] }) {
  if (citations.length === 0) return null;
  return (
    <ol className="small mb-0 ps-3" data-testid="ask-citations">
      {citations.map((c) => (
        <li key={c.linkId} value={c.n}>
          {c.sourceUrl
            ? <a href={c.sourceUrl} target="_blank" rel="noreferrer">{c.title}</a>
            : <span>{c.title}</span>}
          <span style={{ color: 'var(--color-text-light, #718096)' }}>
            {` — ${c.sourceSystem}, ${c.observedAt.slice(0, 10)}`}
          </span>
        </li>
      ))}
    </ol>
  );
}

/** The result of one ask: the outcome first, then the answer only if there is one. */
export function AskResultCard({ result }: { result: AskResult }) {
  const copy = outcomeCopy(result.outcome, result.linksInScope);
  return (
    <div className="border rounded p-3 mb-3" data-testid="ask-result">
      <div className="d-flex gap-2 align-items-center mb-2">
        <OutcomeBadge outcome={result.outcome} linksInScope={result.linksInScope} />
        <span className="small" style={{ color: 'var(--color-text-light, #718096)' }}>
          {`${result.passagesUsed} of ${result.linksInScope} documents read`}
        </span>
      </div>

      <div className="small mb-2">{copy.meaning}</div>

      {result.outcome === 'answered' && result.answer && (
        <>
          <AnswerBody answer={result.answer} citations={result.citations} />
          <div className="small fw-medium">Sources</div>
          <CitationList citations={result.citations} />
        </>
      )}

      {copy.remedy && (
        <div className="small mt-2" style={{ color: 'var(--color-text-light, #718096)' }}>
          {copy.remedy}
        </div>
      )}

      {!result.logged && (
        // Said out loud rather than swallowed: the question log is how Ali sees what Ram is
        // actually asking, and a log that quietly stopped writing would read as nobody asking.
        <div className="small mt-2" style={{ color: '#C20E1E' }}>
          This question could not be recorded in the log. The answer above still stands.
        </div>
      )}
    </div>
  );
}

/**
 * Recent questions, refusals included.
 *
 * The refusals are the more valuable half: they are a measured list of what this initiative's
 * evidence cannot yet account for, and the only honest input to which container to declare
 * next. Hiding them would make a thin spine look complete in exact proportion to how little it
 * could do.
 */
export function AskHistory({ entries, available }: { entries: AskHistoryEntry[]; available: boolean }) {
  if (!available) {
    return (
      <p className="small mb-0" style={{ color: '#C20E1E' }}>
        The question log could not be read, so this list may be incomplete.
      </p>
    );
  }
  if (entries.length === 0) {
    return (
      <p className="small mb-0" style={{ color: 'var(--color-text-light, #718096)' }}>
        No questions asked of this initiative yet.
      </p>
    );
  }
  return (
    <div className="table-responsive">
      <table className="table table-sm table-hover mb-0" data-testid="ask-history">
        <thead className="table-light">
          <tr>
            <th scope="col">Asked</th>
            <th scope="col">Question</th>
            <th scope="col">Outcome</th>
            <th scope="col">By</th>
          </tr>
        </thead>
        <tbody>
          {entries.map((e) => (
            <tr key={e.id}>
              <td className="small text-nowrap">{e.createdAt.slice(0, 10)}</td>
              <td className="small">{e.question}</td>
              <td><OutcomeBadge outcome={e.outcome} linksInScope={e.passagesUsed} /></td>
              <td className="small">{e.askedBy}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Whether a typed question is worth sending, and why not when it is not.
 *
 * Checked here rather than at the server so the reader is told "ask something with words in
 * it" instead of being shown a refusal, which would read as a statement about the evidence.
 */
export const MAX_QUESTION_CHARS = 400;

export function questionProblem(question: string): string | null {
  const trimmed = question.trim();
  if (trimmed.length === 0) return 'Type a question first.';
  if (!/[\p{L}\p{N}]{2,}/u.test(trimmed)) return 'The question needs at least one word to search for.';
  if (trimmed.length > MAX_QUESTION_CHARS) {
    return `Questions are limited to ${MAX_QUESTION_CHARS} characters; this one is ${trimmed.length}.`;
  }
  return null;
}
