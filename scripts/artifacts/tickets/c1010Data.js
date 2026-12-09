/**
 * C10.10 - the legacy DA subscription book, measured at the processor.
 *
 * ONE data module for both PDFs, so a number on the one-pager cannot drift from the same
 * number in the document.
 *
 * Every figure here was read charge by charge from PaySimple's own payment history over
 * the twelve complete months to 2026-11-30, scoped to the legacy book by the origin rule
 * in backend/src/services/appOriginatedSchedules.ts. Nothing is estimated except the
 * stopped-retry total, which is the sum of each suspended schedule's own monthly attempt
 * amount and is labeled as an estimate wherever it appears.
 *
 * NO CUSTOMER NAMES, EMAILS OR SCHEDULE IDS IN THIS FILE. This repository is public. The
 * per-schedule ledger lives in the Basecamp comments on the ticket.
 */

const TICKET = {
  id: '10461566560',
  code: 'C10.10',
  name: 'Legacy DA subscription book: measure it at the processor',
  list: 'AI Capability Commercialization',
  asOf: '2026-12-08',
  window: 'the twelve complete months to 30 November 2026',
};

/** The answer the ticket was raised to get. */
const VERDICT = {
  monthly: '$11,025',
  basis: 'three complete months to 30 November',
  wasCommitted: '$13,877',
  wasHow: 'a derivation, 29,972 x 0.463, never measured',
  direction: 'declining about 1% a month',
  why: 'the old figure was nominal billings multiplied by a realization rate that was '
    + 'itself too high, and nobody had read the charges',
};

/** The same book over four windows. The spread is the finding, not any single figure. */
const WINDOWS = [
  { label: '12-month average', value: 12091 },
  { label: 'Six months', value: 11512 },
  { label: 'Three months (committed)', value: 11025 },
  { label: 'November alone', value: 10592 },
];

/** What the 138 billed schedules are actually doing. Six-month health window. */
const HEALTH = [
  { label: 'Healthy, collecting on schedule', value: 51, tone: 'ok' },
  { label: 'Intermittent, collects and fails', value: 21, tone: 'watch' },
  { label: 'Zombie, billing and never collecting', value: 49, tone: 'bad' },
  { label: 'Inconclusive, too few graded charges', value: 17, tone: 'none' },
];

const COUNTS = {
  billed: 138,
  collecting: 72,
  zombies: 49,
  zombieFailedDollars: 72894,
  suspendedTotal: 50,
  suspendedByRule: 48,
  suspendedByDecision: 2,
  retriesStoppedMonthly: 12300,
  oldScheduleCount: 124,
};

/** Realization: what fraction of every billed dollar actually clears. */
const REALIZATION = {
  rate: '39.0%',
  settled: 145090,
  attempted: 372131,
  chargeFailureRate: '55.4%',
  was: '46.3%',
  wasSettled: 136777,
  wasAttempted: 295141,
  adjustedAttempted: 350431,
  overstatement: '2.6x',
};

/**
 * The two scoping errors. Both produced plausible, wrong numbers while every test passed,
 * which is the only kind of error worth writing a page about.
 */
const BUGS = [
  {
    n: 1,
    title: 'The largest failure status on the account was unclassified',
    what: 'PaySimple reports a bank draft reversed for insufficient funds as ReverseNSF. '
      + 'That string matched no status set in our code, so 191 charges worth $55,290 fell '
      + 'into an unread "other" bucket. They counted as neither collected nor failed.',
    cost: 'It blocked the dead-schedule verdict on 23 schedules and inflated the '
      + 'realization rate, because those dollars never entered the denominator.',
    proof: 'One schedule reported the same monthly $250 bounce as Returned through '
      + 'February and as ReverseNSF from March onward. Four schedules carried nothing but '
      + 'ReverseNSF for thirteen and fourteen consecutive months with no collection between.',
    fix: 'ReverseNSF and RefundSettled are now read as the failures they are, with five '
      + 'tests including one that pins the statuses we still refuse to guess at.',
  },
  {
    n: 2,
    title: 'Our own app hides its own schedules',
    what: 'When the app suspends a membership it nulls that subscription\'s schedule id, '
      + 'by design. So every membership we ever canceled dropped out of the "ours" set '
      + 'and was scored as part of the legacy book.',
    cost: '$481 a month of canceled membership cash sat on the legacy revenue line. That '
      + 'is the exact double-count the scoping rule exists to prevent.',
    proof: 'A near miss worth naming: had the zombie threshold been two failures instead '
      + 'of three, the 7 December pass would have suspended two paying members\' schedules '
      + 'on the strength of this bug.',
    fix: 'The origin rule now reads both the subscriptions table and the charge ledger, '
      + 'filtered to link sources that actually prove our app created the schedule. Seven '
      + 'new tests, including one that makes it throw rather than return an empty set.',
  },
];

