import { promotionSlots } from '../../brief/briefCalendar';
import {
  CONTENT_RULES, POSTING_WEEK_MARKER, contentDescription, contentDueOn, contentTodoTitle, postingWeekHtml,
} from '../contentTodo';

/**
 * WL9.6. Pure text, so these are the cheap assertions that keep the work order from drifting: the
 * title is the idempotency key the Basecamp lookup matches on, the due date is the one Ep 2 carried,
 * and the posting week is copied from the brief's own slots rather than retyped.
 */
describe('the content to-do title and due date', () => {
  it('reads as a work order and names the class date', () => {
    expect(contentTodoTitle('2026-11-30')).toBe('Weekly Live content Nov 30, 2026: long video, Shorts, quote cards and LinkedIn post');
  });

  it('is due seven days after class, matching the Ep 2 to-do', () => {
    expect(contentDueOn('2026-11-30')).toBe('2026-12-07');
    expect(contentDueOn('2026-12-07')).toBe('2026-12-14');
  });

  it('crosses a month and a year end without shifting a day', () => {
    expect(contentDueOn('2026-12-28')).toBe('2027-01-04');
    expect(contentDueOn('2027-02-22')).toBe('2027-03-01');
  });

  it('is stable, because it is what the find-before-create match compares', () => {
    expect(contentTodoTitle('2026-12-07')).toBe(contentTodoTitle('2026-12-07'));
    expect(contentTodoTitle('2026-12-07')).not.toBe(contentTodoTitle('2026-11-30'));
  });
});

describe('the description written the night of the class', () => {
  const d = contentDescription({
    classTitle: 'Agent Skills',
    sessionDate: '2026-11-30',
    videoTodoTitle: 'Weekly Live Ep Nov 30, 2026: class video and transcript',
  });

  it('points at the to-do where the video and transcript actually are', () => {
    expect(d).toContain('Weekly Live Ep Nov 30, 2026: class video and transcript');
    expect(d).toContain('Start from there.');
  });

  it('names all four pieces', () => {
    expect(d).toContain('long YouTube video');
    expect(d).toContain('Shorts');
    expect(d).toContain('three quote cards');
    expect(d).toContain('LinkedIn post');
  });

  it('carries every rule, so the wording cannot drift between episodes', () => {
    expect(CONTENT_RULES).toHaveLength(5);
    for (const r of CONTENT_RULES) expect(d).toContain(r.replace(/"/g, '&quot;'));
  });

  /**
   * The TWC rule (40 TAC 807.172(d)). The recording itself says the wording, so the ban has to be on
   * the to-do. It names the house phrasings rather than quoting the banned word, which is also why
   * `bannedWordOutboundCopy` stays at zero for this file.
   */
  it('bans advertising the class as costing nothing, and gives the house wording instead', () => {
    expect(d).toMatch(/Never advertise the class as costing nothing/);
    expect(d).toContain('$0 to start');
    expect(d).toContain('No card needed');
    expect(d).toContain('807.172(d)');
  });

  it('does not itself contain the word the rule forbids', () => {
    expect(d.toLowerCase()).not.toMatch(/\bfree\b/);
  });

  it('says the posting week arrives later, so nobody waits for it on day one', () => {
    expect(d).toContain('added to this to-do as a comment');
  });

  it('escapes a class title that would otherwise break the markup', () => {
    const risky = contentDescription({ classTitle: 'Skills & "Agents" <live>', sessionDate: '2026-11-30', videoTodoTitle: 'T' });
    expect(risky).toContain('Skills &amp; &quot;Agents&quot; &lt;live&gt;');
    expect(risky).not.toContain('<live>');
  });

  it('is Basecamp rich text, not plain text', () => {
    expect(d.startsWith('<div>')).toBe(true);
    expect(d).toContain('<ul>');
  });
});

describe('the posting week comment', () => {
  // Dec 8 approval for the Dec 14 class: the real Ep 4 week.
  const slots = promotionSlots('2026-12-08', '2026-12-14');
  const html = postingWeekHtml({ slots, airDate: '2026-12-14', mentionSgids: ['sg-piyush', 'sg-sohail'] });

  it('carries the marker the caller checks before posting it twice', () => {
    expect(html).toContain(POSTING_WEEK_MARKER);
  });

  it('tags both people', () => {
    expect(html).toContain('sgid="sg-piyush"');
    expect(html).toContain('sgid="sg-sohail"');
    expect(html).toContain('application/vnd.basecamp.mention');
  });

  it('puts every slot from the brief in the table, dated, with its owner', () => {
    expect(slots.length).toBeGreaterThan(5);
    const rows = html.match(/<tr>/g) ?? [];
    expect(rows).toHaveLength(slots.length + 1); // plus the header row
    for (const s of slots) {
      expect(html).toContain(s.when);
      expect(html).toContain(s.task.replace(/"/g, '&quot;'));
    }
  });

  it('names the one date that is Piyush\'s: the parody Short', () => {
    expect(html).toMatch(/the date that is yours is .+:<\/strong> the parody Short/);
    expect(html).toContain('not a blocker');
  });

  /** The brief writes every promotion slot against Jackie, so the comment says so instead of implying Sohail owns them. */
  it('says plainly that the slots are written against Jackie', () => {
    expect(html).toContain('written against Jackie');
    expect(html).toContain('agree the split with her first');
  });

  it('does not repeat the copy that lives on Jackie\'s to-do', () => {
    expect(html).toContain('not repeated here');
  });

  it('leaves out the parody line when no slot carries the Short', () => {
    const sameDay = promotionSlots('2026-12-14', '2026-12-14');
    const out = postingWeekHtml({ slots: sameDay, airDate: '2026-12-14', mentionSgids: [] });
    expect(out).not.toContain('parody Short');
    expect(out).toContain(POSTING_WEEK_MARKER);
  });

  it('escapes slot text rather than trusting it', () => {
    const out = postingWeekHtml({
      slots: [{ id: 'x', date: '2026-12-10', when: 'Thu, Dec 10', who: 'Jackie <b>', task: 'Post & go', holiday: null }],
      airDate: '2026-12-14',
      mentionSgids: [],
    });
    expect(out).toContain('Jackie &lt;b&gt;');
    expect(out).toContain('Post &amp; go');
  });
});
