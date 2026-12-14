/**
 * What the Brands page says when a network sends the browser back from a connect attempt.
 * Pure functions, moved out of AdminBrandsPage.tsx (BE1.4) to keep the page under the 500-line ceiling;
 * AdminBrandsPage re-exports both, so existing imports are unchanged.
 */

/** The callback's `reason` codes, in words an operator can act on. */
export function connectFailureText(reason: string | null): string {
  switch (reason) {
    case 'cancelled': return 'The LinkedIn connection was cancelled before finishing. Nothing was saved.';
    case 'StateExpired': return 'The LinkedIn sign-in took longer than ten minutes and expired. Start it again.';
    case 'StateInvalid': return 'The LinkedIn sign-in could not be verified. Start it again from this page.';
    case 'ExchangeFailed': return 'LinkedIn refused the sign-in code. Start the connection again.';
    case 'VaultUnavailable': return 'The credential store is not configured on this server, so the account could not be saved.';
    case 'BrandNotFound': return 'The brand this connection was started for no longer exists.';
    case 'provider_refused': return 'LinkedIn refused the connection. Check the app is approved for Share on LinkedIn and try again.';
    default: return `The LinkedIn connection failed${reason ? ` (${reason})` : ''}. Start it again; if it repeats, check the server log.`;
  }
}

/** Names for the networks' return messages; the Brands list itself comes from the server. */
const NETWORK_NAMES: Record<string, string> = {
  linkedin_org: 'LinkedIn Company Page',
  meta: 'Facebook & Instagram',
  youtube: 'YouTube',
  tiktok: 'TikTok',
  x: 'X',
};

/**
 * What to say after any network other than LinkedIn personal profiles sends the browser back.
 * Null when the query carries no outcome. Exported for the test: these sentences are what an
 * operator reads at the exact moment they find out whether it worked.
 */
export function genericConnectNotice(params: URLSearchParams): { tone: 'success' | 'danger'; text: string } | null {
  const connected = params.get('connected');
  const failed = params.get('connect_error');
  if (!connected && !failed) return null;
  const name = NETWORK_NAMES[connected ?? params.get('connector') ?? ''];
  // No known network (a hand-edited URL, or UnknownConnector): say it plainly without a name,
  // rather than building "The The network connection failed" from a placeholder.
  if (!name) {
    return connected
      ? { tone: 'success', text: 'Connected. The new accounts are listed below.' }
      : { tone: 'danger', text: `The connection failed${failed ? ` (${failed})` : ''}. Start it again from this page.` };
  }

  if (connected) {
    const n = Number(params.get('count') ?? '1');
    const choose = Number(params.get('choose') ?? '0');
    const handoff = `Until direct publishing is switched on for ${name}, its posts are prepared for you to publish by hand.`;
    // A sign-in that found several destinations on one network connects none of them - a brand
    // posts as one account per network, so the decision is the operator's. Reporting those in
    // the same number as the connected ones is how "3 accounts added" once meant one added and
    // two silently revoked.
    if (choose > 0) {
      return {
        tone: 'success',
        text: `${name} signed in. ${choose} accounts were found on this network and a brand posts as one, `
          + `so choose which below - the others will be disconnected.`,
      };
    }
    const accounts = `${n} account${n === 1 ? '' : 's'}`;
    return {
      tone: 'success',
      text: `${name} connected: ${accounts} added to this brand. ${handoff}`,
    };
  }

  switch (failed) {
    case 'cancelled': return { tone: 'danger', text: `The ${name} connection was cancelled before finishing. Nothing was saved.` };
    case 'StateExpired': return { tone: 'danger', text: `The ${name} sign-in took longer than ten minutes and expired. Start it again.` };
    case 'StateInvalid':
    case 'StateConnectorMismatch': return { tone: 'danger', text: `The ${name} sign-in could not be verified. Start it again from this page.` };
    case 'NoAccountsFound': return { tone: 'danger', text: `${name} returned no accounts. In its sign-in window, choose the pages or accounts to connect, and check you are an admin of them.` };
    case 'ProviderNotConfigured': return { tone: 'danger', text: `${name} is not set up on this server yet. Open "What it needs" under Connect a network.` };
    case 'BrandNotFound': return { tone: 'danger', text: 'The brand this connection was started for no longer exists.' };
    case 'ExchangeFailed': return { tone: 'danger', text: `${name} refused the sign-in code. Start the connection again.` };
    case 'IdentityFailed': return { tone: 'danger', text: `${name} signed you in but would not say which account it was. Check the app permissions and try again.` };
    case 'VaultUnavailable': return { tone: 'danger', text: 'The credential store is unavailable, so the account could not be saved securely. Nothing was connected.' };
    case 'provider_refused': return { tone: 'danger', text: `${name} refused the connection. Check the app is approved for the permissions it asks for.` };
    default: return { tone: 'danger', text: `The ${name} connection failed${failed ? ` (${failed})` : ''}. Start it again; if it repeats, check the server log.` };
  }
}
