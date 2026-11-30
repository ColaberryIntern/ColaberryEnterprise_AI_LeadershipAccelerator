import React, { useEffect, useState } from 'react';
import { StatusBadge } from '../../../components/admin/shell';
import { day, errorOf, type Message } from './clientTypes';

/** Subject and body, editable until sent. Moved in EP1.3; the send button is its own component (50-line rule). */

function SendButton({ label, ready, onSend }: { label: string; ready: boolean; onSend: () => Promise<void> }): React.ReactElement {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const send = async () => {
    setBusy(true);
    setError('');
    try {
      await onSend();
    } catch (e) {
      setError(errorOf(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      {error ? <div className="alert alert-danger py-1 px-2 small" role="alert">{error}</div> : null}
      <button type="button" className="btn btn-primary btn-sm" disabled={busy || !ready} onClick={send}>
        {busy ? 'Sending...' : label}
      </button>
    </>
  );
}

export default function MessageEditor(props: {
  label: string;
  message: Message;
  sendLabel: string;
  note?: React.ReactNode;
  onSend: (subject: string, body: string) => Promise<void>;
}): React.ReactElement {
  const { message } = props;
  const [subject, setSubject] = useState(message.subject || '');
  const [body, setBody] = useState(message.body || '');
  useEffect(() => {
    setSubject(message.subject || '');
    setBody(message.body || '');
  }, [message.subject, message.body]);
  const sent = Boolean(message.sentAt);
  const id = props.label.toLowerCase().replace(/[^a-z]+/g, '-');
  return (
    <div className="mb-3" data-testid={`editor-${id}`}>
      {props.note}
      <label className="form-label small fw-semibold" htmlFor={`${id}-subject`}>Subject</label>
      <input id={`${id}-subject`} className="form-control form-control-sm mb-2" value={subject} disabled={sent} onChange={(e) => setSubject(e.target.value)} />
      <label className="form-label small fw-semibold" htmlFor={`${id}-body`}>Message (plain text; your signature is added)</label>
      <textarea id={`${id}-body`} className="form-control form-control-sm mb-2" rows={10} value={body} disabled={sent} onChange={(e) => setBody(e.target.value)} />
      {sent ? (
        <StatusBadge label={`Sent ${day(message.sentAt)}`} tone="success" />
      ) : (
        <SendButton label={props.sendLabel} ready={Boolean(subject.trim() && body.trim())} onSend={() => props.onSend(subject, body)} />
      )}
    </div>
  );
}
