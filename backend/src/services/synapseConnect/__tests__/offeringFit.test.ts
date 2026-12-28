import { OFFERINGS, ROLE_TABLE, offeringFit, roleFor, type FitInput, type Offering, type Rating } from '../offeringFit';

/** SC6.1, PR-4: the "Fit by role" table in docs/synapse-connect/docs/06_EXPERIENCE_SPEC.md. Invented titles only. */
const fit = (over: Partial<FitInput>) => offeringFit({ title: null, company: null, interests: [], note: null, ...over });
const ratingOf = (f: ReturnType<typeof offeringFit>, o: Offering): Rating => f.ratings.find((r) => r.offering === o)!.rating;
const ratingMap = (f: ReturnType<typeof offeringFit>) => Object.fromEntries(f.ratings.map((r) => [r.offering, r.rating]));

describe('the role table, one row at a time', () => {
  // [title, company, expected role, High offering, Possible offering or null when "Then" is the same offering, angle of the High]
  const ROWS: Array<[string, string | null, string, Offering, Offering | null, string]> = [
    ['Chief Executive Officer', 'Brightline Tile Co', 'CEO, owner, president', 'ai_for_business', 'training', 'Enterprise return'],
    ['Director of Operations', 'Northfield Freight', 'Operations director', 'ai_for_business', 'training', 'Workflow automation'],
    ['VP of Sales', 'Cobalt Roofing', 'Sales director', 'ai_for_business', null, 'Follow-up and pipeline, then Sales AI agents'],
    ['Director of Events', 'Lakeside Expo Group', 'Conference organizer', 'speaking', null, 'Speaking, then Live AI demonstrations'],
    ['President', 'Springfield Chamber of Commerce', 'Chamber or association leader', 'speaking', 'ai_for_business', 'Keynotes and workshops'],
    ['HR Director', 'Meridian Health', 'HR director', 'training', null, 'Workforce development, then Corporate training'],
    ['Dean of Workforce Programs', 'Rivergate Community College', 'College administrator', 'fde', 'speaking', 'FDE education partnerships'],
    ['Data Analyst', 'Brightline Tile Co', 'Technology professional', 'fde', null, 'FDE career path, then Open House'],
    ['Founder', 'Okafor Consulting Group', 'Consulting firm owner', 'partnership', null, 'Implementation partnerships, then Joint delivery'],
    ['Assistant City Manager', 'City of Springfield', 'Government official', 'ai_for_business', 'training', 'Government capabilities'],
    ['Partner', 'Granite Ridge Capital', 'Investor', 'partnership', null, 'Business model and technology, then Strategic partnership'],
  ];

  it('covers every row of the table', () => {
    expect(new Set(ROWS.map((r) => r[2]))).toEqual(new Set(ROLE_TABLE.map((r) => r.role)));
  });

  it.each(ROWS)('%s at %s is the %s row', (title, company, role, high, possible, angle) => {
    const f = fit({ title, company });
    expect(f.role).toBe(role);
    const r = f.ratings.find((x) => x.offering === high)!;
    expect(r).toMatchObject({ rating: 'high', angle });
    if (possible) expect(ratingOf(f, possible)).toBe('possible');
    const rest = OFFERINGS.filter((o) => o !== high && o !== possible);
    rest.forEach((o) => expect(ratingOf(f, o)).toBe('low'));
  });
});

