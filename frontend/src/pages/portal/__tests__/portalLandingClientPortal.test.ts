/**
 * EP1.7 landing: an invited colleague lands on the client site only when their company's portal is open;
 * the booker's rule (is_enterprise_client) is unchanged; anything else, including a failed settings read, is Today.
 */
import { defaultLanding, CLIENT_HOME, DEFAULT_HOME } from '../portalLanding';

describe('EP1.7 defaultLanding', () => {
  it('a member whose company portal is open -> /ai-project; closed -> Today', () => {
    expect(defaultLanding({ account: { org: null, client_portal: { enabled: true } } })).toBe(CLIENT_HOME);
    expect(defaultLanding({ account: { org: null, client_portal: { enabled: false } } })).toBe(DEFAULT_HOME);
  });

  it('the person who booked the pilot keeps landing on the client site (W48 rule unchanged)', () => {
    expect(defaultLanding({ account: { org: { is_enterprise_client: true }, client_portal: { enabled: false } } })).toBe(CLIENT_HOME);
  });

  it('a learner, an older settings response without the field, and a failed read land on Today', () => {
    expect(defaultLanding({ account: { org: null } })).toBe(DEFAULT_HOME);
    expect(defaultLanding({ account: { org: { is_enterprise_client: false }, client_portal: null } })).toBe(DEFAULT_HOME);
    expect(defaultLanding(null)).toBe(DEFAULT_HOME);
  });
});
