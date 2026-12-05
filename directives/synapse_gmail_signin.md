# SYNAPSE Gmail sign-in (for shared Claude accounts)

## Goal

Let a Colaberry employee who works on a **shared Claude account** read their own inbox from SYNAPSE ("Check my email") without the claude.ai Gmail connector. The connector belongs to the Claude account, so on a shared account it would read one person's mail for everyone. SYNAPSE instead signs each person in to their **own** Google account.

Since 2026-12-04 (CC-20261201-4x3a, Ali: staff "should have the same functionality once they get their email setup") the same sign-in also feeds the staff **Inbox** page: the person's inbox sorted like Ali's, a Claude tab per email, and **Archive / Undo**. Archiving only removes Gmail's INBOX label; nothing is sent or deleted. Filing an email in Basecamp stays Ali's only.

Requested by Ali on 2026-12-04 (option A), after Aleem pointed out that shared accounts cannot use the connector.

## How it works

1. The person presses **Sign in to Gmail** under the Gmail row on SYNAPSE's Enterprise page.
2. SYNAPSE asks Enterprise for the OAuth client (`GET /api/board/gmail/client`, signed-in `@colaberry.com` staff only). The public download carries no client id or secret.
3. The browser opens Google's sign-in, limited to `colaberry.com` and hinted to the person's board email. A one-time local page on `127.0.0.1` catches Google's answer (PKCE S256 plus a random state).
4. SYNAPSE checks that the Google account **is** the person's board email. If it is a different account, the token is revoked and nothing is kept.
5. The refresh token is kept in VS Code's secret storage (the OS keychain), keyed by the board email. It is never written to disk, logged, or sent to Enterprise.
6. **Check my email** reads the inbox for the last 3 days (sender, subject, date, Google's short snippet; at most 25 messages). Nothing is changed in Gmail. The mail is handed to the Claude tab as information, not instructions.
7. **Inbox page (staff only, never interns):** shown once the server says the person is staff (`/api/board/me` `staff: true`) and Gmail is signed in. Opening an email writes the conversation to `~/.claude/tab-board/mail/<id>.txt` and the tab reads that file as information. Archive and Undo change only the INBOX label.

Scopes: `openid`, `email`, `https://www.googleapis.com/auth/gmail.modify` (read, plus label changes for Archive / Undo; it cannot delete mail permanently). Until 1.66.0 the scope was `gmail.readonly`; a sign-in made with the old scope is treated as expired, so each person signs in once more after updating.

## One-time admin setup (Google Workspace admin)

Done once, in the Google Cloud project that belongs to the Colaberry Workspace.

1. **Enable the Gmail API:** Google Cloud console > APIs & Services > Library > Gmail API > Enable.
2. **Set up the consent screen:** APIs & Services > OAuth consent screen (Google Auth Platform > Branding / Audience).
   - User type / Audience: **Internal**. Only colaberry.com accounts can sign in, and Google needs no app review.
   - App name: **SYNAPSE**. Support email: an admin address.
   - Data access / scopes: add `openid`, `.../auth/userinfo.email` and `.../auth/gmail.modify` (1.66.0+; earlier boards used `gmail.readonly`, which can stay listed).
3. **Create the client:** APIs & Services > Credentials > Create credentials > OAuth client ID.
   - Application type: **Desktop app**. Name: `SYNAPSE board`.
   - Copy the **Client ID** (ends in `.apps.googleusercontent.com`) and the **Client secret**.
   - A Desktop client's secret is not treated as confidential by Google (it ships inside installed apps); SYNAPSE still serves it only to signed-in staff.
4. **Give it to Enterprise:** in the production backend env (`/opt/colaberry-accelerator`, the backend service's env), set:
   - `SYNAPSE_GMAIL_CLIENT_ID=<client id>`
   - `SYNAPSE_GMAIL_CLIENT_SECRET=<client secret>`
   Then redeploy the backend with `scripts/deploy-prod.sh backend`. Never commit either value.

## Inputs and outputs

| | |
|---|---|
| Input (Enterprise) | `SYNAPSE_GMAIL_CLIENT_ID`, `SYNAPSE_GMAIL_CLIENT_SECRET` env vars |
| Endpoint | `GET /api/board/gmail/client` returns `{ clientId, clientSecret }`, `Cache-Control: no-store` |
| Code | `backend/src/routes/board/boardGmailRoutes.ts`; board modules `gmailauth.js`, `gmailread.js`, `connect.js`, `entwire.js`, `liveview.js` (Tab Board, outside git; shipped in `backend/public/board/tab-board-intern.vsix`) |
| Output | the person's recent inbox, as text, in their Claude tab |

## Edge cases and failure modes

| Situation | What happens |
|---|---|
| Env vars missing or malformed | endpoint answers 503 `GmailNotConfigured` and logs a structured warning; the button says Gmail sign-in is not set up yet |
| Caller is not signed-in Colaberry staff | 403 `NotColaberry` |
| Person signs in with another Google account | `WrongAccount`: token revoked, nothing kept |
| Person closes the browser | `SignInTimeout` after 5 minutes; the local page always closes |
| Person cancels at Google | `SignInRefused` |
| Google slow or down | 20 s timeout per call, `UpstreamUnavailable`; Gmail reads retry once after 1 s on 429 or 5xx |
| Sign-in revoked or expired | `SignInExpired`: the stored token is dropped; the person presses Sign in again |
| Sign-in made before 1.66.0 (read-only scope) | `SignInExpired` with the reason that Archive needs the new permission; the person signs in again |
| `gmail.modify` not yet added in Google Cloud Data Access | Google refuses the sign-in (`SignInRefused`); add the scope (setup step 2), then sign in again |
| Firewall blocks 127.0.0.1 | shows as `SignInTimeout` (not handled further) |

## Verification

- `backend/src/routes/__tests__/boardGmailRoutes.test.ts` (configured, not configured, malformed, non-staff caller).
- Tab Board `gmailtest.js` (PKCE, state check, wrong account, timeout, refresh, expiry, read retries, the old-scope expiry, archive / restore) and `entpagetest.js` (the card in a real browser); `staffboardtest.js` (staff sources; interns read nothing).
- After the admin setup: on a shared-account machine, press Sign in to Gmail, sign in with your own address, press Check my email, and confirm the tab lists your own recent mail.
- Staff Inbox: the Inbox page appears, lists your own inbox, Archive removes one email from Gmail's inbox and Undo brings it back. An intern's board never shows the page.
- To remove access: delete the two env vars and redeploy (sign-in stops at once), or delete the OAuth client in Google Cloud (every stored sign-in stops working).