/** What was changed in production, and what it did and did not move. */
const PRODUCTION = [
  { when: '7 Dec', what: '42 zombie schedules suspended by rule', verified: 'all 42 read back as Suspended' },
  { when: '8 Dec', what: '6 more suspended after ReverseNSF was read correctly', verified: '43 skipped as already off, 0 failures' },
  { when: '8 Dec', what: '2 suspended by Ali\'s named decision, outside the rule', verified: 'both read back as Suspended; second run changed nothing' },
];

/**
 * The decision this measurement was built to inform. The ticket closes; this does not.
 */
const DECISION = {
  question: 'Does Data Analytics get sunset, and what happens to the 72 schedules that '
    + 'still pay?',
  whyNow: 'The book does not expire on its own. Some schedules run to 2034. It is exposed '
    + 'to mass cancellation if service visibly stops, which is a delivery question rather '
    + 'than a finance one, and no dataset can settle it.',
  options: [
    {
      label: 'Retention offer first, then sunset',
      cost: 'Costs the offer and delays the sunset',
      risk: 'Lowest. The 72 paying schedules are the only part worth protecting.',
      tone: 'ok',
    },
    {
      label: 'Sunset and accept the churn',
      cost: 'Risks the whole $11,025 a month',
      risk: 'Highest and irreversible. A cancellation wave cannot be recalled.',
      tone: 'bad',
    },
    {
      label: 'Leave it running untouched',
      cost: 'Keeps the delivery obligation and the decline',
      risk: 'Middling. The book falls about 1% a month either way.',
      tone: 'watch',
    },
  ],
  recommendation: 'Budget any retention offer against the 72 schedules that pay, not the '
    + '138 that get billed. The larger number overstates the addressable book by 1.9x.',
};

/** Shipped, with the ladder kept exact. */
const SHIPPED = [
  { pr: '4790', what: 'The measurement, the audit scope, and the schedule health rules', state: 'merged' },
  { pr: '4791', what: 'The legacy revenue line corrected to the measured figure', state: 'merged' },
  { pr: '4794', what: 'ReverseNSF, the origin rule, and the 23 spared schedules worked', state: 'merged' },
  { pr: '4804', what: 'Realization 46.3% to 39.0%, every derived figure recomputed', state: 'merged' },
];

/** Consequences of the realization change that a reader should not have to derive. */
const CONSEQUENCES = [
  { label: 'Members needed on stock', was: '458', now: '544' },
  { label: 'New paid members a month, median-tenure churn', was: '50', now: '57' },
  { label: 'New paid members a month, observed-survival churn', was: '61', now: '68' },
];

/** What this does NOT establish. Stated plainly, because a closed ticket hides caveats. */
const LIMITS = [
  'None of it is reconciled against QuickBooks account 4300. That is C0.7 and is open.',
  'The schedule counts and nominal amounts in the turnaround plan are still the 21 October '
    + 'pull. The December read found 138 billing and 72 collecting against the 124 recorded '
    + 'there, so that decay curve is now documented in code as a shape, not a forecast.',
  'The processor reports the status of a failure, not its cause. We know the book is '
    + 'failing 61% of attempted dollars; we do not know how much of that is recoverable.',
  'The two-route agreement on 39.0% is corroboration, not proof: the ReverseNSF dollars '
    + 'were totaled over the December sweep rather than the October one.',
  'Whether the subscribers survive a sunset cannot be measured at all. It is the single '
    + 'largest financial risk in the plan and it is a business decision.',
];

