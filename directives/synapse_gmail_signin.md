# SYNAPSE Gmail sign-in (for shared Claude accounts)

## Goal

Let a Colaberry employee who works on a **shared Claude account** read their own inbox from SYNAPSE ("Check my email") without the claude.ai Gmail connector. The connector belongs to the Claude account, so on a shared account it would read one person's mail for everyone. SYNAPSE instead signs each person in to their **own** Google account, read only.

Requested by Ali on 2026-12-04 (option A), after Aleem pointed out that shared accounts cannot use the connector.

## How it works

1. The person presses **Sign in to Gmail** under the Gmail row on SYNAPSE's Enterprise page.
2. SYNAPSE asks Enterprise for the OAuth client (`GET /api/board/gmail/client`, signed-in `@colaberry.com` staff only). The public download carries no client id or secret.
3. The browser opens Google's sign-in, limited to `colaberry.com` and hinted to the person's board email. A one-time local page on `127.0.0.1` catches Google's answer (PKCE S256 plus a random state).
4. SYNAPSE checks that the Google account **is** the person's board email. If it is a different account, the token is revoked and nothing is kept.
5. The refresh token is kept in VS Code's secret storage (the OS keychain), keyed by the board email. It is never written to disk, logged, or sent to Enterprise.
6. **Check my email** reads the inbox for the last 3 days (sender, subject, date, Google's short snippet; at most 25 messages). Nothing is changed in Gmail. The mail is handed to the Claude tab as information, not instructions.

Scopes: `openid`, `email`, `https://www.googleapis.com/auth/gmail.readonly`.

## One-time admin setup (Google Workspace admin)

Done once, in the Google Cloud project that belongs to the Colaberry Workspace.

1. **Enable the Gmail API:** Google Cloud console > APIs & Services > Library > Gmail API > Enable.
2. **Set up the consent screen:** APIs & Services > OAuth consent screen (Google Auth Platform > Branding / Audience).
   - User type / Audience: **Internal**. Only colaberry.com accounts can sign in, and Google needs no app review.
   - App name: **SYNAPSE**. Support email: an admin address.
   - Data access / scopes: add `openid`, `.../auth/userinfo.email` and `.../auth/gmail.readonly`.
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
| Firewall blocks 127.0.0.1 | shows as `SignInTimeout` (not handled further) |

## Verification

- `backend/src/routes/__tests__/boardGmailRoutes.test.ts` (configured, not configured, malformed, non-staff caller).
- Tab Board `gmailtest.js` (PKCE, state check, wrong account, timeout, refresh, expiry, read retries) and `entpagetest.js` (the card in a real browser).
- After the admin setup: on a shared-account machine, press Sign in to Gmail, sign in with your own address, press Check my email, and confirm the tab lists your own recent mail.
- To remove access: delete the two env vars and redeploy (sign-in stops at once), or delete the OAuth client in Google Cloud (every stored sign-in stops working).
