import React, { useState } from 'react';
import type { CompanionState } from '../../services/onboardingApi';

/**
 * Class survey on the check-in page (WL5.6): the whole class answers the open question on screen in
 * 5 words or less. The answer can be changed while answers are open; the screen shows only words and
 * counts, never who wrote them. The server has the final word on every rule; the word count here only
 * saves a round trip.
 */
export const MAX_WORDS = 5;
export const countWords = (s: string): number => s.trim().split(/\s+/).filter(Boolean).length;

type Question = NonNullable<CompanionState['question']>;
interface Props {
  question: Question;
  /** Absent for a signed-in student's companion: the survey is answered on the class check-in page. */
  answer?: (pollKey: string, text: string) => Promise<void>;
}

export default function CheckinSurveyAnswer({ question, answer }: Props): React.ReactElement {
  const [text, setText] = useState(question.my_text || '');
  const [saved, setSaved] = useState<string | null>(question.my_text || null);
  const [state, setState] = useState<'idle' | 'sending' | 'error'>('idle');
  const [message, setMessage] = useState('');
  const closed = !!question.theater && question.theater.state !== 'voting';
  const words = countWords(text);
  const tooLong = words > MAX_WORDS;

  const send = () => {
    if (!answer || closed || !text.trim() || tooLong || state === 'sending') return;
    setState('sending');
    answer(question.key, text.trim())
      .then(() => { setSaved(text.trim()); setState('idle'); setMessage(''); })
      .catch((err: { response?: { data?: { error?: string } } }) => {
        setState('error');
        setMessage(err?.response?.data?.error || 'Your answer did not go through. Try again.');
      });
  };

  return (
    <div className="cbck-controller" data-testid="checkin-survey">
      <p className="cbck-ctl-label">Class survey</p>
      <p className="cbck-q-text">{question.q}</p>
      {!answer ? (
        <p className="cbck-text cbck-text-sub">Answer this one on the class check-in page.</p>
      ) : (
        <>
          <div className="cbck-ask">
            <input
              type="text"
              className="cbck-ask-input"
              placeholder="5 words or less"
              value={text}
              onChange={(e) => { setText(e.target.value); if (state === 'error') setState('idle'); }}
              onKeyDown={(e) => { if (e.key === 'Enter') send(); }}
              maxLength={60}
              disabled={closed}
              aria-label="Your answer, 5 words or less"
              aria-describedby="cbck-survey-help"
              data-testid="checkin-survey-input"
            />
            <button type="button" className="cbck-ask-send" onClick={send} disabled={closed || !text.trim() || tooLong || state === 'sending'} data-testid="checkin-survey-send">
              {state === 'sending' ? 'Sending' : saved ? 'Update' : 'Send'}
            </button>
          </div>
          <p id="cbck-survey-help" className="cbck-text cbck-text-sub" role="status" aria-live="polite" data-testid="checkin-survey-status">
            {closed
              ? (saved ? `Answers are closed. Yours: ${saved}` : 'Answers are closed.')
              : state === 'error' ? message
                : tooLong ? 'Keep it to 5 words or less.'
                  : saved ? `On screen: ${saved}. You can change it.`
                    : `${words} of ${MAX_WORDS} words. Nobody sees who wrote it.`}
          </p>
        </>
      )}
    </div>
  );
}
