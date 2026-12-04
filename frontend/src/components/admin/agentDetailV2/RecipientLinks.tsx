import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { getViewAsUrl } from '../../../services/adminOrgApi';
import { recipientPersonPath } from './recipientRef';

/**
 * Two ways to look at the person a queued message is addressed to, without leaving the
 * review.
 *
 * Ali, 2026-12-04: "I would like to have a link to their 360 profile and have a link
 * where I can open up another read only tab of their account."
 *
 * ── THE ACCOUNT VIEW IS READ-ONLY, AND THAT IS ENFORCED BY THE SERVER ──────────
 *
 * It opens the existing `/portal/view-as`, whose token is minted fresh per click by
 * `GET /api/admin/accelerator/enrollments/:id/view-as-token`. The token carries
 * `read_only: true` and `impersonated_by: <admin email>`, and `participantAuth.ts`
 * refuses every non-GET in that session with a 403. So this observes an account; it
 * cannot act as one, and the action is attributable.
 *
 * The URL is NEVER built here. It is minted on click and the token lives in the URL
 * hash, so a client-side construction would either be wrong or would mean a second way
 * to mint an impersonation token. One audited way in is the point.
 *
 * ── WHY A NEW TAB, AND WHY THAT IS SAFE FOR THE REVIEWER ───────────────────────
 *
 * `window.open` with `noopener`, matching the five admin screens that already do this.
 * The participant session is tab-scoped `sessionStorage` under its own key, so viewing
 * someone's account does NOT log the admin out or disturb this review in the tab they
 * came from - which matters here, because they are mid-decision on a real send.
 *
 * ── AN ABSENT LINK IS INFORMATION ──────────────────────────────────────────────
 *
 * Most Explorers are leads who never enrolled, so there is often no account to open.
 * That renders as a plain muted sentence rather than a disabled button, because a
 * disabled control invites a reviewer to go hunting for the permission that would
 * enable it, and there is none to find.
 */

export interface RecipientLinksProps {
  recipientRef: string;
  /** Resolved by the server, null when this recipient has no enrollment. */
  enrollmentId: string | null;
}

export default function RecipientLinks({ recipientRef, enrollmentId }: RecipientLinksProps): React.ReactElement {
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const profile = recipientPersonPath(recipientRef);

  const openAccount = async (): Promise<void> => {
    setOpening(true);
    setError(null);
    try {
      const url = await getViewAsUrl(enrollmentId as string);
      // A null url would otherwise open a tab at the string "null", which reads as a
      // broken portal rather than as a failed mint.
      if (!url) { setError('No read-only link came back for this account.'); return; }
      window.open(url, '_blank', 'noopener,noreferrer');
    } catch (e) {
      const msg = (e as { response?: { data?: { error?: string } } })?.response?.data?.error;
      setError(msg ?? 'Could not open the read-only view.');
    } finally {
      setOpening(false);
    }
  };

  return (
    <div className="mt-1">
      <div className="d-flex flex-wrap align-items-center gap-2">
        {profile ? (
          <Link className="btn btn-outline-secondary btn-sm" to={profile}>
            Open 360 profile
          </Link>
        ) : (
          <span className="small text-muted">No 360 profile for this kind of recipient.</span>
        )}

        {enrollmentId ? (
          <button
            type="button"
            className="btn btn-outline-secondary btn-sm"
            onClick={() => { void openAccount(); }}
            disabled={opening}
          >
            {opening ? 'Opening...' : 'Open their account (read-only)'}
          </button>
        ) : (
          <span className="small text-muted">No portal account to open.</span>
        )}
      </div>

      {enrollmentId && (
        <div className="small text-muted mt-1">
          Opens in a new tab. Read-only is enforced by the server, and your admin session here is
          not affected.
        </div>
      )}

      {error && <div className="small text-danger mt-1">{error}</div>}
    </div>
  );
}
