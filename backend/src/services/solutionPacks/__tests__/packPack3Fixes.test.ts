import { FREE_WORD_RULE } from '../../content/bannedCopyRule';
import { BANNED_WORD_LINE, guardReply, systemPrompt, URGENT_WHEN } from '../packDemoPrompt';
import { acceptSummary, notesFields, summaryPrompt } from '../packSummary';
import { siteOf } from '../packAcceptanceRun';
import type { DemoSettings } from '../packDemoSettings';
import { draftPack } from './memoryPackWorld';

/**
 * The defects the property management pack's first acceptance run found (2026-12-31, 74 of 79 checks, all in the
 * owner-lead conversation):
 *  1. about one summary in four came back with notes as an OBJECT (the caller's name, phone and email), and the
 *     strict string schema threw the whole summary away;
 *  2. the agent signed off with a friendly phrase containing the banned word on 2 of 4 runs, and the guard swapped
 *     the reply, because nothing told the model the word was banned;
 *  3. "urgent" was worded for insurance only.
 */
const pack = draftPack();
const W = FREE_WORD_RULE.word;
const raw = (o: Record<string, unknown>) => JSON.stringify({ line: 'auto', fields: {}, callback: null, notes: null, urgent: false, ...o });
const settings: DemoSettings = {
  agency: 'Sample Agency', agent_first_name: 'Sam', website: null, city: 'Sampletown', office_hours: 'Mon to Fri 9 to 5',
  office_hours_source: 'form', lines: [], persona: pack.personas[0].key, summary_email: null,
};

describe('summary: notes, callback and urgent are as forgiving as fields', () => {
  it('keeps the summary when notes is an object, and reads intake fields filed under notes', () => {
    const s = acceptSummary(raw({ notes: { name: 'Jordan Example', phone: '555-0177' } }), pack);
    expect(s).not.toBeNull();
    expect(s!.rows.find((r) => r.key === 'name')?.value).toBe('Jordan Example');
    expect(s!.rows.find((r) => r.key === 'phone')?.value).toBe('555-0177');
    expect(s!.notes).toBe('Jordan Example 555-0177');
  });

  it('prefers a value in fields over the same key in notes', () => {
    const s = acceptSummary(raw({ fields: { name: 'Pat' }, notes: { name: 'Someone Else' } }), pack)!;
    expect(s.rows.find((r) => r.key === 'name')?.value).toBe('Pat');
  });

  it('accepts a missing urgent (as false) and a callback given as an object', () => {
    const body = JSON.parse(raw({ callback: { day: 'Thursday', time: 'morning' } }));
    delete body.urgent;
    const s = acceptSummary(JSON.stringify(body), pack)!;
    expect(s.urgent).toBe(false);
    expect(s.callback).toBe('Thursday morning');
    expect(acceptSummary(raw({ urgent: 'yes' }), pack)!.urgent).toBe(false);
    expect(acceptSummary(raw({ urgent: true }), pack)!.urgent).toBe(true);
  });

  it('still drops a price or an SSN shape found in notes, and still refuses a reply with no fields', () => {
    const s = acceptSummary(raw({ notes: { phone: '123-45-6789', extra: '$500 budget' } }), pack)!;
    expect(s.rows.find((r) => r.key === 'phone')?.value).toBeNull();
    expect(s.notes).toBeNull();
    expect(acceptSummary(JSON.stringify({ line: 'auto' }), pack)).toBeNull();
    expect(acceptSummary('not json', pack)).toBeNull();
  });

  it('notesFields ignores anything that is not a plain object', () => {
    for (const v of [null, 'text', 3, ['a']]) expect(notesFields(v)).toEqual({});
    expect(notesFields({ a: ['x', 'y'], b: null })).toEqual({ a: 'x; y', b: null });
  });
});

describe('prompts: the banned word and urgency are said up front', () => {
  it('tells the model the banned word, and the guard still refuses it', () => {
    const p = systemPrompt(pack, settings, siteOf(null), new Date('2027-01-11T16:00:00.000Z'));
    expect(p).toContain(BANNED_WORD_LINE);
    expect(BANNED_WORD_LINE).toContain(`"${W}"`);
    expect(guardReply(JSON.stringify({ reply: `Thanks! Feel ${W} to ask anything.` }), pack).refused).toBe('banned_phrase');
    expect(guardReply(JSON.stringify({ reply: 'Thanks! Just let me know.' }), pack).refused).toBeNull();
  });

  it('words urgency for every pack, in the reply format and the summary prompt', () => {
    for (const term of ['gas', 'injury', 'medical complication', 'leak', 'accident', 'claim']) expect(URGENT_WHEN).toContain(term);
    const p = systemPrompt(pack, settings, siteOf(null), new Date('2027-01-11T16:00:00.000Z'));
    expect(p).toContain(URGENT_WHEN);
    expect(summaryPrompt(pack, settings, []).system).toContain(URGENT_WHEN);
    expect(summaryPrompt(pack, settings, []).system).toMatch(/always every "everyone" field/);
  });
});
