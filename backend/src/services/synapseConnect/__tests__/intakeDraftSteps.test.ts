import { intakeFormSchema } from '../../enterpriseIntake/enterpriseIntakeService';
import { DRAFT_STEPS, draftProgress, stepSchema } from '../intakeDraftSteps';

/** SC9.2: the four steps cover the form without overlap, each saves only its own valid slice, and the meter is the rule. */
describe('intakeDraftSteps', () => {
  it('every field the person can answer is in exactly one step; email is in none (the account email)', () => {
    const all = DRAFT_STEPS.flatMap((s) => [...s.fields]) as string[];
    expect(new Set(all).size).toBe(all.length);
    const required = Object.keys(intakeFormSchema.shape).filter((k) => !intakeFormSchema.shape[k as keyof typeof intakeFormSchema.shape].safeParse(undefined).success);
    expect(required.filter((k) => k !== 'email').every((k) => all.includes(k))).toBe(true);
    expect(all).not.toContain('email');
  });

  it('a step accepts its own valid fields and returns the parsed values', () => {
    const r = stepSchema('about').safeParse({ fullName: '  Dana Reyes ', company: 'Reyes Builders' });
    expect(r.success && r.data).toEqual({ fullName: 'Dana Reyes', company: 'Reyes Builders', role: '', website: '' });
  });

  it('a step refuses another step\'s field, an empty required answer and an oversized one', () => {
    expect(stepSchema('about').safeParse({ fullName: 'Dana', company: 'R', phone: '214-555-0100' }).success).toBe(false);
    expect(stepSchema('process').safeParse({ process: ' ' }).success).toBe(false);
    expect(stepSchema('process').safeParse({ process: 'x'.repeat(5001) }).success).toBe(false);
    expect(stepSchema('process').safeParse({ process: 'x'.repeat(5000) }).success).toBe(true);
  });

  it('progress: steps done exactly when none of their fields is missing', () => {
    expect(draftProgress({})).toEqual({
      steps: [{ key: 'process', done: false }, { key: 'figures', done: true }, { key: 'about', done: false }, { key: 'reach', done: false }],
      missing: ['fullName', 'email', 'company', 'phone', 'process', 'consentContact'],
      complete: false,
    });
    const full = { fullName: 'D', email: 'd@example.com', company: 'R', process: 'P', phone: '214-555-0100', consentContact: true };
    expect(draftProgress(full)).toMatchObject({ missing: [], complete: true });
    expect(draftProgress({ ...full, email: '' })).toMatchObject({ complete: false, missing: ['email'] });
  });
});
