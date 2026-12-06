/**
 * R28 — what Colaberry Training costs a month, and what it has to earn to cover it.
 *
 * Pure. Every input is passed in, so the arithmetic can be tested without a database.
 *
 * ── THERE IS ONE VIEW, BECAUSE THERE IS ONE AUDIENCE ─────────────────────────────
 *
 * This file used to carry a second, totals-only `summaryView` built by projection rather than
 * by blanking fields, so a name could not appear in it even by accident. That was the right
 * shape for the rule it served: Taiwo on totals, Ali and Ram on per-person pay.
 *
 * Ali narrowed the rule on 2026-12-06 to himself and Ram alone, so nobody is on totals-only
 * and the second view was removed rather than left unreachable. The guarantee it provided is
 * now stronger, and comes from the gate instead of from the shape: a caller who is not one of
 * those two addresses receives a 403 and no payload at all, so there is no sanitized view left
 * to get wrong. `costPanelAccess.ts` records the measurement behind that change.
 *
 * ── PAY IS ENTERED IN THE UNIT IT IS KNOWN IN ────────────────────────────────────────────
 *
 * Ali: "plug in the salary and choose between yearly, hourly, monthly and it can be converted
 * to one costs number." An hourly rate needs hours, so hours per week is an input rather than
 * an assumption baked in here; 52/12 rather than 4, because four-week months lose a fortnight
 * a year.
 */

export type PayUnit = 'yr' | 'mo' | 'hr';
export type Region = 'US' | 'India' | 'Other';
export type Confidence = 'measured' | 'estimate' | 'unknown';

export interface PersonCost {
  id: string;
  name: string;
  role: string;
  region: Region;
  /** As entered, in `unit`. */
  amount: number;
  unit: PayUnit;
  fullTime: boolean;
  /** False for someone excluded from scope: Boston sales, company-wide functions, departed. */
  active: boolean;
  confidence: Confidence;
  /** Why they are excluded, when they are. */
  note?: string;
}

export interface LineCost {
  key: string;
  label: string;
  /** The whole bill, before the training share is applied. */
  monthly: number;
  /** How much of that bill belongs to training, 0-100. */
  sharePct: number;
  confidence: Confidence;
  evidence: string;
}

export interface RevenueLine {
  key: string;
  label: string;
  monthly: number;
  note: string;
}

export interface CostAssumptions {
  burdenUsPct: number;
  burdenIntlPct: number;
  processingPct: number;
  hoursPerWeek: number;
  /** Part-time mentor/instructor commission for the month being modelled. */
  commissionMonthly: number;
}

export interface CostInputs {
  people: PersonCost[];
  lines: LineCost[];
  revenue: RevenueLine[];
  assumptions: CostAssumptions;
}

export interface CostTotals {
  payroll: number;
  commission: number;
  other: number;
  processingFees: number;
  total: number;
  revenue: number;
  /** Positive means a shortfall. */
  gap: number;
  headcount: number;
  payrollSharePct: number;
  byRegion: Record<Region, number>;
}

const REGIONS: Region[] = ['US', 'India', 'Other'];
const round2 = (n: number): number => Math.round(n * 100) / 100;
const num = (n: unknown): number => (Number.isFinite(Number(n)) ? Number(n) : 0);

/**
 * One person's cost to the business for one month, in the unit they are actually paid in.
 *
 * Part-time halves a salary but NOT an hourly rate, because an hourly rate already carries its
 * own hours. Halving it would charge a part-timer a quarter of a full-timer.
 */
export function monthlyCostOf(
  person: Pick<PersonCost, 'amount' | 'unit' | 'fullTime' | 'region'>,
  assumptions: Pick<CostAssumptions, 'hoursPerWeek' | 'burdenUsPct' | 'burdenIntlPct'>,
): number {
  const amount = num(person.amount);
  if (amount <= 0) return 0;

  let base: number;
  if (person.unit === 'yr') base = amount / 12;
  else if (person.unit === 'hr') base = amount * num(assumptions.hoursPerWeek) * 52 / 12;
  else base = amount;

  if (!person.fullTime && person.unit !== 'hr') base *= 0.5;

  const burdenPct = person.region === 'US'
    ? num(assumptions.burdenUsPct)
    : num(assumptions.burdenIntlPct);
  return round2(base * (1 + burdenPct / 100));
}

/** What a cost line actually charges training, after its share. */
export function chargedAmountOf(line: Pick<LineCost, 'monthly' | 'sharePct'>): number {
  return round2(num(line.monthly) * Math.max(0, Math.min(100, num(line.sharePct))) / 100);
}

/** Add it all up. The one place totals are computed, so every view agrees. */
export function computeTotals(inputs: CostInputs): CostTotals {
  const { assumptions } = inputs;
  const byRegion: Record<Region, number> = { US: 0, India: 0, Other: 0 };
  let payroll = 0;
  let headcount = 0;

  for (const p of inputs.people) {
    if (!p.active) continue;
    const cost = monthlyCostOf(p, assumptions);
    payroll += cost;
    byRegion[REGIONS.includes(p.region) ? p.region : 'Other'] += cost;
    if (cost > 0) headcount += 1;
  }

  const other = inputs.lines.reduce((sum, l) => sum + chargedAmountOf(l), 0);
  const revenue = inputs.revenue.reduce((sum, r) => sum + num(r.monthly), 0);
  const commission = num(assumptions.commissionMonthly);
  // Charged on revenue, not on cost: a processor takes its cut of what comes in.
  const processingFees = round2(revenue * num(assumptions.processingPct) / 100);
  const total = round2(payroll + commission + other + processingFees);

  return {
    payroll: round2(payroll),
    commission: round2(commission),
    other: round2(other),
    processingFees,
    total,
    revenue: round2(revenue),
    gap: round2(total - revenue),
    headcount,
    payrollSharePct: total > 0 ? Math.round((payroll / total) * 100) : 0,
    byRegion: {
      US: round2(byRegion.US),
      India: round2(byRegion.India),
      Other: round2(byRegion.Other),
    },
  };
}

/** Revenue needed at a target margin, and the same number as memberships. */
export interface BreakEvenRow {
  label: string;
  revenueNeeded: number;
  gapFromHere: number;
  membershipsAt199: number;
}

export function breakEven(totals: CostTotals): BreakEvenRow[] {
  const at = (margin: number, label: string): BreakEvenRow => {
    const needed = round2(totals.total / (1 - margin));
    return {
      label,
      revenueNeeded: needed,
      gapFromHere: round2(needed - totals.revenue),
      membershipsAt199: Math.ceil(needed / 199),
    };
  };
  return [at(0, 'Break even'), at(0.1, '10% margin'), at(0.2, '20% margin')];
}

/* ── the two views ──────────────────────────────────────────────────────────────────────── */

export interface FullCostView {
  access: 'full';
  canEdit: true;
  totals: CostTotals;
  breakEven: BreakEvenRow[];
  people: Array<PersonCost & { monthlyCost: number }>;
  lines: Array<LineCost & { charged: number }>;
  revenue: RevenueLine[];
  assumptions: CostAssumptions;
}

export function fullView(inputs: CostInputs): FullCostView {
  const totals = computeTotals(inputs);
  return {
    access: 'full',
    canEdit: true,
    totals,
    breakEven: breakEven(totals),
    people: inputs.people.map((p) => ({
      ...p,
      monthlyCost: p.active ? monthlyCostOf(p, inputs.assumptions) : 0,
    })),
    lines: inputs.lines.map((l) => ({ ...l, charged: chargedAmountOf(l) })),
    revenue: inputs.revenue,
    assumptions: inputs.assumptions,
  };
}
