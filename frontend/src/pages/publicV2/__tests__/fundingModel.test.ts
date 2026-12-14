import { simulate, ramp, BUILD_COST, MONTHS } from '../fundingModel';

/**
 * "Watch one workflow pay for the next" on /pricing (Ali, 2026-12-13). The picture is
 * illustrative, so what matters is that both routes tell the story the page says they do.
 */
describe('fundingModel', () => {
  it('ramps a workflow up over three months after the month it is built', () => {
    expect([0, 1, 2, 3, 9].map(ramp)).toEqual([0, 3, 6, 10, 10]);
    expect(ramp(-1)).toBe(0);
  });

  it('fund as you go: the jar pays for workflows 2 and 3 within the year, later than a budget would', () => {
    const self = simulate('self');
    const budget = simulate('budget');
    expect(self.months).toHaveLength(MONTHS);
    expect(self.start[1]).not.toBeNull();
    expect(self.start[2]).not.toBeNull();
    expect(self.start[1] as number).toBeGreaterThan(budget.start[1] as number);
    expect(self.start[2] as number).toBeGreaterThan(budget.start[2] as number);
    expect(self.start[2] as number).toBeLessThanOrEqual(MONTHS);
    expect(self.events.filter((e) => e.big)).toHaveLength(2);
    self.months.forEach((m) => expect(m.fund).toBeGreaterThanOrEqual(0));
    // A build is only paid for once the fund has reached its cost.
    expect(self.months[(self.start[1] as number) - 2].fund).toBeLessThan(BUILD_COST);
  });

  it('fund from a budget: starts in months 3 and 5 and never uses the jar', () => {
    const r = simulate('budget');
    expect(r.start).toEqual([1, 3, 5]);
    r.months.forEach((m) => expect(m.fund).toBe(0));
    expect(r.events.some((e) => e.big)).toBe(false);
  });

  it('is deterministic: the same mode gives the same year', () => {
    expect(simulate('self')).toEqual(simulate('self'));
    expect(simulate('budget')).toEqual(simulate('budget'));
  });

  it('lists the story in month order', () => {
    const ms = simulate('self').events.map((e) => e.m);
    expect([...ms].sort((a, b) => a - b)).toEqual(ms);
  });
});
