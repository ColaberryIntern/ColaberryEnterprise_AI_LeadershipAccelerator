import type { ExchangeInterest } from './cardExchange';

/**
 * offeringFit (SC6.1, PR-4): rate each of Ali's offerings High, Possible or Low for one contact, from the job title,
 * the interests they stated and Ali's private note, using the "Fit by role" table in
 * docs/synapse-connect/docs/06_EXPERIENCE_SPEC.md. Pure rules, no model call, so the same contact always gets the same
 * fit.
 *
 * The offerings are the interests a visitor can pick on the card (cardExchange INTERESTS) minus "staying_connected",
 * which is not an offering. Each table row's "Lead with" becomes High and its "Then" becomes Possible, mapped onto
 * those keys; the table's own words are kept as the angle Ali sees.
 *
 * Order of precedence (stated interests always win):
 *   1. An interest the contact stated is High ("They said they are interested").
 *   2. When they stated any interest, a role-High they did not state drops to Possible, so what they asked for leads.
 *   3. An offering named in Ali's note is at least Possible ("Mentioned in your note").
 *   4. Otherwise the role row; a title that matches no row gives ai_for_business Possible and the rest Low.
 */

export const OFFERINGS = ['ai_for_business', 'fde', 'speaking', 'training', 'partnership'] as const;
export type Offering = (typeof OFFERINGS)[number];
export type Rating = 'high' | 'possible' | 'low';
export interface OfferingRating { offering: Offering; rating: Rating; angle: string | null; why: string }
export interface FitInput { title: string | null; company: string | null; interests: readonly string[]; note: string | null }
export interface Fit { role: string | null; ratings: OfferingRating[] }

/**
 * One row of the table. The job TITLE decides the row (PR-4), in three passes (verifier SC6.1 attempts 1 and 2):
 *   1. FUNCTION rows (what the person does: events, sales, government, college, HR, operations, technology) read the
 *      title only. "Principal Software Engineer" is technology wherever they work, so a company name never decides.
 *   2. ORGANIZATION rows (chamber or association leader, investor, consulting firm owner) apply only when no function
 *      row matched: a leader or owner title (`title`) at that kind of organization (`company`), or title wording that
 *      is enough by itself (`titleAlone`, e.g. "Angel investor").
 *   3. The CEO, owner, president row (title only).
 * A plainly public employer ("City of X", "X County") makes the contact a government official only when no pass matched.
 */
interface RoleRow { role: string; pass: 1 | 2 | 3; title: RegExp; company?: RegExp; titleAlone?: RegExp; lead: [Offering, string]; then: [Offering, string] }

const LEADER = /\b(president|ceo|chief executive|executive director|chair(man|woman|person)?|board (member|chair))\b/;
const OWNER = /\b(owner|founder|co-founder|principal|managing partner|partner|ceo|president|managing director)\b/;
/** An employer that is plainly a public body: "City of X", "X County", "Department of ...". Used only when no row matches. */
export const PUBLIC_BODY = /^(city|town|village|county|state|commonwealth) of\b|\bcounty( (government|commission|court|offices?))?$|\bdepartment of\b|\bgovernment\b|\bmunicipal/;

/** Within a pass, the first matching row wins: sales before government, so "Director of Government Sales" is sales;
 * a recruiter at a university is HR, not college, so "University Recruiter" is HR. */
