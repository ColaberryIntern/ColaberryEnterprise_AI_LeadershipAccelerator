import React, { useState } from 'react';
import { startTestCall, statusOf, type AgentVersion } from '../../../services/voiceStudioApi';

/**
 * AB1.3 "Call me with this draft". Dials the authorized test phone with THIS version's greeting, prompt,
 * voice and engine. It dials a real phone, so it takes a second, explicit click. The server keeps every
 * limit: the test-number lock, the daily attempt cap, test mode, and never from CI. This button only asks.
 */
const REASON_TEXT: Record<string, string> = {
  version_not_found: 'this version no longer exists',
  version_retired: 'a retired version cannot be tested',
  version_content_invalid: 'this version does not pass the current checks; save a corrected copy',
  engine_mismatch: 'the engine changed; reload the page',
  no_prompt: 'this version has no prompt of its own to speak',
  version_tests_unavailable: 'this server cannot test agent versions yet',
  duplicate_attempt: 'that attempt was already placed',
};

export function testCallRefusal(err: unknown): string {
  const data = (err as { response?: { data?: { reason?: unknown } } })?.response?.data;
  const reason = typeof data?.reason === 'string' ? data.reason : null;
  if (reason) return REASON_TEXT[reason] ?? reason.replace(/_/g, ' ');
  const s = statusOf(err);
  if (s === 404) return 'test calls are switched off on this server';
  if (s === 403) return 'it needs a full admin, or the daily test limit is reached';
  return 'the server refused it';
}

/** What a test needs of a version: the Agents list passes a full version, Test your agent its live version. */
export type CallableVersion = Pick<AgentVersion, 'id' | 'version' | 'engine' | 'status'>;

interface Props { version: CallableVersion; onStarted?: (callId: string) => void; label?: string; confirmLabel?: string }

export default function TestCallButton({ version, onStarted, label = 'Test call', confirmLabel = 'Call the test phone' }: Props): React.ReactElement | null {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'info' | 'danger'; text: string } | null>(null);
  if (version.status === 'retired') return null;

  const call = async () => {
    setConfirming(false); setBusy(true); setMsg(null);
    try {
      const r = await startTestCall(`lab-v${version.version}-${Date.now().toString(36)}`, version.engine, version.id);
      if (r.callId) { setMsg({ tone: 'info', text: `Calling the test phone with v${version.version}.` }); onStarted?.(r.callId); }
      else setMsg({ tone: 'danger', text: `Not started: ${r.error ?? 'refused'}.` });
    } catch (e) {
      setMsg({ tone: 'danger', text: `Not started: ${testCallRefusal(e)}.` });
    } finally { setBusy(false); }
  };

  return (
    <span className="d-inline-flex flex-wrap gap-1 align-items-center">
      {confirming ? (
        <>
          <button type="button" className="btn btn-sm btn-warning" onClick={() => { void call(); }}>{confirmLabel}</button>
          <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => setConfirming(false)}>Cancel</button>
        </>
      ) : (
        <button type="button" className="btn btn-sm btn-outline-dark" disabled={busy} onClick={() => setConfirming(true)}
          aria-label={`Test call with version ${version.version}`}>{busy ? 'Calling...' : label}</button>
      )}
      <span role="status" aria-live="polite" className={msg ? `small text-${msg.tone}` : 'visually-hidden'}>{msg?.text ?? ''}</span>
    </span>
  );
}
