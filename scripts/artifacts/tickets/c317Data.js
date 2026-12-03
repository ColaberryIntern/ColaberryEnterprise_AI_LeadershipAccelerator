/**
 * C3.17 - Knimbus AI FDE Internships: does Rs 60,000 per student survive the revenue split, the
 * batch discounts and the cost of delivering it?
 *
 * One data module, read by both PDFs, so a number on the one-page visual cannot drift from the
 * same number in the document.
 *
 * ## What is measured and what is not
 *
 * The PRICE, the BATCH SIZES, the PROGRAM SHAPE and the COMMITMENTS are measured: they are
 * quoted from the 2 Dec 2026 thread between Tarun Arora (Knimbus) and Rama Mohan.
 *
 * Every DELIVERY COST RATE is an estimate. No India trainer or mentor rate exists anywhere
 * readable: the R28 cost panel (backend/src/services/revenueRoom/costInputsSeed.ts) records that
 * 79% of its own cost base is estimate and that payroll lives only in Paychex. The rates below sit
 * inside that panel's India salaried band (USD 1,000 to 4,000 a month) and are there to be
 * replaced by Rama Mohan's real numbers. `assertEveryRateIsLabeled()` fails the build if a cost
 * line is added without saying which kind of number it is.
 *
 * ## Failure modes this module handles
 *
 * - A cost line with no confidence label, or a scenario with a share or discount outside 0..1:
 *   the build throws and names the line.
 * - A rendered figure that disagrees with the model: both renderers call `scenario()` rather than
 *   carrying their own arithmetic.
 *
 * It does not handle: a currency move (FX is a single labeled assumption), GST treatment beyond
 * "plus taxes" (GST is excluded from revenue entirely), or anything about the GCC staffing line,
 * which is C3.16.
 */

const AS_OF = '2 December 2026';
const SESSION = 'CC-20261202-kn7b';
const TICKET_URL = 'https://3.basecamp.com/3945211/buckets/7463955/todos/10569948724';

/** Rupees per US dollar. An assumption, used only to give a USD reading alongside the INR. */
const FX = 88;

/* ------------------------------------------------------------------ *
 * What is fixed by the thread (measured)
 * ------------------------------------------------------------------ */

const DEAL = {
  listPrice: 60000,
  taxNote: 'plus taxes (Tarun, 2 Dec). GST is collected and remitted, so it is excluded from revenue here.',
  batches: [300, 500],
  weeks: 8,
  shape: 'Four weeks of mentored applied-AI training, then four weeks on a live company project, ending in a demo day.',
  start: 'April 2027',
  committed: [
    'Rs 60,000 for the 8-week program, including the live internship component (Rama Mohan, 2 Dec, agreed on the call)',
    'Colaberry designs the complete curriculum and provides experienced industry trainers (Rama Mohan, 2 Dec)',
    'Colaberry brings partner companies to run live internship projects (Rama Mohan, 2 Dec)',
  ],
  open: [
    'The revenue split. Tarun: "We would share the revenue between us." No figure on either side.',
    'The batch discount. Tarun: "further discounts based on batch size." No schedule.',
    'Who sources 60 to 100 live projects, and what a partner company is asked to give.',
    'Whether students carry their own Claude Code seat and API key, as our own interns do.',
  ],
};

/* ------------------------------------------------------------------ *
 * Delivery cost lines (all estimates unless marked)
 * ------------------------------------------------------------------ */

/**
 * kind: 'perHead'  -> headcount = ceil(students / ratio), cost = headcount * monthly * months
 *       'perStudent' -> cost = students * amount
 *       'fixed'     -> cost = amount, once per batch
 */
const COST_LINES = [
  { key: 'trainers', label: 'Lead trainers (weeks 1 to 4, live sessions)', kind: 'perHead',
    ratio: 100, monthly: 200000, months: 1.5, confidence: 'estimate',
    basis: '1 per 100 students in live classes; Rs 2,00,000 a month (about USD 2,270); 2 weeks prep plus 4 weeks teaching.' },
  { key: 'mentors', label: 'Project mentors (weeks 5 to 8, live projects)', kind: 'perHead',
    ratio: 25, monthly: 100000, months: 1.25, confidence: 'estimate',
    basis: '1 per 25 students, about five project teams each; Rs 1,00,000 a month (about USD 1,140); 4 weeks plus demo day.' },
  { key: 'liaison', label: 'Industry liaison (sourcing and running live projects)', kind: 'perHead',
    ratio: 150, monthly: 120000, months: 2.5, confidence: 'estimate',
    basis: '1 per 150 students across the whole run. The least certain line: nobody has priced sourcing 60 to 100 company projects.' },
  { key: 'coordinator', label: 'Program coordinator', kind: 'perHead',
    ratio: 250, monthly: 80000, months: 2.5, confidence: 'estimate',
    basis: '1 per 250 students; onboarding, attendance, institution contact.' },
  { key: 'curriculum', label: 'Curriculum adaptation to 8 weeks and the platform tracks', kind: 'fixed',
    amount: 500000, confidence: 'estimate',
    basis: 'One-time per batch at this size. The Forward Deployed AI Engineer curriculum exists; this is the cut to 8 weeks plus the Google, Claude, Amazon and Sarvam tracks.' },
  { key: 'platform', label: 'Platform, hosting and model usage', kind: 'perStudent',
    amount: 1000, confidence: 'estimate',
    basis: 'Generous. Measured agent LLM spend is about USD 14 a month across all products today (R28 panel), so this is headroom, not a forecast.' },
  { key: 'certificate', label: 'Internship certificate issuance', kind: 'perStudent',
    amount: 400, confidence: 'estimate',
    basis: 'Credly is in use for student certificates; its per-badge cost is not readable from email.' },
];

