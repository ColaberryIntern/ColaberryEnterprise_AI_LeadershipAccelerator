/**
 * The blueprint language sweep's pure core.
 *
 * The script itself needs a database; the decision it makes does not, so the
 * decision is extracted and tested here. The cases that matter are the
 * shape-tolerance ones: `generated_plan` is a JSONB blob several generators have
 * written to over time, and a sweep that throws on one malformed week reports
 * nothing about the other eleven.
 */
import { suspectsInBlueprint, formatReport, BlueprintRow } from '../auditBlueprintVideoLanguage';

const row = (cards: any[], week: number | null = 4): BlueprintRow => ({
  program_id: 'prog-1',
  week,
  generated_plan: { cards },
});

describe('suspectsInBlueprint', () => {
  it('catches the RI-14 shape: English-reading title, language in the channel', () => {
    const out = suspectsInBlueprint(row([
      {
        title: 'AI Agents Full Course',
        channel: 'AI Coach John (Tamil)',
        video_url: 'https://youtu.be/wNKTBCuuMUU',
      },
    ]));
    expect(out).toHaveLength(1);
    expect(out[0].tripped_on).toEqual(['channel']);
    expect(out[0].week).toBe(4);
    expect(out[0].card_index).toBe(0);
    expect(out[0].video_url).toBe('https://youtu.be/wNKTBCuuMUU');
  });

  it('catches a non-English title, and reports both fields when both trip', () => {
    const out = suspectsInBlueprint(row([
      { title: 'Prompt Engineering in Hindi', channel: 'Tech Channel', video_url: 'u' },
      { title: 'AI in Tamil', channel: 'Tamil Tech', video_url: 'u2' },
    ]));
    expect(out).toHaveLength(2);
    expect(out[0].tripped_on).toEqual(['title']);
    expect(out[1].tripped_on).toEqual(['title', 'channel']);
  });

  it('catches a non-Latin script title', () => {
    const out = suspectsInBlueprint(row([
      { title: 'AI エージェント入門', channel: 'Tech', video_url: 'u' },
    ]));
    expect(out).toHaveLength(1);
  });

  it('leaves ordinary English entries alone, accents and dashes included', () => {
    const out = suspectsInBlueprint(row([
      { title: 'Build an AI Agent — Full Tutorial', channel: 'Fireship', video_url: 'u1' },
      { title: 'Café-style RAG in 10 minutes', channel: 'Dev', video_url: 'u2' },
      { title: 'MCP servers, step by step', channel: 'Matt Pocock', video_url: 'u3' },
    ]));
    expect(out).toEqual([]);
  });

  it('ignores entries with no video at all — a reading\'s language is not our business', () => {
    const out = suspectsInBlueprint(row([
      { title: 'Lektüre auf Deutsch in Hindi', channel: 'x' },        // no video_url
      { title: 'AI in Hindi', channel: 'x', video_url: 'u' },          // has one
    ]));
    expect(out).toHaveLength(1);
    expect(out[0].card_index).toBe(1);
  });

  it('reads the alternate field names different generators wrote', () => {
    const out = suspectsInBlueprint(row([
      { video_title: 'AI in Tamil', url: 'u1' },
      { name: 'AI in Hindi', video: { url: 'u2' } },
      { title: 'Fine', channel_title: 'Japanese AI', video_url: 'u3' },
    ]));
    expect(out).toHaveLength(3);
  });

  it('SURVIVES every malformed plan shape rather than killing the sweep', () => {
    // A sweep that throws on one bad week reports nothing about the rest.
    expect(suspectsInBlueprint({ program_id: 'p', week: 1, generated_plan: null })).toEqual([]);
    expect(suspectsInBlueprint({ program_id: 'p', week: 1, generated_plan: 'a string' })).toEqual([]);
    expect(suspectsInBlueprint({ program_id: 'p', week: 1, generated_plan: [] })).toEqual([]);
    expect(suspectsInBlueprint({ program_id: 'p', week: 1, generated_plan: { cards: null } })).toEqual([]);
    expect(suspectsInBlueprint({ program_id: 'p', week: 1, generated_plan: { cards: 'nope' } })).toEqual([]);
    expect(suspectsInBlueprint(row([null, undefined, 42, 'x', {}] as any))).toEqual([]);
    expect(() => suspectsInBlueprint(null as any)).not.toThrow();
    expect(suspectsInBlueprint(null as any)).toEqual([]);
  });

  it('keeps a null week rather than inventing one', () => {
    const out = suspectsInBlueprint(row([{ title: 'AI in Tamil', video_url: 'u' }], null));
    expect(out[0].week).toBeNull();
  });
});

describe('formatReport', () => {
  it('says plainly that nothing was found, and over how many blueprints', () => {
    const text = formatReport([], 12);
    expect(text).toContain('No non-English video entries suspected');
    expect(text).toContain('12 blueprint(s)');
  });

  it('groups by week and states that nothing was changed', () => {
    const suspects = suspectsInBlueprint(row([
      { title: 'AI Agents Full Course', channel: 'AI Coach John (Tamil)', video_url: 'https://youtu.be/x' },
    ]));
    const text = formatReport(suspects, 12);
    expect(text).toContain('1 suspected non-English video entry');
    expect(text).toContain('week 4:');
    expect(text).toContain('[card 0] tripped on channel');
    expect(text).toContain('AI Coach John (Tamil)');
    // Read-only has to be visible in the output, not just in the docblock.
    expect(text).toContain('nothing was changed');
  });

  it('pluralizes honestly', () => {
    const two = suspectsInBlueprint(row([
      { title: 'AI in Tamil', video_url: 'u1' },
      { title: 'AI in Hindi', video_url: 'u2' },
    ]));
    expect(formatReport(two, 1)).toContain('2 suspected non-English video entries');
  });
});
