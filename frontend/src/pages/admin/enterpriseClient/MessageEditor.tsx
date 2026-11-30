import React, { useEffect, useState } from 'react';
import { StatusBadge } from '../../../components/admin/shell';
import { day, errorOf, type Message } from './clientTypes';

/** Subject and body, editable until sent. */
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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    setSubject(message.subject || '');
    setBody(message.body || '');
  }, [message.subject, message.body]);
  const sent = Boolean(message.sentAt);
  const id = props.label.toLowerCase().replace(/[^a-z]+/g, '-');
  return (
    <div className="mb-3" data-testid={`editor-${id}`}>
      {props.note}
      <label className="form-label small fw-semibold" htmlFor={`${id}-subject`}>
        Subject
      </label>
      <input id={`${id}-subject`} className="form-control form-control-sm mb-2" value={subject} disabled={sent} onChange={(e) => setSubject(e.target.value)} />
      <label className="form-label small fw-semibold" htmlFor={`${id}-body`}>
        Message (plain text; your signature is added)
      </label>
      <textarea id={`${id}-body`} className="form-control form-control-sm mb-2" rows={10} value={body} disabled={sent} onChange={(e) => setBody(e.target.value)} />
      {error ? (
        <div className="alert alert-danger py-1 px-2 small" role="alert">
          {error}
        </div>
      ) : null}
      {sent ? (
        <StatusBadge label={`Sent ${day(message.sentAt)}`} tone="success" />
      ) : (
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={busy || !subject.trim() || !body.trim()}
          onClick={async () => {
            setBusy(true);
            setError('');
            try {
              await props.onSend(subject, body);
            } catch (e) {
              setError(errorOf(e));
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? 'Sending...' : props.sendLabel}
        </button>
      )}
    </div>
  );
}
