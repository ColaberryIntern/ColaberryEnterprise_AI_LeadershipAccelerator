import * as fs from 'fs';
import * as path from 'path';
import {
  MIN_SUBJECT_WORDS,
  SUBJECT_LABELS,
  repairSubjectLabel,
  voiceStyleIssues,
} from '../draftCopyGuards';

/**
 * The colon-label repair (Ali, 2026-12-05: "fix the colon-separated subject rule next").
 *
 * ─── THE SUBJECTS BELOW ARE PRODUCTION'S, NOT INVENTED ──────────────────────
 *
 * Every string in `REAL_REFUSALS` was read off `scheduled_emails` on 2026-12-05 with the count
 * of drafts that carried it that day. 108 of 1,005 drafts were refused for a colon (10.7%),
 * and 0 of the 797 that passed contain one. Writing plausible-looking subjects instead would
 * test the regex against my own idea of what Maya writes, which is the thing that was wrong
 * about the rule's original 4% measurement.
 *
 * ─── THE INVARIANT THIS FILE EXISTS FOR ────────────────────────────────────
 *
 * A repair must not be able to launder a subject past a guard. The renderer screens what the
 * repair returned, so a strip that produces a false progress claim or a banned word is refused
 * on that ground. That ordering is asserted against the renderer's SOURCE at the bottom,
 * because it is an ordering property and no unit call on this module can observe it.
 */

/** [subject, drafts that carried it on 2026-12-05]. Counts sum to the repairable 81. */
const REAL_REFUSALS: ReadonlyArray<readonly [string, number]> = [
  ['Next step: Build Your First AI Agent', 16],
  ['Your next step: See What Your Cohort Built', 15],
  ['Your first step: Welcome to Your AI Preview', 14],
  ['Upcoming live event: My Boss Cannot See That', 13],
  ['Upcoming Live Event: Build With Us On Monday', 10],
  ['Next lesson: Retrieval Augmented Generation', 4],
  ['Cohort activity: Three Builders Shipped This Week', 5],
  ['In the Community: What People Asked This Week', 4],
];

const factIssues = (subject: string) => voiceStyleIssues(subject);

describe('the closed label list', () => {
  it('is reviewable in one screen and holds no duplicates', () => {
    // The whole safety argument for repairing rather than refusing is that the list is short
    // enough for a person to read. A list that quietly grew to fifty is a different feature.
    expect(SUBJECT_LABELS.length).toBeLessThanOrEqual(20);
    expect(new Set(SUBJECT_LABELS).size).toBe(SUBJECT_LABELS.length);
  });

  it('is stored lowercased, because matching is case-insensitive', () => {
    for (const label of SUBJECT_LABELS) expect(label).toBe(label.toLowerCase());
  });
});

describe('every subject production actually refused', () => {
  it.each(REAL_REFUSALS.map(([s, n]) => [s, n] as const))(
    'repairs %s (%i drafts)',
    (subject) => {
      const r = repairSubjectLabel(subject);
      expect(r.repaired).toBe(true);
      // The thing itself: the right side, with no label and no colon.
      expect(r.subject).toBe(subject.slice(subject.indexOf(':') + 1).trim());
      expect(r.subject).not.toContain(':');
    }
  );

  it('and the repaired subject then passes the rule that refused it', () => {
    // The point of the change. Before it, all 108 of these were rejected drafts.
    for (const [subject] of REAL_REFUSALS) {
      expect(factIssues(subject).length).toBeGreaterThan(0);
      expect(factIssues(repairSubjectLabel(subject).subject)).toEqual([]);
    }
  });

  it('names both casings of the same label without a second list entry', () => {
    const lower = repairSubjectLabel('Upcoming live event: My Boss Cannot See That');
    const title = repairSubjectLabel('UPCOMING LIVE EVENT: My Boss Cannot See That');
    expect(lower.repaired).toBe(true);
    expect(title.repaired).toBe(true);
    expect(title.subject).toBe(lower.subject);
  });
});

