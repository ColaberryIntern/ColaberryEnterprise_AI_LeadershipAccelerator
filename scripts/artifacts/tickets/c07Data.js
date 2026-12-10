/**
 * C0.7 - account 4300, measured from the payment processor.
 *
 * NO CUSTOMER NAMES, EMAILS OR SCHEDULE IDS IN THIS FILE. This repository is public.
 * The four students whose payments are traceable placement fees are counted, never named;
 * their names already live in turnaroundData.js ACCOUNT_4300.namedPayers and are not
 * duplicated here. Per-payer detail belongs in Basecamp.
 *
 * WHAT THIS IS, AND WHAT IT IS NOT.
 * The ticket asks for the QuickBooks transaction detail for account 4300 with payee and
 * memo. That report has not arrived. This file does not pretend otherwise and does not
 * estimate the categories, which the ticket's execution prompt forbids. What it does is
 * bound the unknown from the only source that exists: PaySimple's own payment history,
 * read charge by charge over the ticket's window. That turns "89% of this account is
 * unexplained" into a measured split with one residual of known size, so the account can
 * be described honestly to Ram while the ledger is still outstanding.
 */

/* ── the ticket ────────────────────────────────────────────────────────────── */

const TICKET = {
  code: 'C0.7',
  id: 10433141006,
  title: 'Obtain and reconcile the QuickBooks transaction detail for account 4300',
  url: 'https://app.basecamp.com/3945211/buckets/7463955/todos/10433141006',
  list: '00 - Control, Source of Truth & Governance',
  priority: 'P0, escalated 2026-12-07 against Ram\'s "how much we spend, how much we earn"',
  dueOn: '2026-12-10',
};

/* ── sources ───────────────────────────────────────────────────────────────── */

const PNL_SRC = 'School monthly p&l.xlsx, ACCRUAL basis, received 2026-10-21';

const PROCESSOR_SRC = 'PaySimple /v4/payment, the complete 13,063-payment account history '
  + 'read charge by charge and filtered client-side to the window, measured 2026-12-08 Central';

const MAIL_SRC = 'Gmail API read with the repository\'s own OAuth credentials, 2026-12-08 Central';

/**
 * Two API behaviors that would each have produced a wrong answer silently. Both were
 * probed, not assumed, and the probe is the reason the numbers below can be trusted.
 */
const METHOD_TRAPS = [
  {
    trap: 'The date filters do nothing.',
    detail: 'GET /v4/payment accepts fromcreatedon and tocreatedon and SILENTLY IGNORES '
      + 'them. Two different ranges returned identical TotalItems and the same 2021 record. '
      + 'Every date bound in this file is therefore applied client-side on PaymentDate and '
      + 'ActualSettledDate, which the API does return.',
  },
  {
    trap: 'Any single ordering stops at 10,000 records.',
    detail: 'The account history is 13,063 payments. Paging stops dead at 10,000 whatever '
      + 'the page size, so a naive pull is short by 3,063 and understates every total with '
      + 'no error raised. This measurement pulls newest-first AND oldest-first and unions '
      + 'by payment id, giving 13,063 distinct records with a 6,937-record overlap.',
  },
];

/* ── what the ledger says, and what the processor says ─────────────────────── */

const MONTHS = ['2026-01', '2026-02', '2026-03', '2026-04',
  '2026-05', '2026-06', '2026-07', '2026-08'];

/** Account 4300 as the P&L reports it. Accrual basis, which is the whole difficulty. */
const PNL_4300 = {
  '2026-01': 18368, '2026-02': 18522, '2026-03': 20746, '2026-04': 30683,
  '2026-05': 13560, '2026-06': 15326, '2026-07': 20698, '2026-08': 13939,
};

