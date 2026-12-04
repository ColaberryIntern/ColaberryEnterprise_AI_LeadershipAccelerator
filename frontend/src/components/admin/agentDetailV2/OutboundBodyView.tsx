import React, { useState } from 'react';

/**
 * The message being approved, shown either as it will look or as the bytes that will leave.
 *
 * ## WHY THIS RENDERS THE BODY AT ALL
 *
 * This file's parent used to show `body` only as source in a `<pre>`, on the reasoning that the
 * review has to be of the exact bytes, and that content an agent composed should not become live
 * markup inside the admin app. The second half of that is still right and is still enforced here.
 * The first half turned out to cost more than it bought: Ali, 2026-12-04, reviewing five real
 * Explorer emails, "I need a format that shows me what it will actually look like." A reviewer
 * who cannot see the message cannot judge the message, and approving unread HTML is not a
 * stricter review than approving a rendered one. It is a less informed one.
 *
 * ## HOW THE SECOND HALF IS STILL HONOURED
 *
 * The body is NOT injected with `dangerouslySetInnerHTML`, which would make agent-composed markup
 * part of this document, able to read the admin DOM and inherit its styles. It goes into an iframe
 * with `sandbox=""` and no `src`, which is the maximally restricted form: no scripts, no
 * same-origin access, no forms, no top-level navigation, no popups. Nothing inside the frame can
 * reach this page, this session, or anything else. `srcDoc` carries the bytes verbatim, so what is
 * drawn is the message rather than a sanitised rewrite of it.
 *
 * Links are therefore inert in the preview, which is said on screen rather than left to surprise
 * someone. The source view remains one click away and the body hash stays visible in both, so the
 * bytes review that was always possible is still possible.
 */

export interface OutboundBodyViewProps {
  /** The exact bytes that would be sent. */
  body: string;
  /** The hash the server re-checks before transmitting. */
  bodyHash: string;
  /** Email bodies are HTML and worth rendering; anything else is shown as text only. */
  channel: string;
}

type Mode = 'preview' | 'source';

export default function OutboundBodyView({ body, bodyHash, channel }: OutboundBodyViewProps): React.ReactElement {
  // A non-email channel (SMS, a webhook payload) has no meaningful rendering, so it opens on the
  // bytes and the toggle is not offered. Defaulting those to "preview" would show a blank frame.
  const renderable = String(channel || '').toLowerCase() === 'email';
  const [mode, setMode] = useState<Mode>(renderable ? 'preview' : 'source');

  return (
    <div className="mb-3">
      <div className="d-flex align-items-center gap-2 flex-wrap mb-2">
        {renderable && (
          <div className="btn-group btn-group-sm" role="group" aria-label="How to show the message">
            <button
              type="button"
              className={`btn ${mode === 'preview' ? 'btn-primary' : 'btn-outline-secondary'}`}
              aria-pressed={mode === 'preview'}
              onClick={() => setMode('preview')}
            >
              As they will see it
            </button>
            <button
              type="button"
              className={`btn ${mode === 'source' ? 'btn-primary' : 'btn-outline-secondary'}`}
              aria-pressed={mode === 'source'}
              onClick={() => setMode('source')}
            >
              Exact bytes
            </button>
          </div>
        )}
        <span className="small text-muted">
          The server re-checks the bytes against this hash before transmitting and refuses if
          anything changed.
          <span className="font-monospace ms-1">{bodyHash.slice(0, 16)}</span>
        </span>
      </div>

      {mode === 'preview' ? (
        <>
          <iframe
            title="The message as the recipient will see it"
            srcDoc={body}
            sandbox=""
            className="border rounded w-100"
            style={{ height: '32rem', background: '#ffffff' }}
          />
          <p className="small text-muted mt-1 mb-0">
            Rendered in a sandbox with scripts and navigation switched off, so links here are
            inert. Switch to <strong>Exact bytes</strong> to read the source that will be sent.
          </p>
        </>
      ) : (
        <pre
          className="border rounded p-3 small mb-0"
          style={{ maxHeight: '32rem', overflow: 'auto', whiteSpace: 'pre-wrap', background: 'var(--color-bg-alt)' }}
        >
          {body}
        </pre>
      )}
    </div>
  );
}