describe('what it refuses to touch', () => {
  it('leaves a subject with no colon exactly as it was', () => {
    // The 797 that passed on 2026-12-05 contain no colon, so this is the common path and it
    // must be byte-identical.
    const s = 'Your next lesson is building an MCP server';
    expect(repairSubjectLabel(s)).toEqual({ subject: s, repaired: false });
  });

  it('refuses an unknown label rather than guessing which side to keep', () => {
    // 27 of the 108 land here. This is the behaviour the original rule had for all of them,
    // kept deliberately: a new label shows up as a refusal somebody reads.
    const s = 'Reminder from your mentor: Thursday';
    const r = repairSubjectLabel(s);
    expect(r).toEqual({ subject: s, repaired: false });
    expect(factIssues(s).length).toBeGreaterThan(0);
  });

  it('refuses when the remainder is too short to stand alone', () => {
    const s = 'Next step: The Lab';
    expect(s.slice(s.indexOf(':') + 1).trim().split(/\s+/).length).toBeLessThan(MIN_SUBJECT_WORDS);
    expect(repairSubjectLabel(s).repaired).toBe(false);
  });

  it('refuses a second colon instead of stripping twice', () => {
    const s = 'Next step: Upcoming live event: My Boss Cannot See That';
    const r = repairSubjectLabel(s);
    expect(r.repaired).toBe(false);
    // And the refusal still fires, so nothing reaches a person half-stripped.
    expect(factIssues(s).length).toBeGreaterThan(0);
  });

  it('refuses an empty remainder and a leading colon', () => {
    expect(repairSubjectLabel('Next step:').repaired).toBe(false);
    expect(repairSubjectLabel(': Build Your First AI Agent').repaired).toBe(false);
  });

  it('does not treat a clock time as a label', () => {
    // The pre-existing rule already exempted this and the repair must not reintroduce it.
    const s = 'Build with us Monday at 6:30 PM Central';
    expect(repairSubjectLabel(s).repaired).toBe(false);
    expect(factIssues(s)).toEqual([]);
  });

  it('survives the inputs that are not strings', () => {
    for (const bad of [undefined, null, 0, {}, []] as unknown[]) {
      expect(() => repairSubjectLabel(bad as string)).not.toThrow();
      expect(repairSubjectLabel(bad as string).repaired).toBe(false);
    }
  });

  it('is idempotent: repairing a repaired subject changes nothing', () => {
    for (const [subject] of REAL_REFUSALS) {
      const once = repairSubjectLabel(subject).subject;
      expect(repairSubjectLabel(once)).toEqual({ subject: once, repaired: false });
    }
  });
});

describe('a repair cannot launder a subject past a guard', () => {
  const RENDERER = path.join(__dirname, '..', 'renderDecisionDraft.ts');
  const source = fs.readFileSync(RENDERER, 'utf8');

  it('runs the repair BEFORE the subject validator, so the fact guard sees the repaired text', () => {
    // An ordering property, so it is read off the source: no call into this module can observe
    // what the renderer does with the value afterwards. The fact guard that was added to
    // `validateSubjectLine` on 2026-12-05 screens whatever it is handed, so handing it the
    // pre-repair subject would mean a stripped progress claim reached the queue unscreened.
    const repairAt = source.indexOf('repairSubjectLabel(');
    const validateAt = source.indexOf('deps.validateSubject');
    expect(repairAt).toBeGreaterThan(-1);
    expect(validateAt).toBeGreaterThan(-1);
    expect(repairAt).toBeLessThan(validateAt);
  });

  it('passes the repaired subject into the validator, not the model original', () => {
    expect(source).toContain('deps.validateSubject(subjectFixed.subject, context)');
    // The exact mistake this guards: reverting to the generated subject here would compile,
    // pass every other test in this file, and silently unscreen 81 subjects a day.
    expect(source).not.toContain('deps.validateSubject(generated.subject');
  });

  it('records the original subject so a reviewer can audit the strip', () => {
    expect(source).toContain('stripped a subject label');
  });
});