describe('matching', () => {
  it('reads the company for consulting and government rows, so an owner is not always the CEO row', () => {
    expect(roleFor('Owner', 'Lund Consulting')?.role).toBe('Consulting firm owner');
    expect(roleFor('Owner', 'Lund Labs')?.role).toBe('CEO, owner, president');
  });

  // Verifier SC6.1: the TITLE decides the row; a word in the company name never does (PR-4).
  it.each([
    ['Software Engineer', 'Capital One', 'Technology professional'],
    ['VP of Sales', 'State Farm', 'Sales director'],
    ['HR Director', 'Baylor University', 'HR director'],
    ['Operations Director', 'Federal Express', 'Operations director'],
    ['Data Analyst', 'American Cancer Society', 'Technology professional'],
    ['HR Director', 'Texas Builders Association', 'HR director'],
    ['Software Engineer', 'Lund Consulting', 'Technology professional'],
    ['Event Producer', 'Lakeside Expo Group', 'Conference organizer'],
    ['Organizer of Events', null, 'Conference organizer'],
    // Attempt 2: a seniority word (principal, associate, partner, managing director) is not an organization role.
    ['Principal Software Engineer', 'Capital One', 'Technology professional'],
    ['Sales Associate', 'Capital One', 'Sales director'],
    ['Associate Dean', 'Capital University', 'College administrator'],
    ['HR Business Partner', 'Summit Capital', 'HR director'],
    ['Principal Engineer', 'Booz Allen Consulting', 'Technology professional'],
    ['Principal Data Scientist', 'Fidelity Investments', 'Technology professional'],
    ['Managing Director, Operations', 'Equity Residential', 'Operations director'],
    ['Director of Government Sales', 'Lund Labs', 'Sales director'],
    ['Public Sector Account Executive', 'Lund Labs', 'Sales director'],
    ['VP of Engineering', 'Lund Labs', 'Technology professional'],
    ['Chief Technology Officer', 'Lund Labs', 'Technology professional'],
    ['Chief Operating Officer', 'Lund Labs', 'Operations director'],
    ['Investor Relations Manager', 'Lund Labs', null],
    ['University Recruiter', 'Lund Labs', 'HR director'],
    ['Partner Account Manager', 'Ventures Electric', null],
    ['Director of Membership', 'Texas Builders Association', null],
    ['Principal Consultant', 'Accenture', null],
    ['Senior Associate', 'Granite Ridge Capital', 'Investor'],
    ['Founder, Lund Consulting', null, 'Consulting firm owner'],
    ['Program Coordinator', 'Orange County Choppers', null],
    ['Program Coordinator', 'Dallas County', 'Government official'],
  ] as Array<[string, string | null, string | null]>)('%s at %s is the %s row, whatever the company name says', (title, company, role) => {
    expect(roleFor(title, company)?.role ?? null).toBe(role);
  });

  it('the organization rows still read the company for a leader or owner title', () => {
    expect(roleFor('President', 'Springfield Chamber of Commerce')?.role).toBe('Chamber or association leader');
    expect(roleFor('Executive Director', 'Texas Builders Association')?.role).toBe('Chamber or association leader');
    expect(roleFor('Partner', 'Granite Ridge Capital')?.role).toBe('Investor');
    expect(roleFor('Managing Director', 'Granite Ridge Capital')?.role).toBe('Investor');
    expect(roleFor('CEO', 'Venture Electric')?.role).toBe('CEO, owner, president');
    expect(roleFor('CEO', 'Springfield Chamber of Commerce')?.role).toBe('Chamber or association leader');
    expect(roleFor('Angel investor', null)?.role).toBe('Investor');
    expect(roleFor('Partner', 'Okafor Consulting Group')?.role).toBe('Consulting firm owner');
    expect(roleFor('Partner', 'Smith and Lund LLP')).toBeNull();
  });

  it('a plainly public employer makes a contact with an unmatched title a government contact, and only then', () => {
    expect(roleFor('Program Coordinator', 'City of Springfield')?.role).toBe('Government official');
    expect(roleFor('Program Coordinator', 'Dallas County')?.role).toBe('Government official');
    expect(roleFor('Software Engineer', 'City of Springfield')?.role).toBe('Technology professional');
    expect(roleFor('Program Coordinator', 'State Farm')).toBeNull();
  });

  it('does not take a short word inside a company name as a role (no bare "it", no "agency")', () => {
    expect(roleFor('Owner', 'Make It Happen Agency')?.role).toBe('CEO, owner, president');
    expect(roleFor(null, 'Make It Happen Agency')).toBeNull();
    expect(roleFor('Music Producer', null)).toBeNull();
    expect(roleFor('Community Organizer', null)).toBeNull();
    expect(roleFor('Make It Count Coordinator', null)).toBeNull();
    expect(roleFor('IT Director', null)?.role).toBe('Technology professional');
    expect(roleFor('Head of IT', null)?.role).toBe('Technology professional');
  });

  it('a title that matches no row: the business offering is Possible and the rest Low', () => {
    const f = fit({ title: 'Office Coordinator', company: 'Lund Labs' });
    expect(f.role).toBeNull();
    expect(ratingMap(f)).toEqual({ ai_for_business: 'possible', fde: 'low', speaking: 'low', training: 'low', partnership: 'low' });
  });

  it('no title and no company at all is the no-row default, not an error', () => {
    expect(fit({}).role).toBeNull();
    expect(ratingOf(fit({}), 'ai_for_business')).toBe('possible');
  });
});

describe('stated interests always win', () => {
  it('an interest the contact stated is High even when the role says Low', () => {
    const f = fit({ title: 'Data Analyst', interests: ['speaking'] });
    expect(f.ratings.find((r) => r.offering === 'speaking')).toMatchObject({ rating: 'high', why: 'They said they are interested' });
  });

  it("the role's High they did not ask about drops to Possible, so what they asked for leads", () => {
    const f = fit({ title: 'Chief Executive Officer', interests: ['fde'] });
    expect(ratingOf(f, 'fde')).toBe('high');
    expect(ratingOf(f, 'ai_for_business')).toBe('possible');
  });

  it('"staying connected" is not an offering, so it does not demote the role High (mutant F9)', () => {
    expect(ratingOf(fit({ title: 'Chief Executive Officer', interests: ['staying_connected'] }), 'ai_for_business')).toBe('high');
  });

  it('a stated interest that is also the role High stays High', () => {
    expect(ratingOf(fit({ title: 'HR Director', interests: ['training'] }), 'training')).toBe('high');
  });

  it('beats the note too, and ignores interests that are not offerings', () => {
    const f = fit({ title: 'Office Coordinator', interests: ['staying_connected', 'partnership'], note: 'Wants to talk about training.' });
    expect(ratingMap(f)).toEqual({ ai_for_business: 'possible', fde: 'low', speaking: 'low', training: 'possible', partnership: 'high' });
  });
});

describe("Ali's note", () => {
  it('a note naming an offering that is already High leaves it High (mutant F4)', () => {
    expect(ratingOf(fit({ title: 'HR Director', note: 'Needs training for 200 supervisors.' }), 'training')).toBe('high');
  });

  it('raises an offering it names to at least Possible, and never lowers one', () => {
    const f = fit({ title: 'Data Analyst', note: 'Asked whether I could speak at their user group.' });
    expect(f.ratings.find((r) => r.offering === 'speaking')).toMatchObject({ rating: 'possible', why: 'Mentioned in your note' });
    expect(ratingOf(f, 'fde')).toBe('high');
  });
});

describe('idempotency', () => {
  it('the same contact always gets the same fit', () => {
    const input: FitInput = { title: 'VP of Sales', company: 'Cobalt Roofing', interests: ['training'], note: 'Change orders are killing them.' };
    expect(offeringFit(input)).toEqual(offeringFit(input));
  });
});