/**
 * Settled cash at the processor, split by what was sold rather than how it was collected.
 *
 * `isa` is removed FIRST and deliberately, because collection mechanism is not product:
 * the two largest placement-fee payers collect through recurring schedules, so a split on
 * "has a recurring schedule" alone would file their placement fees as subscriptions.
 *
 * `recurring` and `oneoff` are everything else, divided by whether the charge hangs off a
 * recurring schedule. That is a MECHANISM split, honestly labeled: a one-off $500 could be
 * an enrollment down payment or a subscriber catching up. Only payee and memo can close
 * that gap, which is exactly what the outstanding report carries.
 *
 * `allStatuses` is every charge attempted in the month in any state, settled or not. It is
 * here so the April question can be tested against the whole processor, not just the part
 * that cleared.
 */
const MEASURED = {
  '2026-01': { isa: 1916.67, recurring: 9917.46, oneoff: 5060.00, settled: 16894.13, allStatuses: 33448.17, n: 53 },
  '2026-02': { isa: 1916.67, recurring: 12210.46, oneoff: 903.00, settled: 15030.13, allStatuses: 44185.17, n: 62 },
  '2026-03': { isa: 1916.67, recurring: 11311.46, oneoff: 3908.03, settled: 17136.16, allStatuses: 46085.20, n: 62 },
  '2026-04': { isa: 1916.67, recurring: 10851.28, oneoff: 3418.00, settled: 16185.95, allStatuses: 31560.24, n: 58 },
  '2026-05': { isa: 1916.67, recurring: 10258.46, oneoff: 649.00, settled: 12824.13, allStatuses: 31029.24, n: 52 },
  '2026-06': { isa: 2793.96, recurring: 10084.46, oneoff: 1192.00, settled: 14070.42, allStatuses: 30249.24, n: 59 },
  '2026-07': { isa: 1916.67, recurring: 10503.46, oneoff: 12953.80, settled: 25373.93, allStatuses: 47683.75, n: 106 },
  '2026-08': { isa: 2916.67, recurring: 10573.46, oneoff: 3984.00, settled: 17474.13, allStatuses: 37046.09, n: 76 },
};

const TOTALS = {
  isa: 17210.65,
  recurring: 85710.50,
  oneoff: 32067.83,
  settled: 134988.98,
  pnl: 151842,
  residual: 16853.02,
  settledPayments: 528,
  historyPulled: 13063,
  get residualPctOfPnl() { return (100 * this.residual) / this.pnl; },
  get isaPctOfSettled() { return (100 * this.isa) / this.settled; },
  src: PROCESSOR_SRC,
};

/** Every processor state in the window. Returns dwarf everything except settled cash. */
const STATUS_TOTALS = {
  Settled: 134988.98,
  Returned: 97931.82,
  ReverseNSF: 36107.41,
  Failed: 21961.25,
  Reversed: 4635.00,
  ChargeBack: 2363.64,
  RefundSettled: 1948.00,
  Voided: 1351.00,
  src: PROCESSOR_SRC,
};

/* ── the composition, against what was previously only estimated ───────────── */

/**
 * The C0.6 model guessed these shares. The guess was close, which is worth saying plainly:
 * the correction here is that the shares are now measured, not that the old picture was
 * wrong. ISA landed on the nose; the recurring/one-off boundary moved about seven points.
 */
const COMPOSITION = [
  { what: 'Recurring drafts, not placement fees', measured: 85710.50, estimated: 0.63 },
  { what: 'One-off payments, not placement fees', measured: 32067.83, estimated: 0.16 },
  { what: 'Traceable placement fees, four payers', measured: 17210.65, estimated: 0.113 },
  { what: 'Residual the ledger alone can explain', measured: 16853.02, estimated: 0.10 },
];

/* ── April, which is the month the ticket singles out ──────────────────────── */

