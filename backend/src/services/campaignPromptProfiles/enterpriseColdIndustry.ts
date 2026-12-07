/**
 * Industry-specific examples and case studies for the enterprise cold profile (2026-12-07,
 * session CC-20261125-k4vd).
 *
 * Ali: "make sure the items offering are specifically for that industry" and "add the Case
 * Studies ... so it's dynamic and we can always go with what's flowing through the system".
 *
 * - The playbook is campaign DATA (settings.industry_playbook): each entry lists substrings of
 *   our lead industry values ("information technology & services", "hospital & health care") and
 *   the example processes for that industry. The AI is shown ONLY the entry that matches this
 *   person, so it cannot borrow another industry's examples.
 * - Case studies are read live from what is published on the Enterprise site (see
 *   enterpriseColdContext). A story whose industry matches the person's entry is offered as
 *   "same industry"; otherwise one cross-industry story is offered and labelled as such, so the
 *   email never presents it as their own industry.
 *
 * Pure: no I/O.
 */
export interface PlaybookEntry {
  key: string;
  label: string;
  match: string[];
  examples: string[];
  case_study_industries?: string[];
}

export interface CaseStudyCard {
  slug: string;
  title: string;
  summary: string;
  industry: string;
  url: string;
}

export interface ResolvedIndustry {
  key: string;
  label: string;
  examples: string[];
  matched: boolean;
  caseStudyIndustries: string[];
}

/** What the enterprise cold profile adds to the composite context (see enterpriseColdContext). */
export interface EnterpriseColdInputs {
  seriesSubjects: string[];
  /** Subjects this profile sent to other people in the last 24 hours (never reuse one). */
  othersSubjects?: string[];
  industry: ResolvedIndustry;
  caseStudies: Array<CaseStudyCard & { sameIndustry: boolean }>;
}

const FALLBACK: ResolvedIndustry = {
  key: 'other', label: 'their industry', matched: false, caseStudyIndustries: [],
  examples: ['the work their team re-keys between systems every week', 'a weekly report someone builds by hand', 'requests that wait in a shared inbox'],
};

function clean(raw: unknown): PlaybookEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((e): e is PlaybookEntry => !!e && typeof e === 'object'
    && typeof (e as any).key === 'string' && Array.isArray((e as any).match) && Array.isArray((e as any).examples));
}

/** The playbook entry for this person's industry; the 'other' entry (or a built-in one) when none match. */
export function resolveIndustry(industry: string | null | undefined, playbookRaw: unknown): ResolvedIndustry {
  const entries = clean(playbookRaw);
  const value = (industry || '').toLowerCase().trim();
  const toResolved = (e: PlaybookEntry, matched: boolean): ResolvedIndustry => ({
    key: e.key, label: e.label || e.key, matched,
    examples: e.examples.filter((x) => typeof x === 'string' && x.trim()).slice(0, 5),
    caseStudyIndustries: (e.case_study_industries || []).map((x) => String(x).toLowerCase()),
  });
  if (value) {
    const hit = entries.find((e) => e.key !== 'other' && e.match.some((m) => typeof m === 'string' && m && value.includes(m.toLowerCase())));
    if (hit) return toResolved(hit, true);
  }
  const other = entries.find((e) => e.key === 'other');
  return other ? toResolved(other, false) : FALLBACK;
}

/** Stable small hash so each person gets a consistent pick, and different people get different ones. */
function pickIndex(seed: string, n: number): number {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return n > 0 ? h % n : 0;
}

/**
 * Up to two stories for this person: same-industry first (when their entry names case-study
 * industries), otherwise one cross-industry story. Deterministic per person.
 */
export function chooseCaseStudies(all: CaseStudyCard[], ind: ResolvedIndustry, seed: string): Array<CaseStudyCard & { sameIndustry: boolean }> {
  const usable = all.filter((c) => c.title && c.summary && c.url);
  const same = usable.filter((c) => ind.caseStudyIndustries.includes((c.industry || '').toLowerCase()));
  if (same.length > 0) {
    const start = pickIndex(seed, same.length);
    const picks = [same[start], same[(start + 1) % same.length]].filter((c, i, a) => a.indexOf(c) === i);
    return picks.map((c) => ({ ...c, sameIndustry: true }));
  }
  // Cross-industry: only the top featured stories (the loader orders by featured, rank, date), so
  // the story told to someone outside its industry is one Colaberry chose to lead with.
  const featured = usable.slice(0, CROSS_INDUSTRY_POOL);
  if (featured.length === 0) return [];
  return [{ ...featured[pickIndex(seed, featured.length)], sameIndustry: false }];
}

export const CROSS_INDUSTRY_POOL = 3;

/** A step asks for a story when its instructions name the CASE STUDIES block (upper case, as printed). */
export function stepWantsCaseStudy(aiInstructions: string | undefined): boolean {
  return /CASE STUDIES/.test(aiInstructions || '');
}

/** The block printed in the user prompt. */
export function caseStudyBlock(cards: Array<CaseStudyCard & { sameIndustry: boolean }>, ind: ResolvedIndustry): string[] {
  if (cards.length === 0) return ['CASE STUDIES: none published that fit; if the step asks for one, use an industry example instead and include no link.'];
  const lines = [
    'CASE STUDIES (published on our site). Use one ONLY when the step says so: in your own words, say the problem and what was built, and include its link once as <a href="URL">a short phrase</a>.',
    'Never claim an outcome (faster, fewer errors, time saved, more revenue) the summary does not state, never quote its numbers, and never name people from it.',
  ];
  for (const c of cards) {
    const rel = c.sameIndustry
      ? `same industry as this person (${ind.label})`
      : `DIFFERENT industry (${c.industry || 'another industry'}): say so plainly, e.g. "for a company in ${(c.industry || 'another industry').toLowerCase()}", and never imply it was their industry`;
    lines.push(`- "${c.title}" (${rel}): ${c.summary.replace(/\s+/g, ' ').slice(0, 420)} Link: ${c.url}`);
  }
  return lines;
}
