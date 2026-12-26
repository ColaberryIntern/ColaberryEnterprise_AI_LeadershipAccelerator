/** SC4.2: the blueprint's presentation rules, pinned to the spec's check case (60 a week, 45 min, $30, 60%). */
import {
  CAPACITY_LINE, DEFAULT_HOURLY_RATE, UNITS, clampInput, figuresOf, heroValue, inputsLine, oneDecimal, ownBlueprint,
  peopleKeep, recoveryPercent, tableRows, usd, whole,
} from '../blueprintView';
import { RETURN_LIMITS } from '../returnModel';

const CHECK = { perWeek: 60, minutesEach: 45, hourlyRate: 30, recovery: 0.6 };

describe('the check case', () => {
  const f = figuresOf(CHECK);
  it('reads 1,404 hours and $42,120 (spec)', () => {
    expect(heroValue('hrs', f)).toEqual({ value: '1,404', label: 'hours recovered each year' });
    expect(heroValue('usd', f)).toEqual({ value: '$42,120', label: 'of staff time recovered each year' });
  });
  it('workdays and per week', () => {
    expect(heroValue('day', f)).toEqual({ value: '175.5', label: 'workdays recovered each year' });
    expect(heroValue('wk', f)).toEqual({ value: '27', label: 'hours of repetitive work off the team every week' });
  });
  it('the five rows in order, the recovered row marked', () => {
    expect(tableRows(f)).toEqual([
      { label: 'Staff time spent on this today', value: '$70,200', key: false },
      { label: 'Still done by your people', value: '$28,080', key: false },
      { label: 'Recovered each year', value: '$42,120', key: true },
      { label: 'Hours recovered', value: '1,404', key: false },
      { label: 'Equal to workdays', value: '175.5', key: false },
    ]);
  });
  it('the inputs in one line, and the percent fact', () => {
    expect(inputsLine(CHECK, 'estimates')).toBe('60 estimates a week, 45 minutes each, at $30 an hour');
    expect(recoveryPercent(CHECK)).toBe(60);
    expect(recoveryPercent({ ...CHECK, recovery: 0.35 })).toBe(35);
    // 0.57 x 100 is 56.99999999999999 in floating point: the fact must still read a whole 57.
    expect(recoveryPercent({ ...CHECK, recovery: 0.57 })).toBe(57);
  });
});

describe('units and formats', () => {
  it('four units, in the spec order', () => {
    expect(UNITS.map((u) => u.label)).toEqual(['Dollars', 'Hours', 'Workdays', 'Per week']);
  });
  it('per week under ten hours keeps one decimal; ten and over is whole', () => {
    const small = figuresOf({ perWeek: 10, minutesEach: 30, hourlyRate: 30, recovery: 0.5 });
    expect(small.perWeek).toBeCloseTo(2.5, 9);
    expect(heroValue('wk', small).value).toBe('2.5');
    const ten = figuresOf({ perWeek: 40, minutesEach: 30, hourlyRate: 30, recovery: 0.5 });
    expect(heroValue('wk', ten).value).toBe('10');
  });
  it('formatters', () => {
    expect(usd(42119.5)).toBe('$42,120');
    expect(whole(1403.6)).toBe('1,404');
    expect(oneDecimal(175.55)).toBe('175.6');
    expect(oneDecimal(3)).toBe('3.0');
  });
  it('the capacity line says capacity, not cash or revenue', () => {
    expect(CAPACITY_LINE).toBe('This is staff capacity, not cash savings or new revenue. Those are sized together in a discovery call.');
  });
});

describe('clampInput', () => {
  it.each([
    ['perWeek', 0, 1], ['perWeek', 401, 400], ['perWeek', 60.4, 60], ['minutesEach', 1, 2], ['minutesEach', 999, 240],
    ['hourlyRate', 14, 15], ['hourlyRate', 151, 150], ['recoveryPercent', 62, 60], ['recoveryPercent', 63, 65],
    ['recoveryPercent', 10, 20], ['recoveryPercent', 95, 80], ['perWeek', Number.NaN, 1],
  ] as const)('%s %p becomes %p', (field, raw, out) => {
    expect(clampInput(field, raw)).toBe(out);
  });
});

describe('workflow text', () => {
  it('your people keep the two gates, then the exceptions and the relationship', () => {
    expect(peopleKeep({ human_gates: ['Approve the price', 'Approve what goes out'] }))
      .toEqual(['Approve the price', 'Approve what goes out', 'Handle the exceptions', 'Own the relationship']);
  });
  it('the visitor\'s own problem gets the reference template, with starting numbers inside every slider range', () => {
    const o = ownBlueprint('Late invoices');
    expect(o).toMatchObject({ key: '', title: 'Late invoices', unit: 'requests' });
    expect(o.ai_roles).toHaveLength(4);
    expect(o.ai_verbs).toHaveLength(4);
    expect(o.outputs).toHaveLength(4);
    expect(o.human_gates).toHaveLength(2);
    expect(o.inputs.hourlyRate).toBe(DEFAULT_HOURLY_RATE);
    expect(clampInput('perWeek', o.inputs.perWeek)).toBe(o.inputs.perWeek);
    expect(clampInput('minutesEach', o.inputs.minutesEach)).toBe(o.inputs.minutesEach);
    expect(clampInput('hourlyRate', o.inputs.hourlyRate)).toBe(o.inputs.hourlyRate);
    expect(clampInput('recoveryPercent', o.inputs.recovery * 100)).toBe(o.inputs.recovery * 100);
    expect(RETURN_LIMITS.recoveryPercent.step).toBe(5);
  });
});
