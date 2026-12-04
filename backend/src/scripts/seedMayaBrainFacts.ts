/**
 * RND-12: the ai_fact half of Maya's brain.
 *
 * The build_prompt shelf has a factory (runBuildPromptFactory). The ai_fact shelf has no
 * generator by design: a fact Maya tells a learner has to be read off a primary source by a
 * person, so authoring one is a deliberate act and the copy belongs in a reviewed diff rather
 * than in a row somebody inserted. That is what this file is.
 *
 *   node dist/scripts/seedMayaBrainFacts.js            # dry run: judge each fact, write nothing
 *   node dist/scripts/seedMayaBrainFacts.js --apply    # store the new ones as DRAFTS
 *
 * It stores DRAFTS only. Nothing here approves anything and nothing here sends anything: a
 * draft is invisible to every learner until a full admin approves it in the Brain tab, which
 * is the one step this script must not be able to take.
 *
 * Idempotency: the admin create path does not carry a signal_id, so the unique index that
 * protects factory rows does not protect these. Re-running is therefore gated on title: a
 * fact whose title is already on the shelf in any status is skipped, never re-inserted.
 *
 * Every figure below was read off the primary page on 2026-12-03 and the quote that supports
 * it is recorded in `verified`. A fact sourced from a search-engine summary does not belong
 * here; four of these numbers were wrong in exactly that way before the pages were opened.
 */
import { sequelize } from '../config/database';
import { createDraft, listItems, approvalProblems, defaultQuery, type Query } from '../services/mayaBrain/mayaBrainItems';

interface SeedFact {
  title: string;
  body: string;
  source_url: string;
  source_label: string;
  /** The sentence on the source page that carries the number. Not stored; it is the audit trail. */
  verified: string;
}

const BLS_URL = 'https://www.bls.gov/ooh/math/data-scientists.htm';
const BLS_LABEL = 'US Bureau of Labor Statistics, Occupational Outlook Handbook, data scientists';
const AI_INDEX_URL = 'https://hai.stanford.edu/ai-index/2026-ai-index-report';
const AI_INDEX_LABEL = 'Stanford HAI, AI Index Report 2026, top takeaways';

export const SEED_FACTS: SeedFact[] = [
  {
    title: 'Data scientist roles are projected to grow 35 percent this decade',
    body: 'The US Bureau of Labor Statistics projects employment of data scientists to grow 35 percent from 2025 to 2035, '
      + 'against 3 percent for all occupations. That is about 24,800 openings a year, and 95,400 more jobs by 2035.',
    source_url: BLS_URL,
    source_label: BLS_LABEL,
    verified: 'Read 2026-12-03: "Employment of data scientists is projected to grow 35 percent from 2025 to 2035, much '
      + 'faster than the average for all occupations" and "About 24,800 openings for data scientists are projected each '
      + 'year, on average, over the decade." Employment change 2025-2035: 95,400.',
  },
  {
    title: 'The median data scientist wage was $120,230 in May 2025',
    body: 'The US Bureau of Labor Statistics puts the median annual wage for data scientists at $120,230 as of May 2025. '
      + 'The median across all occupations in the same month was $50,980.',
    source_url: BLS_URL,
    source_label: BLS_LABEL,
    verified: 'Read 2026-12-03: Quick Facts gives "2025 Median Pay $120,230 per year / $57.80 per hour". The '
      + 'all-occupations median of $50,980 for May 2025 is on the same page.',
  },
  {
    title: 'A coding benchmark went from 60 percent to near 100 percent in one year',
    body: "Stanford's AI Index 2026 reports that performance on SWE-bench Verified, a benchmark built from real software "
      + 'issues, rose from 60 percent to near 100 percent in a single year. Worth knowing what the tools can already do '
      + 'before you decide what to learn.',
    source_url: AI_INDEX_URL,
    source_label: AI_INDEX_LABEL,
    verified: 'Read 2026-12-03, takeaway 1: "On a key coding benchmark - SWE-bench Verified - performance rose from 60% '
      + 'to near 100% in a single year." Taken from the report page itself, not from coverage of it.',
  },
  {
    title: 'Organizational AI adoption reached 88 percent',
    body: "Stanford's AI Index 2026 puts organizational AI adoption at 88 percent. In most workplaces the question is no "
      + 'longer whether the tools are in use, but who can direct them well.',
    source_url: AI_INDEX_URL,
    source_label: AI_INDEX_LABEL,
    verified: 'Read 2026-12-03, takeaway 1: "Organizational adoption reached 88%, and 4 in 5 university students now use '
      + 'generative AI." Stanford does not define "organizational" further on that page, so the body does not '
      + 'characterize it beyond their wording.',
  },
];

