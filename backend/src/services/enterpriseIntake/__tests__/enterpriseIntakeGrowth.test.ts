import { intakeFormSchema, growthLabel, writtenBrief } from '../enterpriseIntakeService';

/**
 * 2026-12-13 (Ali): /demo-pilot asks, optionally, how the buyer wants to grow after the
 * pilot. It rides in the lead's written brief (no column), so sales knows which
 * conversation to have.
 */
const base = {
  fullName: 'Pat Test',
  email: 'pat@example.com',
  company: 'Example Co',
  phone: '+1 214 555 0100',
  service: 'build',
  process: 'Turning work orders into invoices',
  consentContact: true,
};

const row = {
  company: 'Example Co', role: '', website: '', service: 'build', department: '',
  process: 'Turning work orders into invoices', people_count: null, hours_per_week: null,
  required_return: '', start_timing: '', other_deciders: '',
};

describe('optional growth preference on the intake', () => {
  it('is optional: a form without it still parses, as blank', () => {
    const f = intakeFormSchema.parse(base);
    expect(f.growthPreference).toBe('');
  });

  it('accepts each of the three answers', () => {
    ['step_by_step', 'budget', 'not_sure'].forEach((g) => {
      expect(intakeFormSchema.parse({ ...base, growthPreference: g }).growthPreference).toBe(g);
    });
  });

  it('rejects an oversized value instead of storing it', () => {
    expect(() => intakeFormSchema.parse({ ...base, growthPreference: 'x'.repeat(51) })).toThrow();
  });

  it('turns the key into words for the brief, and ignores anything unknown', () => {
    expect(growthLabel('budget')).toBe('Has a budget for a bigger project');
    expect(growthLabel('step_by_step')).toMatch(/Step by step/);
    expect(growthLabel('')).toBeNull();
    expect(growthLabel('<script>')).toBeNull();
    expect(growthLabel(undefined)).toBeNull();
  });

  it('adds one line to the written brief only when answered', () => {
    expect(writtenBrief({ ...row, growth_preference: 'budget' })).toContain(
      'After the pilot: Has a budget for a bigger project',
    );
    expect(writtenBrief(row)).not.toContain('After the pilot');
    expect(writtenBrief({ ...row, growth_preference: 'nonsense' })).not.toContain('After the pilot');
  });

  it('is deterministic: the same answer gives the same brief', () => {
    const a = writtenBrief({ ...row, growth_preference: 'not_sure' });
    expect(writtenBrief({ ...row, growth_preference: 'not_sure' })).toBe(a);
  });
});
