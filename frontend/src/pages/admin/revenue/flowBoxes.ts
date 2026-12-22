import type { FlowKey } from './screens';
import { isMeasured, type RevenueSummary, type SummaryField, type SummaryFieldKey } from './revenueSummary';

/**
 * RV2.2: what each flow-strip box says, as a pure function of the summary (spec section 4, design #flow).
 *
 * The rule that matters: a number nobody measured is never shown as a number. Loading says
 * "Loading", a failed request says "Unavailable", a field the source could not measure says
 * "Not measured" with the reason as its hint. None of them is ever "0".
 */
export interface BoxText { value: string; sub: string; hint?: string }

const NOT_MEASURED = 'Not measured';
const count = (n: number) => n.toLocaleString('en-US');
const usd = (cents: number) => `$${Math.round(cents / 100).toLocaleString('en-US')}`;
const fmt = (f: SummaryField | undefined) => (isMeasured(f) ? (f.unit === 'usd_cents' ? usd(f.value) : count(f.value)) : NOT_MEASURED);
const hintOf = (...fs: Array<SummaryField | undefined>) => fs.map((f) => (f && !isMeasured(f) ? f.notMeasured : '')).filter(Boolean).join('; ') || undefined;

/** The summary fields behind each box: the main one first. A box shows when the viewer received any of them. */
export const BOX_FIELDS: Record<FlowKey, readonly SummaryFieldKey[]> = {
  visitors: ['visitors30d'],
  leads: ['leadsTotal', 'queuePending'],
  openPipeline: ['pipelineOpen', 'pipelineWeighted'],
  enterprise: ['enterpriseInFlight', 'enterpriseSigned'],
  collected: ['cashCollected30d', 'cashNet30d'],
  bookedPerYear: ['bookedAnnualized'],
};

export function boxIsReturned(key: FlowKey, s: RevenueSummary): boolean {
  return BOX_FIELDS[key].some((k) => s.fields[k] !== undefined);
}

export function boxText(key: FlowKey, s: RevenueSummary): BoxText {
  const f = s.fields;
  switch (key) {
    case 'visitors':
      return { value: fmt(f.visitors30d), sub: 'last 30 days', hint: hintOf(f.visitors30d) };
    case 'leads': {
      const queue = f.queuePending;
      // A queue reviewer without the leads section sees the queue as the box's number.
      if (!f.leadsTotal) return { value: fmt(queue), sub: 'to review', hint: hintOf(queue) };
      const sub = queue === undefined ? 'all leads' : isMeasured(queue) ? `+${count(queue.value)} to review` : 'review queue not measured';
      return { value: fmt(f.leadsTotal), sub, hint: hintOf(f.leadsTotal, queue) };
    }
    case 'openPipeline':
      return { value: fmt(f.pipelineOpen), sub: isMeasured(f.pipelineWeighted) ? `${fmt(f.pipelineWeighted)} weighted` : 'weighted not measured', hint: hintOf(f.pipelineOpen, f.pipelineWeighted) };
    case 'enterprise':
      return {
        value: isMeasured(f.enterpriseInFlight) ? `${count(f.enterpriseInFlight.value)} in flight` : NOT_MEASURED,
        sub: isMeasured(f.enterpriseSigned) ? `${count(f.enterpriseSigned.value)} signed` : 'signed not measured',
        hint: hintOf(f.enterpriseInFlight, f.enterpriseSigned),
      };
    case 'collected':
      return { value: fmt(f.cashCollected30d), sub: isMeasured(f.cashNet30d) ? `net ${fmt(f.cashNet30d)}, 30 days` : 'net not measured', hint: hintOf(f.cashCollected30d, f.cashNet30d) };
    case 'bookedPerYear':
      return { value: fmt(f.bookedAnnualized), sub: 'annualized', hint: hintOf(f.bookedAnnualized) };
    default:
      return { value: NOT_MEASURED, sub: '' };
  }
}

export const LOADING_TEXT: BoxText = { value: 'Loading', sub: '' };
export const UNAVAILABLE_TEXT: BoxText = { value: 'Unavailable', sub: 'could not load', hint: 'The summary did not load; open the section for its own numbers.' };