const APRIL = {
  pnl: 30683,
  settled: 16185.95,
  gapVsSettled: 14497.05,
  allStatuses: 31560.24,
  gapVsAllStatuses: -877.24,
  shareOfResidual: 0.86,
  /**
   * A false lead, recorded because it is the conclusion a careful reader reaches next and
   * it is wrong. April's booked figure sits within $877 of April's GROSS attempted charges,
   * which invites "April was booked gross, before returns". Test it on January and it dies:
   * January's gross is $33,448 against $18,368 booked, an overshoot of $15,080. One month
   * agreeing is a coincidence, not a mechanism.
   */
  grossTheory: {
    claim: 'April was booked gross, before returns were netted off.',
    verdict: 'DISPROVED',
    why: 'January gross is $33,448 against $18,368 booked, an overshoot of $15,080. '
      + 'If 4300 were booked gross, January would be the same shape as April. It is not.',
    januaryGross: 33448.17,
    januaryPnl: 18368,
  },
  src: PROCESSOR_SRC,
};

/**
 * The finding that actually answers the ticket's decision question.
 *
 * The residual runs in BOTH directions: the ledger over-records January to June by $25,064
 * and UNDER-records July and August by $8,211. An unfound revenue stream could only ever
 * add in one direction. A timing or accrual difference is the only shape that does both.
 */
const RESIDUAL_SHAPE = {
  overRecordedJanToJun: 25064.08,
  underRecordedJulToAug: 8211.06,
  net: 16853.02,
  inference: 'The residual behaves like accrual timing, not like a revenue stream nobody '
    + 'has found. That is an inference from the sign pattern, not a proven cause.',
  confidence: 'strong but unproven, and it is the ledger memo that would settle it',
  src: PROCESSOR_SRC,
};

/* ── the request, and the proof about its history ──────────────────────────── */

/**
 * The receipt status, proved rather than assumed, because the ticket has twice been wrong
 * about what was sent.
 */
const RECEIPT = {
  reportArrived: false,
  lastMailFromEither: '2026-10-21',
  daysSilent: 48,
  proof: 'A sender search over the two accounting addresses since 2026-11-01 returns zero. '
    + 'The control, the same search with no date bound, returns their mail correctly: five '
    + 'messages, newest 2026-10-21, one carrying the monthly P&L. The gap is real and not a '
    + 'broken query.',
  /**
   * Both earlier requests record Ali as BCC. Neither is in his mailbox, searched including
   * spam and trash. That is either a BCC that never landed or a send that never happened,
   * and it cannot be settled now: Mandrill's searchable window is about 30 days and both
   * sends predate it, while the identifier the 27 October comment recorded is an SMTP queue
   * id, not a Mandrill message id, so it cannot be looked up at all.
   */
  earlierSendsUnverifiable: true,
  acknowledgmentNotFound: 'The 2 November comment states the 27 October request was '
    + 'acknowledged on 29 October. No such message exists in Gmail. It may have come by '
    + 'another channel; only Gmail was checked.',
  src: MAIL_SRC,
};

/** The escalation sent while this measurement was running. */
const ESCALATION = {
  sentOn: '2026-12-08',
  channel: 'send-as-Ali through the production kit, plain text, signature applied once',
  recipients: 'the two accounting addresses, copying Ram and accounting, Ali BCC',
  smtpQueueId: '8D1E01005084',
  idKind: 'SMTP queue id, NOT a Mandrill message id. The distinction is recorded because '
    + 'conflating the two is what made the 27 October send unverifiable.',
  deadlineAsked: '2026-12-09',
  writtenToStandAlone: 'It assumes nothing about the earlier two arriving and restates the '
    + 'whole request, so a recipient who never saw them can act from it alone.',
  accepted: 5,
  rejected: 0,
};

/**
 * The decision this artifact exists to enable, in the ticket's own words: "Whether the
 * income line is a receivable winding down or a subscription book that can cancel. Those
 * imply opposite plans."
 *
 * The measurement answers it. The receivable is real but small and nearly over; the bulk
 * of the account is recurring collection, which has the opposite risk shape. The honest
 * qualifier is that one-off charges are split by mechanism, so part of that 21% is
 * enrollment tuition rather than subscription.
 */
