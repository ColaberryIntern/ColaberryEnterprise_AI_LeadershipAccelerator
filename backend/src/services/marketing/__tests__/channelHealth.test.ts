import {
  classifyStatus,
  expiryVerdict,
  isAccountFault,
  isScannable,
  nextStatus,
  type AccountLike,
} from '../channelHealth';

const NOW = new Date('2026-12-05T18:00:00Z');

function account(over: Partial<AccountLike> = {}): AccountLike {
  return {
    id: 'acc-1',
    provider: 'linkedin_member',
    status: 'connected',
    revoked_at: null,
    credentials: [{ credential_type: 'access_token', token_expires_at: '2027-01-15T00:00:00Z' }],
    ...over,
  };
}

describe('which accounts a scan touches', () => {
  it('checks a connected account', () => {
    expect(isScannable(account())).toBe(true);
  });

  it('leaves a revoked account alone, so the record of a deliberate disconnect survives', () => {
    expect(isScannable(account({ status: 'revoked' }))).toBe(false);
  });

  it('leaves an account alone on revoked_at even when status still says connected', () => {
    expect(isScannable(account({ status: 'connected', revoked_at: '2026-11-13T00:00:00Z' }))).toBe(false);
  });

  it('leaves needs_selection alone - its problem is a missing decision, not a dead token', () => {
    expect(isScannable(account({ status: 'needs_selection' }))).toBe(false);
  });
});

describe('what the stored state settles without asking the provider', () => {
  it('an expired token is conclusive, so no request is spent to be told 401', () => {
    const v = expiryVerdict(account({
      credentials: [{ credential_type: 'access_token', token_expires_at: '2026-11-16T01:50:34Z' }],
    }), NOW);
    expect(v).toEqual(expect.objectContaining({ ok: false, errorClass: 'TokenExpired' }));
  });

  it('this is the real LinkedIn row: expired 2026-11-16, checked 2026-12-05', () => {
    const v = expiryVerdict(account({
      credentials: [{ credential_type: 'access_token', token_expires_at: new Date('2026-11-16T01:50:34.228Z') }],
    }), NOW);
    expect(v?.ok).toBe(false);
    expect(v?.errorClass).toBe('TokenExpired');
    // Operator-facing copy: says what is wrong and what it costs, invents no duration, and
    // cannot leak a credential because expiryVerdict is never handed one.
    expect(v?.detail).toBe('The stored access token expired, so posts to this account will be refused.');
  });

  it('expiry exactly at now counts as expired, not as one last good second', () => {
    const at = new Date(NOW);
    const v = expiryVerdict(account({
      credentials: [{ credential_type: 'access_token', token_expires_at: at }],
    }), NOW);
    expect(v?.errorClass).toBe('TokenExpired');
  });

  it('one second before expiry settles nothing, so the provider gets asked', () => {
    const at = new Date(NOW.getTime() + 1000);
    expect(expiryVerdict(account({
      credentials: [{ credential_type: 'access_token', token_expires_at: at }],
    }), NOW)).toBeNull();
  });

  it('no access token at all is a fault, not an unknown', () => {
    const v = expiryVerdict(account({ credentials: [] }), NOW);
    expect(v?.errorClass).toBe('CredentialMissing');
  });

  it('a refresh token does not stand in for a missing access token', () => {
    const v = expiryVerdict(account({
      credentials: [{ credential_type: 'refresh_token', token_expires_at: '2027-06-01T00:00:00Z' }],
    }), NOW);
    expect(v?.errorClass).toBe('CredentialMissing');
  });

  it('a token with no recorded expiry settles nothing - only the provider knows', () => {
    expect(expiryVerdict(account({
      credentials: [{ credential_type: 'access_token', token_expires_at: null }],
    }), NOW)).toBeNull();
  });
});

describe('reading the provider answer', () => {
  it('200 passes', () => {
    expect(classifyStatus(200)).toEqual(expect.objectContaining({ ok: true, errorClass: null }));
  });

  it('401 is the account, and says reconnect', () => {
    expect(classifyStatus(401).errorClass).toBe('AuthError');
  });

  it('403 is scopes, which is a different fix from a dead token', () => {
    expect(classifyStatus(403).errorClass).toBe('ScopeDenied');
  });

  it('429 and 5xx are the provider having a bad minute, not a broken account', () => {
    expect(isAccountFault(classifyStatus(429).errorClass)).toBe(false);
    expect(isAccountFault(classifyStatus(500).errorClass)).toBe(false);
    expect(isAccountFault(classifyStatus(503).errorClass)).toBe(false);
  });

  it('401 and 403 ARE the account', () => {
    expect(isAccountFault(classifyStatus(401).errorClass)).toBe(true);
    expect(isAccountFault(classifyStatus(403).errorClass)).toBe(true);
  });

  it('an unexpected status is recorded rather than guessed at', () => {
    expect(classifyStatus(418).errorClass).toBe('UnexpectedStatus');
  });
});

describe('when a check may change an account status', () => {
  it('an expired token moves connected to needs_reconnect', () => {
    expect(nextStatus('connected', { ok: false, errorClass: 'TokenExpired', detail: '' })).toBe('needs_reconnect');
  });

  it('A PROVIDER OUTAGE CHANGES NOTHING - the whole point of the fault split', () => {
    expect(nextStatus('connected', { ok: false, errorClass: 'RateLimitError', detail: '' })).toBeNull();
    expect(nextStatus('connected', { ok: false, errorClass: 'UpstreamUnavailable', detail: '' })).toBeNull();
    expect(nextStatus('connected', { ok: false, errorClass: 'TimeoutError', detail: '' })).toBeNull();
  });

  it('a passing check clears needs_reconnect, so a reconnect does not need a second human step', () => {
    expect(nextStatus('needs_reconnect', { ok: true, errorClass: null, detail: '' })).toBe('connected');
  });

  it('a passing check on an already-connected account writes no status at all', () => {
    expect(nextStatus('connected', { ok: true, errorClass: null, detail: '' })).toBeNull();
  });

  it('never resurrects a revoked account, however healthy the token looks', () => {
    expect(nextStatus('revoked', { ok: true, errorClass: null, detail: '' })).toBeNull();
    expect(nextStatus('revoked', { ok: false, errorClass: 'AuthError', detail: '' })).toBeNull();
  });

  it('never overwrites needs_selection or disabled, which a person or another rule set', () => {
    expect(nextStatus('needs_selection', { ok: false, errorClass: 'AuthError', detail: '' })).toBeNull();
    expect(nextStatus('disabled', { ok: false, errorClass: 'AuthError', detail: '' })).toBeNull();
  });

  it('is idempotent: applying the verdict twice reaches the same status', () => {
    const verdict = { ok: false, errorClass: 'TokenExpired', detail: '' };
    const first = nextStatus('connected', verdict);
    expect(first).toBe('needs_reconnect');
    expect(nextStatus(first as string, verdict)).toBeNull();
  });
});
