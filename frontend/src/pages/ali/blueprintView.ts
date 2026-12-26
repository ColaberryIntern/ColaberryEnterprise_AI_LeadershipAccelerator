import type { BlueprintInputs, SelectedOpportunity } from '../../services/aliCardApi';
import { RETURN_LIMITS, computeReturn, type ReturnFigures } from './returnModel';

/**
 * SC4.2: what "Your AI Blueprint" shows (06_EXPERIENCE_SPEC.md Screen 3), as pure functions. Every figure comes from
 * computeReturn over the four inputs on screen (the return model is the only source of figures), and only as staff
 * time recovered (M0 C2): never revenue, never cash savings.
 */
export type ReturnUnit = 'usd' | 'hrs' | 'day' | 'wk';
export const UNITS: ReadonlyArray<{ unit: ReturnUnit; label: string }> = [
  { unit: 'usd', label: 'Dollars' }, { unit: 'hrs', label: 'Hours' }, { unit: 'day', label: 'Workdays' }, { unit: 'wk', label: 'Per week' },
];
export const CAPACITY_LINE = 'This is staff capacity, not cash savings or new revenue. Those are sized together in a discovery call.';
export const DEFAULT_HOURLY_RATE = 30;

export const usd = (n: number): string => `$${Math.round(n).toLocaleString('en-US')}`;
export const whole = (n: number): string => Math.round(n).toLocaleString('en-US');
export const oneDecimal = (n: number): string => n.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/** The hero: the number, in the chosen unit, and the label under it. */
export function heroValue(unit: ReturnUnit, f: ReturnFigures): { value: string; label: string } {
  switch (unit) {
    case 'hrs': return { value: whole(f.hours), label: 'hours recovered each year' };
    case 'day': return { value: oneDecimal(f.workdays), label: 'workdays recovered each year' };
    // Under ten hours a week, a whole number would read "0" or hide most of the change; one decimal keeps it honest.
    case 'wk': return { value: f.perWeek < 10 ? oneDecimal(f.perWeek) : whole(f.perWeek), label: 'hours of repetitive work off the team every week' };
    default: return { value: usd(f.recovered), label: 'of staff time recovered each year' };
  }
}

/** "60 estimates a week, 45 minutes each, at $30 an hour". */
export function inputsLine(i: BlueprintInputs, unit: string): string {
  return `${i.perWeek} ${unit} a week, ${i.minutesEach} minutes each, at $${i.hourlyRate} an hour`;
}

/** The recovery fraction as a whole percent (0.6 reads 60). */
export const recoveryPercent = (i: BlueprintInputs): number => Math.round(i.recovery * 100);

/** The five-row table, in the spec's order. */
export function tableRows(f: ReturnFigures): Array<{ label: string; value: string; key: boolean }> {
  return [
    { label: 'Staff time spent on this today', value: usd(f.current), key: false },
    { label: 'Still done by your people', value: usd(f.remaining), key: false },
    { label: 'Recovered each year', value: usd(f.recovered), key: true },
    { label: 'Hours recovered', value: whole(f.hours), key: false },
    { label: 'Equal to workdays', value: oneDecimal(f.workdays), key: false },
  ];
}

export const figuresOf = (i: BlueprintInputs): ReturnFigures => computeReturn(i);

/** A slider value kept inside its range and on its step; anything unreadable falls back to the minimum. */
export function clampInput(field: keyof typeof RETURN_LIMITS, raw: number): number {
  const l = RETURN_LIMITS[field];
  if (!Number.isFinite(raw)) return l.min;
  const stepped = Math.round((raw - l.min) / l.step) * l.step + l.min;
  return Math.min(l.max, Math.max(l.min, stepped));
}

/** "Your people keep" is always the two approval points plus the exceptions and the relationship (spec, workflow pattern). */
export const peopleKeep = (o: Pick<SelectedOpportunity, 'human_gates'>): string[] => [...o.human_gates, 'Handle the exceptions', 'Own the relationship'];

/**
 * A blueprint for a problem the library has no numbers for (the visitor's own, or a custom one the analyzer kept). The
 * shape and starting numbers follow the approved reference page; the visitor moves the sliders to fit. Never sent to
 * the select route, which only takes library keys.
 */
export function ownBlueprint(title: string): SelectedOpportunity {
  return {
    key: '', title, unit: 'requests', blurb: 'A blueprint built around the problem you described.', incoming: 'New request arrives',
    ai_roles: ['Intake Specialist', 'Process Analyst', 'Drafting Specialist', 'Follow-Up Specialist'],
    ai_verbs: ['Read what comes in', 'Work out what is needed', 'Draft the output', 'Track what is open'],
    outputs: ['Details captured', 'Work prepared for review', 'Output drafted', 'Next step scheduled'],
    human_gates: ['Approve the work', 'Approve what goes out'],
    inputs: { perWeek: 30, minutesEach: 30, hourlyRate: DEFAULT_HOURLY_RATE, recovery: 0.5 },
  };
}