const PLAN_IMPLICATION = {
  verdict: 'Not a receivable winding down.',
  points: [
    'Placement fees are 11.3% of the account and are nearly finished. The model carries '
      + 'the run-off separately at $3,072 realistic remaining, zero by May 2027.',
    'Recurring drafts are 56.4%, collected on schedules that run for years. That book does '
      + 'not wind down on a timetable; it continues until subscribers stop it.',
    'So the planning question is not when the receivable ends. It is what subscribers still '
      + 'receive, and what happens to them at the sunset.',
  ],
  caution: 'One-off charges, 21.1%, are split by collection mechanism. Some are enrollment '
    + 'tuition rather than subscription, and only the memo column separates them.',
  isaRunoffRealisticRemaining: 3072,
  isaRunoffZeroBy: 'May 2027',
};

/** What the outstanding report still has to explain, stated as a bounded list. */
const STILL_UNKNOWN = [
  { what: 'The $16,853 residual, 11.1% of the account', needs: 'payee and memo' },
  { what: 'Whether April is cash or a timing entry', needs: 'April transaction detail' },
  { what: 'Which one-off charges are enrollment down payments versus subscription catch-up',
    needs: 'memo text' },
];

const LIMITS = [
  'The P&L is accrual basis and the processor is cash. A month-by-month tie was never the '
    + 'right expectation; the eight-month total and the shape of the differences are.',
  'The recurring versus one-off split is by collection mechanism, not by product. Only the '
    + 'memo column can turn it into a product split.',
  'Google Drive was not searched. The repository credentials carry Gmail scope only, so a '
    + 'report delivered by Drive rather than email would not have been seen.',
  'Three acceptance criteria out of four still require the report itself. This measurement '
    + 'bounds the unknown; it does not close the ticket.',
];

/* ── guards: the file must agree with itself and with what is committed ────── */

/** Every month's three product buckets must sum to that month's settled cash. */
function assertMonthsAddUp() {
  for (const mo of MONTHS) {
    const m = MEASURED[mo];
    const sum = Math.round((m.isa + m.recurring + m.oneoff) * 100) / 100;
    if (Math.abs(sum - m.settled) > 0.01) {
      throw new Error(`c07: ${mo} buckets sum to ${sum} but settled is ${m.settled}`);
    }
  }
  return MONTHS.length;
}

/** The monthly series must sum to the stated totals. No hand-typed total survives this. */
function assertTotalsReproduce() {
  const acc = { isa: 0, recurring: 0, oneoff: 0, settled: 0, pnl: 0, n: 0 };
  for (const mo of MONTHS) {
    acc.isa += MEASURED[mo].isa;
    acc.recurring += MEASURED[mo].recurring;
    acc.oneoff += MEASURED[mo].oneoff;
    acc.settled += MEASURED[mo].settled;
    acc.pnl += PNL_4300[mo];
    acc.n += MEASURED[mo].n;
  }
  const near = (a, b, label) => {
    if (Math.abs(a - b) > 0.02) throw new Error(`c07: ${label} is ${b}, months give ${a}`);
  };
  near(acc.isa, TOTALS.isa, 'TOTALS.isa');
  near(acc.recurring, TOTALS.recurring, 'TOTALS.recurring');
  near(acc.oneoff, TOTALS.oneoff, 'TOTALS.oneoff');
  near(acc.settled, TOTALS.settled, 'TOTALS.settled');
  near(acc.pnl, TOTALS.pnl, 'TOTALS.pnl');
  if (acc.n !== TOTALS.settledPayments) {
    throw new Error(`c07: payment count ${TOTALS.settledPayments} but months give ${acc.n}`);
  }
  return acc;
}

