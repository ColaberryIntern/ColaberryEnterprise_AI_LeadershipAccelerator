import React, { useState } from 'react';
import { ChromeLink } from '../../../components/publicV2/chrome/chromeParts';
import { checkInvite, EMAIL_MAX } from './inviteCheck';
import type { InviteAnswer } from './inviteCheck';
import { FW_LINKS } from './workspacePreviewData';

/**
 * "Send test invites to your employees" (kit dist/try.html, last section): the two fields, the
 * button, the status line and the licenses link. His markup and classes.
 *
 * A submit answers in place and sends nothing (inviteCheck.ts says why: there is no endpoint an
 * anonymous page may call, and his own page sends nothing either). A valid address is answered
 * with what would happen in a real account; anything else marks the field invalid. The status
 * line breaks anywhere, so a 254-character address cannot widen the page on a phone.
 */

const STATUS_ID = 'inv-status';
const STATUS_STYLE: React.CSSProperties = { overflowWrap: 'anywhere' };

export default function WorkspaceInviteBand({ className }: { readonly className: string }): React.ReactElement {
  const [email, setEmail] = useState('');
  const [team, setTeam] = useState('');
  const [answer, setAnswer] = useState<InviteAnswer | null>(null);
  const invalid = answer?.kind === 'invalid';

  const onSubmit = (e: React.FormEvent<HTMLFormElement>): void => {
    e.preventDefault();
    setAnswer(checkInvite(email));
  };

  return (
    <section className={className}>
      <div className="b-section__inner">
        <div className="c-panel" id="invite">
          <h2 className="c-h2">Send test invites to your employees</h2>
          <p className="c-muted">Send test invites so your team can try it too. Their progress appears on your dashboard as they go. Tag their team so it shows up in your reporting.</p>
          <form className="c-inline" noValidate onSubmit={onSubmit} data-preview-form="">
            <div className="b-field">
              <label htmlFor="inv-email">Teammate&apos;s work email</label>
              <input
                className="b-input" id="inv-email" name="email" type="email" placeholder="teammate@company.com" required
                maxLength={EMAIL_MAX} autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)}
                aria-invalid={invalid || undefined} aria-describedby={answer ? STATUS_ID : undefined}
              />
            </div>
            <div className="b-field">
              <label htmlFor="inv-team">Team / department (optional)</label>
              <input className="b-input" id="inv-team" name="team" type="text" placeholder="e.g. Finance" value={team} onChange={(e) => setTeam(e.target.value)} />
            </div>
            <button className="b-btn" type="submit">Send test invite</button>
          </form>
          <p className="c-fine" role="status" id={STATUS_ID} data-preview-status="" data-state={answer?.kind} style={STATUS_STYLE}>{answer?.message}</p>
          <p className="c-fine"><ChromeLink href={FW_LINKS.pricing}>Activate licenses for instant access</ChromeLink> only when you are ready</p>
        </div>
      </div>
    </section>
  );
}