/** Verification evidence, so the close is reviewable rather than asserted. */
const EVIDENCE = [
  { what: 'Tests', detail: '96 tests across the schedule health, origin, cost seed and cost model suites, plus 14 new realization tests' },
  { what: 'Mutation checks', detail: 'Reverting the rate without recomputing fails 8 of 14; breaking one derived figure fails 2. Four mutants killed on the earlier suites.' },
  { what: 'CI', detail: 'All 10 required checks green on the final PR, 64,891 tests' },
  { what: 'Production reads', detail: 'Every suspend verified by an independent status read afterwards' },
  { what: 'Idempotency', detail: 'Each suspend pass was run twice; the second run found nothing Active and changed nothing' },
  { what: 'Cleanup', detail: 'Every script shipped to the production host and container was removed and the removal verified' },
];

/** Guard: the one-pager claims a count of suspends. Make the parts add up. */
function assertSuspendsAddUp() {
  const parts = COUNTS.suspendedByRule + COUNTS.suspendedByDecision;
  if (parts !== COUNTS.suspendedTotal) {
    throw new Error(`suspends do not add up: ${COUNTS.suspendedByRule} by rule + `
      + `${COUNTS.suspendedByDecision} by decision = ${parts}, but total says `
      + `${COUNTS.suspendedTotal}`);
  }
  return COUNTS.suspendedTotal;
}

/** Guard: the health split must account for every billed schedule. */
function assertHealthCoversTheBook() {
  const summed = HEALTH.reduce((a, h) => a + h.value, 0);
  if (summed !== COUNTS.billed) {
    throw new Error(`health split sums to ${summed} but the book is ${COUNTS.billed} `
      + 'schedules. One of them is wrong.');
  }
  return summed;
}

/** Guard: the realization rate must reproduce from its own dollars, both old and new. */
function assertRealizationReproduces() {
  const now = REALIZATION.settled / REALIZATION.attempted;
  if (Math.abs(now - 0.390) > 0.0015) {
    throw new Error(`stated rate ${REALIZATION.rate} does not reproduce from `
      + `${REALIZATION.settled}/${REALIZATION.attempted} = ${now.toFixed(4)}`);
  }
  const old = REALIZATION.wasSettled / REALIZATION.wasAttempted;
  if (Math.abs(old - 0.463) > 0.0015) {
    throw new Error(`the superseded rate ${REALIZATION.was} does not reproduce from its own `
      + `figures: ${old.toFixed(4)}`);
  }
  const adjusted = REALIZATION.wasSettled / REALIZATION.adjustedAttempted;
  if (Math.abs(adjusted - 0.390) > 0.0015) {
    throw new Error('the claim that adding ReverseNSF back to the October window also gives '
      + `39.0% does not hold: ${adjusted.toFixed(4)}`);
  }
  return { now, old, adjusted };
}

/** Guard: the committed figure must be the one the windows table marks as committed. */
function assertCommittedFigureMatchesItsWindow() {
  const committed = WINDOWS.find((w) => /committed/i.test(w.label));
  if (!committed) throw new Error('no window is marked as the committed one');
  const stated = Number(VERDICT.monthly.replace(/[$,]/g, ''));
  if (committed.value !== stated) {
    throw new Error(`the verdict says ${VERDICT.monthly} but the committed window says `
      + `${committed.value}`);
  }
  return stated;
}

module.exports = {
  TICKET, VERDICT, WINDOWS, HEALTH, COUNTS, REALIZATION, BUGS, PRODUCTION,
  DECISION, SHIPPED, CONSEQUENCES, LIMITS, EVIDENCE,
  assertSuspendsAddUp, assertHealthCoversTheBook, assertRealizationReproduces,
  assertCommittedFigureMatchesItsWindow,
};
