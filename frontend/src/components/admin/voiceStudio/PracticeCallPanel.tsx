import React from 'react';
import { Link } from 'react-router-dom';
import BrowserCallButton from './BrowserCallButton';
import TestCallButton, { type CallableVersion } from './TestCallButton';

/**
 * "Test your agent" by voice: talk to the agent's LIVE version in the browser (microphone) or have it ring the
 * authorized test phone. Both reuse the audited Test Lab buttons, so every server limit still applies (full admin,
 * test mode, the test-number lock, 3 attempts per run, 180 seconds a call, the budget). This panel only explains.
 */
export type CallMode = 'browser' | 'phone';

export const TRY_SAYING = ['Is this a real person?', 'What are your hours?', 'How much does it cost?', 'Do you take Apple Pay?', 'Can I talk to a real person?', "I'd like to book an appointment."];

const STEPS: Record<CallMode, { title: string; steps: string[] }> = {
  browser: {
    title: 'Talk to the agent through your computer',
    steps: ['Click "Talk in browser" and allow the microphone when the browser asks.', 'Wait for the greeting, then talk as the caller.', 'Click "Hang up" when you are done.'],
  },
  phone: {
    title: 'Have the agent call your phone',
    steps: ['Click "Call my phone", then confirm.', 'Answer the authorized test phone (the number set on the server for tests) and talk as the caller.', 'Hang up when you are done.'],
  },
};

interface Props { version: CallableVersion; mode: CallMode }

export default function PracticeCallPanel({ version, mode }: Props): React.ReactElement {
  const s = STEPS[mode];
  return (
    <div className="border rounded p-3" data-testid={`practice-call-${mode}`}>
      <p className="fw-semibold mb-2">{s.title}</p>
      <ol className="small mb-3 ps-3">{s.steps.map((x) => <li key={x}>{x}</li>)}</ol>
      <div className="mb-3">
        {mode === 'browser'
          ? <BrowserCallButton version={version} />
          : <TestCallButton version={version} label="Call my phone" confirmLabel="Ring the test phone now" />}
      </div>
      <p className="small mb-1"><span className="fw-semibold">Things to try:</span> {TRY_SAYING.join(' · ')}</p>
      <p className="small text-muted mb-0">
        Up to 3 test calls per run, 3 minutes each. A test call does not send the after-call email; only a call into the agent&apos;s own
        number does. The transcript appears in <Link to="/admin/voice-studio/calls">Call Explorer</Link>.
      </p>
    </div>
  );
}