export const ROLE_TABLE: RoleRow[] = [
  { role: 'Conference organizer', pass: 1, title: /\b(conference|event|summit|expo)s?\b.*\b(organi[sz]er|director|manager|producer|chair)\b|\b(director|manager|head|chair|organi[sz]er|producer)\b.*\b(conferences?|events?|summits?|expos?)\b/, lead: ['speaking', 'Speaking'], then: ['speaking', 'Live AI demonstrations'] },
  { role: 'Sales director', pass: 1, title: /\b(sales|business development|revenue|account executive|cro|go-to-market)\b/, lead: ['ai_for_business', 'Follow-up and pipeline'], then: ['ai_for_business', 'Sales AI agents'] },
  { role: 'Government official', pass: 1, title: /\b(city manager|city council|council ?member|county|mayor|commissioner|department of|public works|governor|municipal|government|alderman|state (senator|representative)|city of|town of|public sector)\b/, lead: ['ai_for_business', 'Government capabilities'], then: ['training', 'Workforce training'] },
  { role: 'College administrator', pass: 1, title: /^(?!.*\brecruit).*\b(dean|provost|registrar|chancellor|college|university|academic affairs)\b/, lead: ['fde', 'FDE education partnerships'], then: ['speaking', 'Guest speaking'] },
  { role: 'HR director', pass: 1, title: /\b(hr|human resources|people|talent|workforce|learning and development|l&d|chro|recruit(er|ing)?)\b/, lead: ['training', 'Workforce development'], then: ['training', 'Corporate training'] },
  { role: 'Operations director', pass: 1, title: /\b(operations|coo|chief operating officer|ops|plant manager|general manager|logistics|supply chain)\b/, lead: ['ai_for_business', 'Workflow automation'], then: ['training', 'Team training'] },
  { role: 'Technology professional', pass: 1, title: /\b(engineer|engineering|developer|programmer|data|analyst|information technology|it (director|manager|specialist|support|administrator|lead)|(head|director|vp) of it|software|devops|architect|scientist|technician|cto|cio|chief (technology|information|data) officer)\b/, lead: ['fde', 'FDE career path'], then: ['fde', 'Open House'] },
  { role: 'Chamber or association leader', pass: 2, title: LEADER, company: /\bchamber\b|\bassociation\b|\bsociety\b|\bcouncil of\b/, titleAlone: /\bchamber\b|\bassociation\b/, lead: ['speaking', 'Keynotes and workshops'], then: ['ai_for_business', 'Member AI assessments'] },
  { role: 'Investor', pass: 2, title: /^(senior |venture |investment )?(partner|principal|managing director|associate|general partner)$/, company: /\b(capital|ventures?|fund|equity|investments?)\b/, titleAlone: /\b(venture capitalist|angel investor|private equity|investor)\b(?! relations)/, lead: ['partnership', 'Business model and technology'], then: ['partnership', 'Strategic partnership'] },
  { role: 'Consulting firm owner', pass: 2, title: OWNER, company: /\bconsult/, titleAlone: /^(?=.*\b(owner|founder|managing partner)\b)(?=.*\bconsult)/, lead: ['partnership', 'Implementation partnerships'], then: ['partnership', 'Joint delivery'] },
  { role: 'CEO, owner, president', pass: 3, title: /\b(ceo|chief executive|owner|president|founder|co-founder|managing director|proprietor)\b/, lead: ['ai_for_business', 'Enterprise return'], then: ['training', 'Executive AI strategy'] },
];

/** Words in Ali's note that point at an offering. */
const NOTE_WORDS: Record<Offering, RegExp> = {
  ai_for_business: /\b(automat\w*|workflow|ai for (the|their|his|her) business|pilot|process|estimat\w*|change orders?)\b/i,
  fde: /\b(fde|forward deployed|career|job|open house|bootcamp|become an engineer)\b/i,
  speaking: /\b(speak\w*|keynote|panel(ist)?|conference|workshop)\b/i,
  training: /\b(train\w*|upskill\w*|workforce|team (training|learning)|course)\b/i,
  partnership: /\b(partner\w*|refer\w*|joint|resell\w*|collaborat\w*)\b/i,
};

export function roleFor(title: string | null, company: string | null): RoleRow | null {
  const t = (title ?? '').toLowerCase().trim();
  const c = (company ?? '').toLowerCase().trim();
  const fits = (r: RoleRow) => (r.titleAlone?.test(t) ?? false) || (r.title.test(t) && (!r.company || r.company.test(c)));
  for (const pass of [1, 2, 3] as const) {
    const hit = t ? ROLE_TABLE.find((r) => r.pass === pass && fits(r)) : undefined;
    if (hit) return hit;
  }
  // No title row: a plainly public employer still makes this a government contact.
  return PUBLIC_BODY.test(c) ? ROLE_TABLE.find((r) => r.role === 'Government official') ?? null : null;
}

const RANK: Record<Rating, number> = { low: 0, possible: 1, high: 2 };

export function offeringFit(input: FitInput): Fit {
  const row = roleFor(input.title, input.company);
  const stated = new Set(input.interests.filter((i): i is Offering => (OFFERINGS as readonly string[]).includes(i)));
  const ratings = OFFERINGS.map((offering): OfferingRating => {
    let rating: Rating = 'low';
    let angle: string | null = null;
    let why = row ? `Not a lead for a ${row.role.toLowerCase()}` : 'Title not in the role table';
    if (row && row.then[0] === offering) { rating = 'possible'; angle = row.then[1]; why = `Then, for a ${row.role.toLowerCase()}`; }
    if (row && row.lead[0] === offering) {
      rating = 'high'; angle = row.lead[0] === row.then[0] ? `${row.lead[1]}, then ${row.then[1]}` : row.lead[1];
      why = `Lead with this for a ${row.role.toLowerCase()}`;
    }
    if (!row && offering === 'ai_for_business') { rating = 'possible'; why = 'Title not in the role table; the business offering is the default'; }
    if (stated.size > 0 && rating === 'high' && !stated.has(offering)) { rating = 'possible'; why += '; they asked about something else first'; }
    if (input.note && NOTE_WORDS[offering].test(input.note) && RANK[rating] < RANK.possible) { rating = 'possible'; why = 'Mentioned in your note'; }
    if (stated.has(offering)) { rating = 'high'; why = 'They said they are interested'; }
    return { offering, rating, angle, why };
  });
  return { role: row?.role ?? null, ratings };
}

/** The type check that the offering keys stay a subset of what a visitor can pick on the card. */
export const _offeringsAreInterests: readonly ExchangeInterest[] = OFFERINGS;