/* ------------------------------------------------------------------ *
 * Scenarios
 * ------------------------------------------------------------------ */

/** Colaberry's share of net revenue. The 30% Ram set on 27 Oct does not say whose 30% it is. */
const SHARES = [
  { share: 0.7, label: 'Colaberry 70 / Knimbus 30', note: 'Ram\'s 27 Oct 30% read as Knimbus\'s cut' },
  { share: 0.5, label: 'Colaberry 50 / Knimbus 50', note: 'an even split' },
  { share: 0.3, label: 'Colaberry 30 / Knimbus 70', note: 'the same 30% read the other way' },
];
const DISCOUNTS = [0, 0.15, 0.25];

/** Stress case: a hands-on internship may need one mentor per 10, not per 25. */
const STRESS = { key: 'mentors', ratio: 10, label: 'Mentors at 1 per 10 instead of 1 per 25' };

/* ------------------------------------------------------------------ *
 * The model
 * ------------------------------------------------------------------ */

function lineCost(line, students) {
  if (line.kind === 'perHead') {
    const heads = Math.ceil(students / line.ratio);
    return { heads, cost: heads * line.monthly * line.months };
  }
  if (line.kind === 'perStudent') return { heads: null, cost: students * line.amount };
  if (line.kind === 'fixed') return { heads: null, cost: line.amount };
  throw new Error(`cost line ${line.key} has unknown kind ${line.kind}`);
}

function deliveryCost(students, overrides = {}) {
  const rows = COST_LINES.map((l) => {
    const line = overrides[l.key] ? { ...l, ...overrides[l.key] } : l;
    return { key: l.key, label: l.label, confidence: l.confidence, ...lineCost(line, students) };
  });
  const total = rows.reduce((s, r) => s + r.cost, 0);
  return { rows, total, perStudent: total / students };
}

/**
 * One scenario. Revenue is net of discount and before GST; Colaberry's revenue is its share of
 * that; margin is what is left after delivery.
 */
function scenario({ students, share, discount, overrides }) {
  if (!(share > 0 && share <= 1)) throw new Error(`share ${share} is outside 0..1`);
  if (!(discount >= 0 && discount < 1)) throw new Error(`discount ${discount} is outside 0..1`);
  const netPrice = DEAL.listPrice * (1 - discount);
  const gross = netPrice * students;
  const colaberry = gross * share;
  const cost = deliveryCost(students, overrides);
  const margin = colaberry - cost.total;
  return {
    students, share, discount, netPrice, gross, colaberry,
    cost: cost.total, costPerStudent: cost.perStudent,
    margin, marginPct: colaberry > 0 ? margin / colaberry : 0,
    perStudentToUs: netPrice * share,
  };
}

/** The lowest Colaberry share that still covers delivery, at a given size and discount. */
function breakEvenShare(students, discount, overrides) {
  const c = deliveryCost(students, overrides).total;
  return c / (DEAL.listPrice * (1 - discount) * students);
}

function grid(students, overrides) {
  return SHARES.map((s) => ({
    ...s,
    cells: DISCOUNTS.map((d) => scenario({ students, share: s.share, discount: d, overrides })),
  }));
}

const STRESS_OVERRIDES = { [STRESS.key]: { ratio: STRESS.ratio } };

/* ------------------------------------------------------------------ *
 * Guards
 * ------------------------------------------------------------------ */

function assertEveryRateIsLabeled() {
  const allowed = new Set(['measured', 'estimate']);
  for (const l of COST_LINES) {
    if (!allowed.has(l.confidence)) throw new Error(`cost line ${l.key} has no confidence label`);
    if (!l.basis || l.basis.length < 20) throw new Error(`cost line ${l.key} does not say where its number came from`);
  }
  return COST_LINES.length;
}

/* ------------------------------------------------------------------ *
 * Formatting
 * ------------------------------------------------------------------ */

/** Indian grouping: 12,34,567. */
function inr(n) {
  const neg = n < 0; const s = String(Math.round(Math.abs(n)));
  const last3 = s.slice(-3); const rest = s.slice(0, -3);
  const grouped = rest ? rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' + last3 : last3;
  return (neg ? '-' : '') + 'Rs ' + grouped;
}
/** Lakhs, one decimal: Rs 12.3 L. */
function lakh(n) { return (n < 0 ? '-' : '') + 'Rs ' + (Math.abs(n) / 100000).toFixed(1) + ' L'; }
function usd(n) { return (n < 0 ? '-' : '') + 'USD ' + Math.round(Math.abs(n) / FX).toLocaleString('en-US'); }
function pct(x) { return Math.round(x * 100) + '%'; }

module.exports = {
  AS_OF, SESSION, TICKET_URL, FX, DEAL, COST_LINES, SHARES, DISCOUNTS, STRESS, STRESS_OVERRIDES,
  deliveryCost, scenario, breakEvenShare, grid, assertEveryRateIsLabeled,
  inr, lakh, usd, pct,
};
