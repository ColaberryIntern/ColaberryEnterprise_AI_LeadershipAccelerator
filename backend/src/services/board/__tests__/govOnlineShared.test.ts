/**
 * GV3.2 merge point (CC-20261205-sch1): with govAudience registered on the shared Online now panel (onlineNow, AB2.1), the gov
 * team sees each other there too: an intern sees Sharath, Sharath sees the intern, and two gov interns never see each other
 * through the gov rule.
 */
jest.mock('../../../routes/campusRoutes', () => ({ sendValidated: jest.fn() }));
import { canSeePerson, registerAudience, type OnlinePerson } from '../onlineNow';
import { makeGovAudience } from '../govOnlineAudience';

const person = (email: string, extra: Partial<OnlinePerson> & { govMember?: boolean; govProjects?: string[] } = {}): OnlinePerson =>
  ({ email, mgmtRole: null, agentDomains: [], isApprover: false, known: true, ...extra } as OnlinePerson);

describe('the gov rule on the shared panel', () => {
  const intern = person('omolola@x.com', { govMember: true, govProjects: ['p1'] });
  const other = person('obi@x.com', { govMember: true, govProjects: ['p2'] });
  const sharath = person('sharath@colaberry.com', { mgmtRole: 'gov_proposals' });
  let unregister: () => void = () => undefined;
  afterEach(() => unregister());

  it('before registration the shared panel does not connect an intern and Sharath', () => {
    expect(canSeePerson(intern, sharath)).toBe(false);
  });
  it('registered: intern <-> Sharath both ways; intern -> intern still no', () => {
    unregister = registerAudience(makeGovAudience(['ali@colaberry.com']));
    expect(canSeePerson(intern, sharath)).toBe(true);
    expect(canSeePerson(sharath, intern)).toBe(true);
    expect(canSeePerson(intern, other)).toBe(false);
  });
});
