import { requestErrorMessage } from '../PhoneMockCard';

describe('phone mock request error messages', () => {
  it('says the number hit its 24-hour limit, and when to come back, for destination_cap', () => {
    const m = requestErrorMessage('NotNow', 'destination_cap');
    expect(m).toMatch(/two calls from us in the last 24 hours/);
    expect(m).toMatch(/tomorrow/);
    expect(m).not.toMatch(/few minutes/);
  });

  it('says the daily limit was reached for route and tenant caps', () => {
    expect(requestErrorMessage('NotNow', 'route_cap')).toMatch(/today's limit.*tomorrow/);
    expect(requestErrorMessage('NotNow', 'tenant_cap')).toMatch(/today's limit.*tomorrow/);
  });

  it('keeps the generic NotNow text for an unknown or missing reason', () => {
    expect(requestErrorMessage('NotNow', 'kill_switch')).toMatch(/few minutes/);
    expect(requestErrorMessage('NotNow')).toMatch(/few minutes/);
  });

  it('only reads the reason on a NotNow refusal', () => {
    expect(requestErrorMessage('DailyLimit', 'destination_cap')).toMatch(/today's two practice calls/);
  });

  it('falls back for an unknown error or an empty one (network failure)', () => {
    expect(requestErrorMessage('Whatever')).toMatch(/could not start the call/);
    expect(requestErrorMessage('')).toMatch(/could not start the call/);
  });
});
