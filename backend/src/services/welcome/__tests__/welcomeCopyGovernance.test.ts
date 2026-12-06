/**
 * Unit tests for the Explorer welcome copy screen.
 *
 * These drive the matcher with an EXPLICIT rule set wherever the assertion is
 * about matching behaviour, so a test cannot start passing because somebody
 * edited the production rule list. The tests that deliberately exercise the
 * default are named for it.
 */

import {
  screenWelcomeCopy,
  stripHtmlForCopyScreen,
} from '../welcomeCopyGovernance';
import { FREE_WORD_RULE } from '../../content/bannedCopyRule';
import { CopyRulesAbsentError } from '../../content/bannedCopyMatch';

const RULES = [FREE_WORD_RULE] as const;

describe('stripHtmlForCopyScreen', () => {
  it('drops tags and takes their attributes with them', () => {
    const text = stripHtmlForCopyScreen(
      '<a href="https://x.test/free-class" title="free trial">Start here</a>',
    );
    expect(text).toBe('Start here');
    expect(text).not.toMatch(/free/i);
  });

  it('drops script and style CONTENT, not just their tags', () => {
    const text = stripHtmlForCopyScreen(
      '<style>.free{color:red}</style><script>var free = 1;</script><p>Hello</p>',
    );
    expect(text).toBe('Hello');
  });

  it('decodes &nbsp; so an entity cannot glue away a word boundary', () => {
    expect(stripHtmlForCopyScreen('<p>for&nbsp;free today</p>')).toBe('for free today');
  });

  it('decodes numeric and hex entities', () => {
    expect(stripHtmlForCopyScreen('<p>You&#39;re in</p>')).toBe("You're in");
    expect(stripHtmlForCopyScreen('<p>You&#x27;re in</p>')).toBe("You're in");
  });

  it('decodes &amp; LAST, so &amp;lt; does not become a < that was never there', () => {
    expect(stripHtmlForCopyScreen('<p>a &amp;lt; b</p>')).toBe('a &lt; b');
  });

  it('is empty for empty input rather than throwing', () => {
    expect(stripHtmlForCopyScreen('')).toBe('');
    expect(stripHtmlForCopyScreen(undefined as unknown as string)).toBe('');
  });
});

describe('screenWelcomeCopy', () => {
  it('reports clean copy as clean and names both surfaces it screened', () => {
    const result = screenWelcomeCopy(
      { subject: "You're in. Your first assignment takes 2 minutes.", body: '<p>Sign in below.</p>' },
      RULES,
    );
    expect(result.issues).toEqual([]);
    expect(result.clean).toBe(true);
    expect(result.screened).toEqual(['subject', 'body']);
  });

  it('catches the banned word in the SUBJECT and labels the surface', () => {
    const result = screenWelcomeCopy({ subject: 'Your free class is ready' }, RULES);
    expect(result.clean).toBe(false);
    expect(result.issues).toHaveLength(1);
    expect(result.issues[0]).toMatch(/^subject: /);
    expect(result.issues[0]).toContain('tac-807-172-d-free');
    // The rejection names the approved phrasing, so the reader does not go hunting.
    expect(result.issues[0]).toContain('$0 to start');
  });

  it('catches the banned word in VISIBLE body text and labels the surface', () => {
    const result = screenWelcomeCopy(
      { subject: 'All good', body: '<p>This course is free.</p>' },
      RULES,
    );
    expect(result.clean).toBe(false);
    expect(result.issues).toHaveLength(1);
    expect(result.issues[0]).toMatch(/^body: /);
  });

  it('CONTROL: does NOT flag the word inside a link, which is not advertising copy', () => {
    // The screen must read prose, not markup. If this ever fails, the screen has
    // started reporting our own URLs and will be switched off by whoever it annoys.
    const result = screenWelcomeCopy(
      { subject: 'All good', body: '<a href="https://x.test/free-class">Start here</a>' },
      RULES,
    );
    expect(result.clean).toBe(true);
  });

  it('does not false-positive on the approved myfreeaiclass UTM', () => {
    const result = screenWelcomeCopy(
      {
        subject: 'All good',
        body: '<p>Welcome</p><a href="https://x.test/p?utm_source=myfreeaiclass">Go</a>',
      },
      RULES,
    );
    expect(result.clean).toBe(true);
  });

  it('still catches a word an entity tried to glue, which a raw match would miss', () => {
    const result = screenWelcomeCopy(
      { subject: 'All good', body: '<p>Start for&nbsp;free now</p>' },
      RULES,
    );
    expect(result.clean).toBe(false);
    expect(result.issues[0]).toMatch(/^body: /);
  });

  it('does not match inside a longer word, so freedom and freely pass', () => {
    const result = screenWelcomeCopy(
      { subject: 'Freedom to build', body: '<p>Move freely between assignments.</p>' },
      RULES,
    );
    expect(result.clean).toBe(true);
  });

  it('is case-insensitive', () => {
    expect(screenWelcomeCopy({ subject: 'Totally FREE' }, RULES).clean).toBe(false);
  });

  it('screens the subject ALONE when no body is supplied, and says so', () => {
    // This is the runtime shape: the caller holds the subject and must not
    // re-render the body just to screen it.
    const result = screenWelcomeCopy({ subject: "You're in." }, RULES);
    expect(result.screened).toEqual(['subject']);
    expect(result.clean).toBe(true);
  });

  it('never claims to have screened a body it was not given', () => {
    for (const body of [undefined, null, '', '   ']) {
      const result = screenWelcomeCopy({ subject: 'All good', body }, RULES);
      expect(result.screened).not.toContain('body');
    }
  });

  it('reports BOTH surfaces when both are bad', () => {
    const result = screenWelcomeCopy(
      { subject: 'Free class', body: '<p>It is free.</p>' },
      RULES,
    );
    expect(result.issues).toHaveLength(2);
    expect(result.issues[0]).toMatch(/^subject: /);
    expect(result.issues[1]).toMatch(/^body: /);
  });

  it('THROWS on an empty rule set rather than reporting clean', () => {
    // An empty rule set means UNCHECKED. Reporting "clean" here is the silent pass
    // this subsystem exists to prevent, so the wiring bug must be loud.
    expect(() => screenWelcomeCopy({ subject: 'anything' }, [])).toThrow(CopyRulesAbsentError);
  });

  it('uses the production rule set when none is passed', () => {
    // Exercises the default path on purpose: the runtime caller passes no rules.
    expect(screenWelcomeCopy({ subject: 'Your free class' }).clean).toBe(false);
    expect(screenWelcomeCopy({ subject: "You're in." }).clean).toBe(true);
  });
});
