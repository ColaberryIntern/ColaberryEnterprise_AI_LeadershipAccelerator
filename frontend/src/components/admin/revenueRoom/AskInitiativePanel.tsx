import React, { useCallback, useEffect, useState } from 'react';
import api from '../../../utils/api';
import {
  AskHistory,
  AskHistoryEntry,
  AskResult,
  AskResultCard,
  MAX_QUESTION_CHARS,
  questionProblem,
} from './AskInitiativeView';

/**
 * R6: the ask box on a Revenue Room drill-down.
 *
 * All of the judgment lives in `AskInitiativeView`, which is pure. This file does the impure
 * things: hold the typed question, post it, and read the log.
 *
 * WHY THE INITIATIVE IS A PROP AND NOT LOOKED UP HERE
 *
 * The drill-down already knows which `(initiativeType, initiativeKey)` pair it is showing,
 * because it renders that pair's evidence timeline. Resolving a card to an initiative a second
 * time in this file would be a second copy of a mapping `revenueRoomDrilldown.ts` already owns,
 * and the two would eventually disagree — at which point this panel would answer questions about
 * a different initiative than the page around it is describing, convincingly.
 *
 * WHY A REFUSAL IS NOT AN ERROR STATE
 *
 * The endpoint returns 200 with a typed outcome when the evidence does not support an answer.
 * `error` here is reserved for the request genuinely failing, so a refusal renders as a result
 * card rather than a red banner. Four of the five outcomes are findings, not faults.
 */

const BASE = '/api/admin/commercialization/initiative-ask';

export interface AskInitiativePanelProps {
  initiativeType: string;
  initiativeKey: string;
  /** For the heading, so the reader can see which initiative they are asking. */
  initiativeLabel?: string;
}

export default function AskInitiativePanel({
  initiativeType,
  initiativeKey,
  initiativeLabel,
}: AskInitiativePanelProps) {
  const [question, setQuestion] = useState('');
  const [result, setResult] = useState<AskResult | null>(null);
  const [history, setHistory] = useState<{ available: boolean; entries: AskHistoryEntry[] }>({
    available: true,
    entries: [],
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadHistory = useCallback(async () => {
    try {
      const res = await api.get(BASE + '/history', { params: { initiativeType, initiativeKey } });
      const data = res.data?.data;
      setHistory({
        available: data?.available !== false,
        entries: Array.isArray(data?.entries) ? data.entries : [],
      });
    } catch {
      // The log is not the feature. Failing to read it must not stop anyone asking, so this
      // reports an unreadable log and leaves the box usable.
      setHistory({ available: false, entries: [] });
    }
  }, [initiativeType, initiativeKey]);

  useEffect(() => { void loadHistory(); }, [loadHistory]);

  const problem = questionProblem(question);

  const submit = useCallback(async () => {
    if (questionProblem(question)) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.post(BASE, {
        initiativeType,
        initiativeKey,
        question: question.trim(),
      });
      setResult(res.data?.data ?? null);
      await loadHistory();
    } catch (err: any) {
      setError(err?.response?.data?.error || 'The question could not be sent.');
    } finally {
      setBusy(false);
    }
  }, [question, initiativeType, initiativeKey, loadHistory]);

  return (
    <div className="card border-0 shadow-sm mb-4" data-testid="ask-initiative-panel">
      <div className="card-header bg-white fw-semibold">
        {initiativeLabel ? `Ask: ${initiativeLabel}` : 'Ask this initiative'}
      </div>
      <div className="card-body">
        <p className="small" style={{ color: 'var(--color-text-light, #718096)' }}>
          Answers are drawn only from the documents linked to this initiative, and every claim
          carries the source it came from. When the evidence does not answer the question, it
          says so instead of guessing.
        </p>

        <div className="mb-2">
          <label className="form-label small fw-medium" htmlFor="r6-question">Question</label>
          <textarea
            id="r6-question"
            className="form-control form-control-sm"
            rows={2}
            maxLength={MAX_QUESTION_CHARS}
            value={question}
            disabled={busy}
            placeholder="What has actually happened on this initiative since October?"
            onChange={(e) => setQuestion(e.target.value)}
          />
          <div className="form-text">
            {problem && question.trim().length > 0
              ? problem
              : `${question.trim().length} of ${MAX_QUESTION_CHARS} characters.`}
          </div>
        </div>

        <div className="d-flex gap-2 align-items-center mb-3">
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={busy || Boolean(problem)}
            onClick={submit}
          >
            {busy ? 'Reading the evidence...' : 'Ask'}
          </button>
          {result && (
            <span className="small" style={{ color: 'var(--color-text-light, #718096)' }}>
              {`Answered in ${(result.runtimeMs / 1000).toFixed(1)}s`}
              {result.model ? ` using ${result.model}` : ''}
            </span>
          )}
        </div>

        {error && <div className="alert alert-warning" role="alert">{error}</div>}

        {result && <AskResultCard result={result} />}

        <h6 className="fw-semibold">Recent questions</h6>
        <p className="small" style={{ color: 'var(--color-text-light, #718096)' }}>
          Including the ones the evidence could not answer, which are the clearest list of what
          this initiative is not yet able to show.
        </p>
        <AskHistory entries={history.entries} available={history.available} />
      </div>
    </div>
  );
}
