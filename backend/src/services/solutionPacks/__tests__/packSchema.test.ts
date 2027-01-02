import { copyProblem, parsePack, PackValidationError, SOLUTION_PACK, unknownVars } from '../packSchema';
import { draftPack, readFixture } from './memoryPackWorld';

/** SP1.1: the pack record contract. */
const issuesOf = (raw: unknown): string[] => {
  try { parsePack(raw); return []; } catch (e) { return (e as PackValidationError).issues; }
};
const raw = () => readFixture('insurance.draft.example.json') as Record<string, any>;

describe('SOLUTION_PACK', () => {
  it('parses the draft example (happy path)', () => {
    const p = draftPack();
    expect(p.slug).toBe('insurance');
    expect(p.status).toBe('draft');
    expect(p.flyer.price_line).toBe('');
    expect(p.personas.length).toBeGreaterThanOrEqual(1);
  });

  it('refuses malformed input whole, listing every issue', () => {
    expect(() => parsePack(null)).toThrow(PackValidationError);
    expect(issuesOf({ slug: 'Bad Slug' }).length).toBeGreaterThan(3);
    const r = raw(); r.status = 'published';
    expect(issuesOf(r).some((i) => i.startsWith('status'))).toBe(true);
    const extra = raw(); extra.surprise = 1;
    expect(issuesOf(extra).length).toBeGreaterThan(0);
  });

  it('caps lengths (headline 90, price line 120, never_say 30 entries)', () => {
    const a = raw(); a.flyer.headline = 'h'.repeat(91);
    expect(issuesOf(a).some((i) => i.startsWith('flyer.headline'))).toBe(true);
    const b = raw(); b.flyer.headline = 'h'.repeat(90);
    expect(issuesOf(b)).toEqual([]);
    const c = raw(); c.flyer.price_line = 'p'.repeat(121);
    expect(issuesOf(c).some((i) => i.startsWith('flyer.price_line'))).toBe(true);
    const d = raw(); d.never_say = Array.from({ length: 31 }, (_, i) => `item ${i}`);
    expect(issuesOf(d).some((i) => i.startsWith('never_say'))).toBe(true);
  });

  it('refuses an em dash or the word "free" in visitor copy, but not in never_say', () => {
    const a = raw(); a.flyer.kicker = 'Your desk \u2014 always on';
    expect(issuesOf(a).join()).toMatch(/em dash/);
    const b = raw(); b.flyer.footer = 'Try it free';
    expect(issuesOf(b).join()).toMatch(/banned pricing word/);
    const c = raw(); c.never_say = [...c.never_say, 'never call it "free"'];
    expect(issuesOf(c)).toEqual([]);
    expect(copyProblem('freedom of choice')).toBeNull();
  });

  it('refuses an unknown template variable', () => {
    const a = raw(); a.prompt.template = 'You are {AgentName} at {Agnecy}.';
    expect(issuesOf(a).join()).toMatch(/\{Agnecy\}/);
    expect(unknownVars('{LINE} for {Name}', ['LINE', 'Name'])).toEqual([]);
  });

  it('requires the everyone group, the required form keys, and unique keys', () => {
    const a = raw(); a.intake_groups = a.intake_groups.filter((g: { key: string }) => g.key !== 'everyone');
    expect(issuesOf(a).join()).toMatch(/everyone/);
    const b = raw(); b.try_it_form = b.try_it_form.filter((f: { key: string }) => f.key !== 'persona');
    expect(issuesOf(b).join()).toMatch(/persona must be on the form/);
    const c = raw(); c.personas = [c.personas[0], c.personas[0]];
    expect(issuesOf(c).join()).toMatch(/each persona key once/);
  });

  it('the repo example carries no price and no dollar figure anywhere', () => {
    expect(JSON.stringify(raw())).not.toMatch(/\$\s?\d/);
    expect(SOLUTION_PACK.safeParse(raw()).success).toBe(true);
  });
});