interface SeedOutcome {
  title: string;
  result: 'stored' | 'already_on_shelf' | 'refused' | 'would_store';
  problems: string[];
  id?: string;
}

/**
 * Judges every fact against the real approval gate first, so a fact that could never be
 * approved is reported here rather than sitting on the shelf as an un-approvable draft.
 * `apply` false stores nothing.
 */
export async function seedMayaBrainFacts(
  opts: { apply?: boolean; facts?: SeedFact[]; query?: Query } = {},
): Promise<SeedOutcome[]> {
  const facts = opts.facts ?? SEED_FACTS;
  const query = opts.query ?? defaultQuery;
  const existing = await listItems({ kind: 'ai_fact', limit: 500 }, query);
  const taken = new Set(existing.map((i) => i.title.trim().toLowerCase()));
  const outcomes: SeedOutcome[] = [];

  for (const f of facts) {
    if (taken.has(f.title.trim().toLowerCase())) {
      outcomes.push({ title: f.title, result: 'already_on_shelf', problems: [] });
      continue;
    }
    // What the approve step will say when a person gets there. A draft is allowed to carry
    // problems, but one that can never clear them is noise on somebody's review queue.
    const problems = approvalProblems({
      kind: 'ai_fact', title: f.title, body: f.body, source_url: f.source_url,
      source_label: f.source_label, status: 'draft', test_build_status: 'pending',
    } as any);
    if (problems.length) {
      outcomes.push({ title: f.title, result: 'refused', problems });
      continue;
    }
    if (!opts.apply) {
      outcomes.push({ title: f.title, result: 'would_store', problems: [] });
      continue;
    }
    const row = await createDraft({
      kind: 'ai_fact', title: f.title, body: f.body, source_url: f.source_url, source_label: f.source_label,
    }, query);
    outcomes.push({
      title: f.title,
      result: row ? 'stored' : 'already_on_shelf',
      problems: [],
      id: row?.id,
    });
    taken.add(f.title.trim().toLowerCase());
  }
  return outcomes;
}

async function main(): Promise<void> {
  const apply = process.argv.includes('--apply');
  const outcomes = await seedMayaBrainFacts({ apply });
  for (const o of outcomes) {
    console.log(`${o.result.padEnd(18)} ${o.title}${o.problems.length ? `\n                   problems: ${o.problems.join('; ')}` : ''}${o.id ? `\n                   id: ${o.id}` : ''}`);
  }
  const stored = outcomes.filter((o) => o.result === 'stored').length;
  const refused = outcomes.filter((o) => o.result === 'refused').length;
  console.log(apply
    ? `stored ${stored} draft(s); ${refused} refused by the approval gate. Approving them is a person's job in the Brain tab.`
    : 'DRY RUN: nothing stored. Add --apply to store the new facts as drafts.');
  await sequelize.close();
}

if (require.main === module) {
  main().catch(async (err) => {
    console.error('seedMayaBrainFacts failed:', err?.message || err);
    try { await sequelize.close(); } catch { /* already closed */ }
    process.exit(1);
  });
}
