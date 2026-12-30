import { asksHours, hoursCards } from '../logic/planCards';
import { assignmentLine } from '../usePlanMaker';

/** JS R2: who is asked the preparation hours, and what the cards send. The server decides what the hours earn. */
const NOW = new Date('2026-12-30T16:00:00Z'); // 10:00 AM Central
const iv = (startsAt: string | undefined, source: 'real' | 'added' | 'practice' = 'real') =>
  ({ id: 'i', source, company: 'Acme', role: 'R', type: 'technical' as const, startsAt, target: 75 });

describe('the preparation-hours question', () => {
  it('is asked only for a dated, non-practice interview more than 3 Central days out', () => {
    expect(asksHours(iv('2027-01-03T18:00:00Z'), NOW)).toBe(true);
    expect(asksHours(iv('2027-01-02T18:00:00Z'), NOW)).toBe(false);
    expect(asksHours(iv('2027-01-10T18:00:00Z', 'practice'), NOW)).toBe(false);
    expect(asksHours(iv(undefined), NOW)).toBe(false);
    expect(asksHours(undefined, NOW)).toBe(false);
  });
  it('offers four ranges, each card carrying the lower bound in hours', () => {
    expect(hoursCards().map((c) => c.id)).toEqual(['hours:1', 'hours:3', 'hours:5', 'hours:10']);
    expect(hoursCards().every((c) => c.title.length > 0 && c.line.length > 0)).toBe(true);
  });
  it('Cora says which set of questions the simulation earned', () => {
    expect(assignmentLine('short')).toMatch(/a short set of stakeholder questions/);
    expect(assignmentLine('full')).toMatch(/the full set of stakeholder questions/);
    expect(assignmentLine('full')).toMatch(/Assignment tab/);
  });
});
