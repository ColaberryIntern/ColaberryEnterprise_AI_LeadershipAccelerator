import React from 'react';
import { StatusBadge } from '../../../../components/admin/shell';
import type { ComposerAction, ConfirmationSummary } from '../../../../services/contentComposerApi';
import { formatCentral } from '../centralTime';
import { canScheduleWith, confirmLadder, type ConfirmStep } from './confirmSteps';

/**
 * The final confirmation (spec 8.1 step 10). Pure: renders exactly what the server built.
 *
 * Every field the spec names has its own labelled block - brand, accounts, time, copy, assets,
 * links, approval status - so the test can find
 * each by its label and assert its VALUE. A block is never omitted when empty; it says what
 * is missing ("No tracked links", "No assets attached"), because an operator skimming a
 * confirmation reads absence as "nothing to worry about" and that is the one thing a missing
 * link or asset is not.
 *
 * TIME IS CENTRAL ONLY (Ali, 2026-09-18). The spec asked for the brand's local time beside UTC;
 * the operators work in Central and a UTC cell was one more clock to misread. It is rendered from
 * the instant (`schedule.utc`), not from the server's brand-local reading, so a brand configured
 * in another zone still shows Central here.
 *
 * The action buttons are enabled by the server's readiness verdict, and the reasons for any
 * refusal are printed next to them. A disabled button with no reason is a support ticket.
 */

export interface ComposerConfirmationProps {
  summary: ConfirmationSummary;
  busy: boolean;
  onAction: (action: ComposerAction) => void;
  /**
   * Go to the step that clears the current blocker.
   *
   * The ladder says "Press Validate under Channels" - which was fine when all five sections were
   * one scrolling page, and became a dead end the moment the step rail made Channels a separate
   * screen. Reported 2026-10-02: "I can't publish or schedule or send for approval." The buttons
   * were correctly disabled and the reason was correctly displayed; there was simply no way to
   * act on it from where the operator was standing.
   */
  onGoToStep?: (step: 'setup' | 'channels' | 'preview') => void;
  /**
   * A future time typed in the box but not saved with "Set time", as a Central label. Schedule
   * sends it with the action, so Schedule is enabled by it (2026-12-22, see confirmSteps).
   */
  pendingTimeLabel?: string | null;
  /** Asks before posting immediately while a future time is chosen. Injected for tests. */
  confirmPublishNow?: (message: string) => boolean;
}

/**
 * Where the post stands, at the top, before any detail.
 *
 * The seven blocks below this are reference material - what will go out, to whom, when. The
 * question an operator actually arrives with is "why can I not click anything?", and that used
 * to be answered last and in grey.
 */
/** Which step a blocked rung is cleared on. The ladder names the action; this is where it lives. */
const CLEARED_ON: Partial<Record<ConfirmStep['key'], { step: 'setup' | 'channels' | 'preview'; label: string }>> = {
  validate: { step: 'channels', label: 'Go to Channels and validate' },
};

function Ladder({ steps, onGoToStep }: { steps: ConfirmStep[]; onGoToStep?: ComposerConfirmationProps['onGoToStep'] }) {
  const mark = (state: ConfirmStep['state']) =>
    state === 'done' ? '✓' : state === 'current' ? '→' : '·';
  const tone = (state: ConfirmStep['state']) =>
    state === 'done' ? 'text-success' : state === 'current' ? 'text-warning-emphasis fw-semibold' : 'text-muted';
  return (
    <ol className="list-unstyled mb-3" data-testid="confirm-ladder">
      {steps.map((st) => (
        <li key={st.key} className="d-flex gap-2 mb-1" data-testid={`confirm-step-${st.key}`} data-state={st.state}>
          <span className={tone(st.state)} aria-hidden="true">{mark(st.state)}</span>
          <span>
            <span className={tone(st.state)}>{st.label}</span>
            {st.detail && <span className="small text-muted ms-2">{st.detail}</span>}
            {/* The way out, beside the reason. A blocker an operator cannot act on from where
                they are reading it is just an explanation of being stuck. */}
            {st.state === 'current' && onGoToStep && CLEARED_ON[st.key] && (
              <button
                type="button"
                className="btn btn-sm btn-outline-primary ms-2 py-0"
                data-testid={`confirm-goto-${st.key}`}
                onClick={() => onGoToStep(CLEARED_ON[st.key]!.step)}
              >
                {CLEARED_ON[st.key]!.label}
              </button>
            )}
          </span>
        </li>
      ))}
    </ol>
  );
}