/** The residual is a subtraction, never a figure anyone typed. */
function assertResidualIsASubtraction() {
  const want = Math.round((TOTALS.pnl - TOTALS.settled) * 100) / 100;
  if (Math.abs(want - TOTALS.residual) !== 0) {
    throw new Error(`c07: residual stated ${TOTALS.residual}, subtraction gives ${want}`);
  }
  let pos = 0; let neg = 0;
  for (const mo of MONTHS) {
    const r = PNL_4300[mo] - MEASURED[mo].settled;
    if (r > 0) pos += r; else neg += r;
  }
  const near = (a, b, l) => {
    if (Math.abs(a - b) > 0.02) throw new Error(`c07: ${l} stated ${b}, computed ${a}`);
  };
  near(pos, RESIDUAL_SHAPE.overRecordedJanToJun, 'overRecordedJanToJun');
  near(-neg, RESIDUAL_SHAPE.underRecordedJulToAug, 'underRecordedJulToAug');
  near(pos + neg, RESIDUAL_SHAPE.net, 'RESIDUAL_SHAPE.net');
  return { pos, neg };
}

/**
 * The residual must keep running in both directions. If a later re-measurement makes it
 * one-signed, the central inference in this file is void and must not survive silently.
 */
function assertResidualIsTwoSided() {
  if (RESIDUAL_SHAPE.overRecordedJanToJun <= 0 || RESIDUAL_SHAPE.underRecordedJulToAug <= 0) {
    throw new Error('c07: the residual is no longer two-sided, so the timing inference '
      + 'no longer follows and RESIDUAL_SHAPE.inference must be rewritten');
  }
  return true;
}

/** April must still dominate the residual, and the gross theory must still be dead. */
function assertAprilIsTheResidual() {
  const share = (PNL_4300['2026-04'] - MEASURED['2026-04'].settled) / TOTALS.residual;
  if (Math.abs(share - APRIL.shareOfResidual) > 0.01) {
    throw new Error(`c07: April share of residual computes to ${share.toFixed(3)}, `
      + `stated ${APRIL.shareOfResidual}`);
  }
  if (MEASURED['2026-01'].allStatuses - PNL_4300['2026-01'] < 10000) {
    throw new Error('c07: January gross no longer overshoots its booked figure, so the '
      + 'gross theory is not disproved and APRIL.grossTheory must be revisited');
  }
  if (APRIL.grossTheory.verdict !== 'DISPROVED') {
    throw new Error('c07: the gross theory verdict changed without its evidence changing');
  }
  return share;
}

/** Settled cash must be the largest processor state, or the window is mis-scoped. */
function assertSettledIsTheBiggestState() {
  const entries = Object.entries(STATUS_TOTALS).filter(([, v]) => typeof v === 'number');
  const top = entries.sort((a, b) => b[1] - a[1])[0][0];
  if (top !== 'Settled') throw new Error(`c07: largest processor state is ${top}, not Settled`);
  if (Math.abs(STATUS_TOTALS.Settled - TOTALS.settled) > 0.01) {
    throw new Error('c07: the status table and the product table disagree on settled cash');
  }
  return top;
}

/** The ticket is not closeable while any criterion still needs the report. */
function assertTicketStaysOpen() {
  if (RECEIPT.reportArrived) {
    throw new Error('c07: if the report has arrived this file is stale, reconcile it for real');
  }
  if (!STILL_UNKNOWN.length) {
    throw new Error('c07: nothing is listed as unknown, which cannot be true while the '
      + 'transaction detail is outstanding');
  }
  return STILL_UNKNOWN.length;
}

module.exports = {
  TICKET, PNL_SRC, PROCESSOR_SRC, MAIL_SRC, METHOD_TRAPS,
  MONTHS, PNL_4300, MEASURED, TOTALS, STATUS_TOTALS, COMPOSITION,
  APRIL, RESIDUAL_SHAPE, RECEIPT, ESCALATION, PLAN_IMPLICATION, STILL_UNKNOWN, LIMITS,
  assertMonthsAddUp, assertTotalsReproduce, assertResidualIsASubtraction,
  assertResidualIsTwoSided, assertAprilIsTheResidual, assertSettledIsTheBiggestState,
  assertTicketStaysOpen,
};
