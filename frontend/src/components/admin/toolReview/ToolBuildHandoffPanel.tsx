import React, { useState } from 'react';
import { openBuildHandoff, type ToolBuildHandoff } from '../../../services/toolBuildHandoffApi';

/**
 * AF12.24 piece 2 — the control that carries an approved tool request into a build ticket.
 *
 * ## Why this is a button and not something automatic
 *
 * Opening the ticket on approval would mean the approver's click did two things, and the second
 * one creates work in somebody else's queue. `DecisionPanel`'s own header records the same
 * principle for the grant: a console that does two things in one action means nobody separately
 * decided the second. So approving records the decision, and handing off is its own click.
 *
 * ## It never hides itself on a guess
 *
 * The panel renders for every tool request and says what state the request is in, rather than
 * disappearing when the request is not approved yet. An approver who cannot see the control
 * cannot tell whether it is missing, forbidden, or simply not due yet, and that was the whole
 * failure of the AF11.6 scaffold: the endpoint existed and no screen admitted it.
 *
 * ## A Basecamp failure is not a failed handoff
 *
 * When Basecamp refuses, the server still returns the prompt and the three files. This renders
 * them with the failure shown above, so the work survives a third party being down. What it must
 * never do is report that as success.
 */

const BTN = 'btn btn-primary btn-sm';

interface Props {
  requestId: string;
  /** The request's own status. `approved` is the only one that earns a handoff. */
  status: string;
  /** The tool name this screen is showing. Sent back so the server can refuse a changed request. */
  toolName: string | null;
}

function CopyBox({ label, text, testId }: { label: string; text: string; testId: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      // Absent in jsdom and over plain HTTP, so the box is still useful without it.
      await navigator.clipboard?.writeText(text);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }
  return (
    <div className="mb-3">
      <div className="d-flex align-items-center justify-content-between mb-1">
        <span className="small fw-semibold">{label}</span>
        <button type="button" className="btn btn-outline-secondary btn-sm" onClick={copy}>
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre
        data-testid={testId}
        className="small bg-light border rounded p-2 mb-0"
        style={{ maxHeight: 260, overflow: 'auto', whiteSpace: 'pre-wrap' }}
      >
        {text}
      </pre>
    </div>
  );
}

function Delivered({ handoff, alreadyOpen }: { handoff: ToolBuildHandoff; alreadyOpen: boolean }) {
  const { ticket } = handoff;
  return (
    <div data-testid="handoff-delivered">
      {ticket.url && (
        <div className="alert alert-success" role="alert" data-testid="handoff-ticket">
          <div className="fw-semibold">
            {alreadyOpen ? 'A build ticket was already open for this request.' : 'Build ticket opened.'}
          </div>
          <div className="small">
            {alreadyOpen
              ? 'Nothing new was created, so one approval cannot become two tickets.'
              : 'It carries the prompt and all three files, and is assigned with a due date.'}
          </div>
          <a className="small" href={ticket.url} target="_blank" rel="noreferrer">
            {ticket.url}
          </a>
        </div>
      )}

      {ticket.error && (
        <div className="alert alert-warning" role="alert" data-testid="handoff-ticket-problem">
          <div className="fw-semibold">The ticket could not be opened, so nothing is tracking this yet.</div>
          <div className="small">{ticket.error}</div>
          <div className="small">
            The prompt and the files are below and are unaffected. Paste them into Claude Code, or
            try again once Basecamp is back.
          </div>
        </div>
      )}

      <CopyBox label="Paste this into Claude Code" text={handoff.prompt} testId="handoff-prompt" />

      <div className="small fw-semibold mb-1">The three files it has to create</div>
      <ul className="small mb-3" data-testid="handoff-files">
        {[handoff.scaffold.schema, handoff.scaffold.handler, handoff.scaffold.test].map((f) => (
          <li key={f.path}><code>{f.path}</code></li>
        ))}
      </ul>

      <div className="small text-muted">
        The emitted test fails until the handler is written, and that failure is the deliverable.
        Done is not &quot;merged&quot;: it is <code>/api/admin/tools</code> reporting{' '}
        <code>usable: true</code> for this agent, which also needs the grant recorded here.
      </div>
    </div>
  );
}

export default function ToolBuildHandoffPanel({ requestId, status, toolName }: Props) {
  const [result, setResult] = useState<{ handoff: ToolBuildHandoff; alreadyOpen: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');

  if (!toolName) {
    return (
      <div className="text-muted small" data-testid="handoff-no-tool">
        This request carries no tool details, so there is nothing to hand off. Send it back rather
        than deciding it.
      </div>
    );
  }

  if (status !== 'approved') {
    return (
      <div className="text-muted small" data-testid="handoff-not-approved">
        This request is <strong>{status}</strong>. A build ticket is opened once it is approved to
        build, because a scaffold put in front of somebody before the decision is how a build
        starts without an approval.
      </div>
    );
  }

  async function onOpen() {
    setBusy(true);
    setProblem('');
    try {
      const out = await openBuildHandoff(requestId, toolName as string);
      setResult(out);
    } catch (e: unknown) {
      const res = (e as { response?: { data?: { error?: string } } })?.response;
      setProblem(res?.data?.error || (e as Error)?.message || 'Could not open the build handoff.');
    } finally {
      setBusy(false);
    }
  }

  if (result) return <Delivered handoff={result.handoff} alreadyOpen={result.alreadyOpen} />;

  return (
    <div>
      <div className="small text-muted mb-3">
        This opens one Basecamp ticket carrying the scaffold and the prompt to paste into Claude
        Code, assigned and with a due date. Clicking twice cannot open two tickets: the server
        looks for an existing one first.
      </div>

      {problem && (
        <div className="alert alert-danger small" role="alert" data-testid="handoff-problem">
          {problem}
        </div>
      )}

      <button
        type="button"
        className={BTN}
        onClick={onOpen}
        disabled={busy}
        data-testid="handoff-open"
      >
        {busy ? 'Opening the ticket…' : `Open the build ticket for ${toolName}`}
      </button>
    </div>
  );
}