function Field({ label, children, testId }: { label: string; children: React.ReactNode; testId: string }) {
  return (
    <div className="mb-3" data-testid={testId}>
      <div className="text-uppercase small fw-semibold text-muted mb-1">{label}</div>
      <div>{children}</div>
    </div>
  );
}

function approvalTone(label: ConfirmationSummary['approval']['label']): 'success' | 'warning' | 'danger' | 'neutral' {
  if (label === 'Approved') return 'success';
  if (label === 'Awaiting review') return 'warning';
  if (label === 'Rejected' || label === 'Changes requested' || label === 'Approval invalidated by a later edit') return 'danger';
  return 'neutral';
}

export default function ComposerConfirmation({
  summary, busy, onAction, onGoToStep, pendingTimeLabel = null, confirmPublishNow = (m) => window.confirm(m),
}: ComposerConfirmationProps) {
  const { brand, campaign, accounts, schedule, copy, assets, links, linkGaps, approval, validation, readiness } = summary;
  const poll = summary.item.poll;
  const pending = Boolean(pendingTimeLabel);
  const ladder = confirmLadder(summary, pending);
  const scheduleEnabled = canScheduleWith(readiness, pending);
  // The time this post is meant for, if it is still ahead: the typed one wins over the saved one.
  const futureLabel = pendingTimeLabel
    ?? (schedule && Date.parse(schedule.utc) > Date.now() ? formatCentral(schedule.utc) : null);
  const publishNow = () => {
    if (futureLabel && !confirmPublishNow(`This posts RIGHT NOW, not at ${futureLabel}. To post at that time, press Schedule instead.\n\nPost now?`)) return;
    onAction('publish_now');
  };

  return (
    <div className="composer-confirmation">
      {/* The answer to "why can I not click anything?" goes FIRST. Everything below is
          reference material for a decision this tells you whether you can yet make. */}
      <div className="border rounded p-3 mb-3 bg-light" data-testid="confirm-status">
        <div className="fw-semibold mb-2" data-testid="confirm-headline">{ladder.headline}</div>
        <Ladder steps={ladder.steps} onGoToStep={onGoToStep} />
        {ladder.nextAction && (
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={busy}
            onClick={() => onAction(ladder.nextAction!)}
            data-testid="confirm-next-action"
          >
            {ladder.nextLabel}
          </button>
        )}
        {ladder.blockers.length > 0 && (
          // Not muted, and not last. These are the sentences that explain the dead buttons.
          <ul className="small text-warning-emphasis mb-0 mt-2" data-testid="confirm-blockers">
            {ladder.blockers.filter((r) => !(pending && r.startsWith('Set a time'))).map((r) => <li key={r}>{r}</li>)}
          </ul>
        )}
      </div>

      <details data-testid="confirm-details">
        <summary className="small text-muted mb-3" style={{ cursor: 'pointer' }}>
          What will go out, to whom, and when
        </summary>
      <Field label="Brand" testId="confirm-brand">
        {brand ? (
          <>
            <strong>{brand.name}</strong>
            <span className="text-muted ms-2 small">
              {brand.timezone}{brand.timezoneSource === 'default' ? ' (platform default - the brand has no timezone set)' : ''}
            </span>
          </>
        ) : <span className="text-danger">No brand. The item cannot be published without one.</span>}
        {campaign && <div className="small text-muted">Campaign: {campaign.name}{campaign.slug ? ` (${campaign.slug})` : ' - no UTM slug'}</div>}
      </Field>

      <Field label="Accounts" testId="confirm-accounts">
        {accounts.length === 0 ? <span className="text-danger">No channels selected.</span> : (
          <ul className="list-unstyled mb-0">
            {accounts.map((a) => (
              <li key={a.provider} className="d-flex align-items-center gap-2 mb-1" data-testid={`confirm-account-${a.provider}`}>
                <span>{a.displayName}</span>
                <StatusBadge label={a.mode === 'direct' ? 'Direct publish' : 'Handoff required'} tone={a.mode === 'direct' ? 'success' : 'warning'} />
                {a.account
                  ? <span className="small text-muted" data-testid={`confirm-account-name-${a.provider}`}>Account: {a.account.displayName}{a.account.handle ? ` (${a.account.handle})` : ''}</span>
                  : <span className={`small ${a.mode === 'direct' ? 'text-danger' : 'text-muted'}`} data-testid={`confirm-account-name-${a.provider}`}>{a.mode === 'direct' ? 'Account: none connected - connect one on the Brands page' : 'Account: not needed (handoff)'}</span>}
                {a.reasons.length > 0 && <span className="small text-muted">- {a.reasons[0]}</span>}
              </li>
            ))}
          </ul>
        )}
      </Field>

      <Field label="Time (Central)" testId="confirm-time">
        {schedule
          ? <strong data-testid="confirm-time-central">{formatCentral(schedule.utc) ?? 'Unreadable time - set it again'}</strong>
          : <span>No time set - this will publish now or stay a draft, depending on the action.</span>}
      </Field>

      <Field label="Copy" testId="confirm-copy">
        {copy.length === 0 ? <span className="text-danger">No variants generated.</span> : copy.map((c) => (
          <div key={c.provider} className="border rounded p-2 mb-2" data-testid={`confirm-copy-${c.provider}`}>
            <div className="d-flex align-items-center gap-2 small text-muted mb-1">
              <span>{accounts.find((a) => a.provider === c.provider)?.displayName ?? c.provider}</span>
              <span>{c.chars} chars</span>
              <StatusBadge label={c.source === 'edited' ? 'Edited by hand' : 'Generated'} tone={c.source === 'edited' ? 'info' : 'neutral'} />
              {c.stale && <StatusBadge label="Stale - canonical changed since this edit" tone="warning" />}
            </div>
            <div style={{ whiteSpace: 'pre-wrap' }}>{c.text}</div>
          </div>
        ))}
      </Field>

      {poll && (
        <Field label="Poll" testId="confirm-poll">
          <div>{poll.question}</div>
          <ol className="mb-1">{poll.options.map((o, i) => <li key={i}>{o}</li>)}</ol>
          <span className="text-muted small">Voting open {poll.durationDays} day{poll.durationDays === 1 ? '' : 's'}.</span>
        </Field>
      )}

      <Field label="Assets" testId="confirm-assets">
        {assets.length === 0 ? <span>No assets attached.</span> : (
          <ul className="mb-0">
            {assets.map((a) => (
              <li key={a.id}>
                {a.filename ?? a.id} <span className="text-muted small">({a.mimeType})</span>
                {a.altText ? <span className="text-muted small"> - alt: {a.altText}</span> : <span className="text-warning small"> - no alt text</span>}
              </li>
            ))}
          </ul>
        )}
      </Field>

      <Field label="Links" testId="confirm-links">
        {links.length === 0 ? <span className="text-warning">No tracked links. Clicks on this post will not be attributed.</span> : (
          <ul className="mb-1">
            {links.map((l) => (
              <li key={l.provider} data-testid={`confirm-link-${l.provider}`}>
                <code>{l.shortUrl}</code> <span className="text-muted small">→ {l.finalUrl}</span>
              </li>
            ))}
          </ul>
        )}
        {linkGaps.length > 0 && links.length > 0 && (
          <div className="small text-warning">No link for: {linkGaps.join(', ')}</div>
        )}
      </Field>

      <Field label="Approval status" testId="confirm-approval">
        <StatusBadge label={approval.label} tone={approvalTone(approval.label)} />
        {approval.request?.decided_by && <span className="small text-muted ms-2">by {approval.request.decided_by}</span>}
        <span className="small text-muted ms-2">Item status: {approval.itemStatus.replace(/_/g, ' ')}</span>
      </Field>

      <Field label="Validation" testId="confirm-validation">
        {!validation.ran ? <span className="text-warning">Not run for this revision.</span>
          : validation.ok ? <span className="text-success">Passed on every platform.</span>
            : (
              <ul className="mb-0 text-danger">
                {validation.blockers.map((b, i) => <li key={`${b.provider}-${b.field}-${i}`}>{b.message}</li>)}
              </ul>
            )}
      </Field>

      </details>

      {/* The full set stays available - the ladder names the ONE to press, but an operator
          who knows what they want should not have to follow a wizard to get there. */}
      <div className="d-flex flex-wrap gap-2 align-items-center mt-3" data-testid="confirm-actions">
        <button type="button" className="btn btn-outline-secondary btn-sm" disabled={busy || !readiness.canSaveDraft} onClick={() => onAction('save_draft')}>Save draft</button>
        <button type="button" className="btn btn-outline-primary btn-sm" disabled={busy || !readiness.canSendForApproval} onClick={() => onAction('send_for_approval')}>Send for approval</button>
        <button type="button" className="btn btn-primary btn-sm" disabled={busy || !scheduleEnabled} onClick={() => onAction('schedule')}>Schedule</button>
        {/* The label is the server's, from the registry's per-account decision: "Publish now"
            only when every account publishes directly, "Create handoff packages" when none
            does. Spec 8.2: never a fake Publish button. */}
        <button type="button" className="btn btn-danger btn-sm" disabled={busy || !readiness.canPublishNow} onClick={publishNow}>{readiness.publishLabel}</button>
      </div>

    </div>
  );
}
