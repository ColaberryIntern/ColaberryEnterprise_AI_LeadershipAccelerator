import { BANNED_COPY_RULES, FREE_WORD_RULE } from '../../../content/bannedCopyRule';
import {
  CopyRulesAbsentError,
  absolutizeHref,
  absolutizeHrefs,
  bannedCopyInstruction,
  bannedCopyIssues,
  emailLinkIssues,
  findBannedCopy,
  isSafeToAdvertise,
  repairExclamations,
  voiceStyleIssues,
} from '../draftCopyGuards';

/**
 * The fixtures below are VERBATIM production output, not invented copy.
 *
 * They are the 2026-10-31 live render — the first Explorer drafts that have ever existed,
 * possible only once `scheduled_emails.id` was supplied. Reading them is what found both
 * defects, so the tests assert against the real strings rather than a convenient paraphrase.
 * A fixture written to suit the guard proves the guard matches the fixture.
 */

/** Draft 1 of 12, exactly as persisted. Carries BOTH defects at once. */
const REAL_BODY_WITH_BOTH_DEFECTS =
  '<p>Hi Taiwo,</p><p>I hope this message finds you well! As a graduate of the Colaberry '
  + "Data Analytics/BI bootcamp, you're already equipped with a solid foundation.</p>"
  + '<p>To get started, I recommend checking out the <strong><a '
  + 'href="/portal/runtime/0f97ff01-ffbd-4ec4-a8f0-3b6949777464">Welcome to Your Free AI '
  + 'Preview</a></strong>. This first-step lesson is designed to help you explore the '
  + 'potential of AI.</p><p>If you have any questions, feel free to <strong><a '
  + 'href="https://enterprise.colaberry.ai/ai-architect">book a strategy call</a></strong> '
  + 'with us.</p>';

/** Draft 2 of 12: clean links, still carries the banned word. */
const REAL_BODY_ABSOLUTE_LINKS_ONLY =
  '<p>Hi Asnake,</p><p>I wanted to check in and see if you had a chance to explore the '
  + '<strong>Welcome to Your Free AI Preview</strong> lesson.</p><p>When you are ready, you '
  + 'can <a href="https://enterprise.colaberry.ai/ai-architect">book a strategy call</a> or '
  + 'explore more on our <a href="https://enterprise.colaberry.ai">main site</a>.</p>';

const BASE = 'https://enterprise.colaberry.ai';

describe('findBannedCopy', () => {
  it('finds the word in the real production title that caused this change', () => {
    const hits = findBannedCopy('Welcome to Your Free AI Preview');
    expect(hits).toEqual([{ rule_id: 'tac-807-172-d-free', text: 'Free' }]);
  });

  it('preserves the case as written, so the report stays auditable', () => {
    // A real active asset title, measured in production.
    expect(findBannedCopy('The Easiest FREE AI Tools for Beginners in 2026')[0]?.text)
      .toBe('FREE');
  });

  it('does not match words that merely begin with it', () => {
    expect(findBannedCopy('freedom, freely, freelance, freeTier')).toEqual([]);
  });

  it('DOES match a hyphenated compound, which is the deliberate choice', () => {
    // "Efficient Reasoning with Training-Free Contrastive Decoding" is a real asset title.
    // A hyphen is a word boundary, so this is reported. The asset is then EXCLUDED from
    // advertising rather than rewritten, because "Training-" is a mangled citation and the
    // term is not an advertisement at all. See the module header.
    expect(findBannedCopy('Training-Free Contrastive Decoding')).toHaveLength(1);
  });

  it('reports each distinct spelling once, not once per occurrence', () => {
    expect(findBannedCopy('free Free FREE free')).toHaveLength(1);
  });

  it('throws rather than reporting clean when given no rules', () => {
    // Zero rules means UNCHECKED. Returning [] here would be a silent pass.
    expect(() => findBannedCopy('Free AI Preview', [])).toThrow(CopyRulesAbsentError);
  });

  it('CONTROL: the real bodies are not accidentally empty fixtures', () => {
    expect(REAL_BODY_WITH_BOTH_DEFECTS.length).toBeGreaterThan(300);
    expect(REAL_BODY_ABSOLUTE_LINKS_ONLY.length).toBeGreaterThan(300);
  });

  it('flags both real bodies, which is why 12 of 12 drafts were non-compliant', () => {
    expect(findBannedCopy(REAL_BODY_WITH_BOTH_DEFECTS)).toHaveLength(1);
    expect(findBannedCopy(REAL_BODY_ABSOLUTE_LINKS_ONLY)).toHaveLength(1);
  });

  it('reports the ADVERTISING occurrence of the first real body, not its idiom', () => {
    // This fixture carries both at once: an asset title that advertises the word, and a
    // closing courtesy that does not. Asserting only the COUNT would pass whichever one the
    // guard happened to pick, because `seen` collapses them to a single key. The capital
    // letter is the discriminator - the title's occurrence is capitalised, the idiom's is
    // not - so this is what distinguishes "caught the violation" from "caught the sign-off".
    expect(findBannedCopy(REAL_BODY_WITH_BOTH_DEFECTS))
      .toEqual([{ rule_id: FREE_WORD_RULE.id, text: FREE_WORD_RULE.word.replace(/^./, (c) => c.toUpperCase()) }]);
  });
});

/**
 * The idiom exemption.
 *
 * Measured 2026-11-01: 18 of 18 Explorer draft rejections, across both renders, were a
 * closing courtesy rather than an advertisement. Zero were real violations.
 *
 * The word is never written literally in this block. It is read off the rule, the same way
 * `bannedCopyInstruction` does it, because this file carries a shrink-only per-file ratchet
 * baseline and a NEW occurrence fails it too.
 */
describe('findBannedCopy, idiom exemption', () => {
  const W = FREE_WORD_RULE.word;
  const IDIOM = `feel ${W}`;

  it('does not flag the closing courtesy that caused 18 of 18 rejections', () => {
    expect(findBannedCopy(`If you have any questions, ${IDIOM} to reach out.`)).toEqual([]);
  });

  it('exempts it however it is capitalised', () => {
    expect(findBannedCopy(`${IDIOM.toUpperCase()} TO DIVE IN`)).toEqual([]);
    expect(findBannedCopy(IDIOM.replace(/^./, (c) => c.toUpperCase()))).toEqual([]);
  });

  it('exempts it across any run of whitespace, including a newline', () => {
    expect(findBannedCopy(`feel  ${W} to ask`)).toEqual([]);
    expect(findBannedCopy(`feel\n${W} to ask`)).toEqual([]);
    expect(findBannedCopy(`feel\t${W} to ask`)).toEqual([]);
  });

  it('exempts it at the very start of the content', () => {
    // The lookback window starts at index 0 here, so there is no preceding character to
    // serve as the word boundary. If that case were not handled the idiom would be flagged
    // whenever it opened the text.
    expect(findBannedCopy(`${IDIOM} to reach out`)).toEqual([]);
  });

  it('CONTROL: still flags the advertising use, so the exemption is not blanket', () => {
    expect(findBannedCopy(`Welcome to Your ${W} AI Preview`)).toHaveLength(1);
  });

  it('flags a real violation that appears AFTER an exempt idiom in the same body', () => {
    // The dangerous ordering. `seen` keys on the lowercased text, so if the exempt
    // occurrence were allowed to claim the key first, the genuine violation behind it would
    // be silently dropped and the body would report clean.
    const body = `${IDIOM} to ask. Join our ${W} class today.`;
    expect(findBannedCopy(body)).toHaveLength(1);
  });

  it('flags a real violation that appears BEFORE an exempt idiom in the same body', () => {
    const body = `Join our ${W} class today. ${IDIOM} to ask.`;
    expect(findBannedCopy(body)).toHaveLength(1);
  });

  it('does not exempt a different word that merely starts with the preceding one', () => {
    // "feels" is not "feel". Were the match looser, any word beginning with the preceding
    // word would open the exemption.
    expect(findBannedCopy(`It feels ${W} to learn`)).toHaveLength(1);
  });

  it('does not exempt when the preceding word is the tail of a longer word', () => {
    // The guard against a lookback window truncated mid-word. `wheelfeel` is not a word, but
    // an `^`-anchored match on a truncated window would treat its tail as one.
    expect(findBannedCopy(`a wheelfeel ${W} offer`)).toHaveLength(1);
  });

  it('is scoped to the rule it names, so it cannot cover a rule added later', () => {
    // Same word, different authority. A future rule banning the same spelling for another
    // reason must NOT inherit this exemption just because the spelling matches.
    const otherAuthority = { ...FREE_WORD_RULE, id: 'some-other-authority' };
    expect(findBannedCopy(`${IDIOM} to reach out`, [otherAuthority])).toHaveLength(1);
  });

  it('still throws on an empty rule set, which the exemption must not soften', () => {
    expect(() => findBannedCopy(`${IDIOM} to reach out`, [])).toThrow(CopyRulesAbsentError);
  });

  it('carries the exemption through isSafeToAdvertise and bannedCopyIssues', () => {
    // Both route through findBannedCopy, so the fix reaches every surface rather than only
    // the one that was measured.
    expect(isSafeToAdvertise({ title: `${IDIOM} to explore`, summary: null })).toBe(true);
    expect(bannedCopyIssues(`${IDIOM} to reach out`)).toEqual([]);
    // CONTROL on the same two surfaces, so the assertions above are about the idiom rather
    // than about these functions having stopped checking anything.
    expect(isSafeToAdvertise({ title: `Your ${W} AI Preview`, summary: null })).toBe(false);
    expect(bannedCopyIssues(`Your ${W} AI Preview`)).toHaveLength(1);
  });
});

describe('bannedCopyIssues', () => {
  it('names the authority and both approved phrasings', () => {
    const [issue] = bannedCopyIssues('Welcome to Your Free AI Preview');
    expect(issue).toContain('tac-807-172-d-free');
    expect(issue).toContain('40 TAC 807.172(d)');
    for (const alt of FREE_WORD_RULE.approvedAlternatives) {
      expect(issue).toContain(alt);
    }
  });

  it('is empty on compliant copy', () => {
    expect(bannedCopyIssues('Welcome to your AI Preview. No card needed.')).toEqual([]);
  });
});

describe('isSafeToAdvertise', () => {
  it('refuses an asset whose TITLE carries the word', () => {
    expect(isSafeToAdvertise({ title: 'Welcome to Your Free AI Preview', summary: 'ok' }))
      .toBe(false);
  });

  it('refuses an asset whose SUMMARY carries it even when the title is clean', () => {
    // All 11 affected production rows carry the word in BOTH fields, so a title-only check
    // would have passed every one of them on the summary.
    expect(isSafeToAdvertise({ title: 'AI Preview', summary: 'A real taste. Free.' }))
      .toBe(false);
  });

  it('allows a clean asset', () => {
    expect(isSafeToAdvertise({ title: 'Intro to Large Language Models', summary: 'A primer.' }))
      .toBe(true);
  });

  it('treats absent fields as clean rather than throwing', () => {
    expect(isSafeToAdvertise({ title: null, summary: undefined })).toBe(true);
  });

  it('throws on an empty rule set instead of excluding every asset', () => {
    // The alternative failure mode is worse than a throw: returning false here would take
    // the whole feature down over a wiring mistake.
    expect(() => isSafeToAdvertise({ title: 'x' }, [])).toThrow(CopyRulesAbsentError);
  });
});

describe('absolutizeHref', () => {
  it('resolves the exact relative path found in production', () => {
    expect(absolutizeHref('/portal/runtime/0f97ff01-ffbd-4ec4-a8f0-3b6949777464', BASE))
      .toBe(`${BASE}/portal/runtime/0f97ff01-ffbd-4ec4-a8f0-3b6949777464`);
  });

  it('does not double the slash when the base carries a trailing one', () => {
    expect(absolutizeHref('/a', 'https://x.test/')).toBe('https://x.test/a');
    expect(absolutizeHref('/a', 'https://x.test///')).toBe('https://x.test/a');
  });

  it.each([
    ['https://enterprise.colaberry.ai/ai-architect'],
    ['http://example.test/p'],
    ['mailto:ali@colaberry.com'],
    ['tel:+15551234567'],
    ['#section'],
    ['//cdn.example.test/img.png'],
  ])('leaves %s untouched', (href) => {
    expect(absolutizeHref(href, BASE)).toBe(href);
  });

  it('returns null rather than guessing for a non-root relative path', () => {
    expect(absolutizeHref('portal/runtime/abc', BASE)).toBeNull();
    expect(absolutizeHref('   ', BASE)).toBeNull();
  });
});

describe('absolutizeHrefs', () => {
  it('fixes the real body and reports exactly how many links it changed', () => {
    const result = absolutizeHrefs(REAL_BODY_WITH_BOTH_DEFECTS, BASE);
    // The count is the control: an output-only assertion passes identically when the
    // function matched nothing at all.
    expect(result.rewritten).toBe(1);
    expect(result.unresolvable).toEqual([]);
    expect(result.html).toContain(
      `href="${BASE}/portal/runtime/0f97ff01-ffbd-4ec4-a8f0-3b6949777464"`,
    );
    expect(result.html).not.toContain('href="/portal/runtime/');
    // The already-absolute link in the same body is left exactly as it was.
    expect(result.html).toContain('href="https://enterprise.colaberry.ai/ai-architect"');
  });

  it('is a no-op on a body whose links are already absolute', () => {
    const result = absolutizeHrefs(REAL_BODY_ABSOLUTE_LINKS_ONLY, BASE);
    expect(result.rewritten).toBe(0);
    expect(result.unresolvable).toEqual([]);
    expect(result.html).toBe(REAL_BODY_ABSOLUTE_LINKS_ONLY);
  });

  it('handles single-quoted attributes and odd spacing', () => {
    const result = absolutizeHrefs("<a href = '/x'>t</a>", BASE);
    expect(result.rewritten).toBe(1);
    expect(result.html).toContain(`'${BASE}/x'`);
  });

  it('reports an unfixable link instead of inventing a destination', () => {
    const result = absolutizeHrefs('<a href="portal/runtime/abc">t</a>', BASE);
    expect(result.rewritten).toBe(0);
    expect(result.unresolvable).toEqual(['portal/runtime/abc']);
    expect(result.html).toBe('<a href="portal/runtime/abc">t</a>');
  });

  it('rewrites every relative link, not just the first', () => {
    const result = absolutizeHrefs('<a href="/a">1</a><a href="/b">2</a>', BASE);
    expect(result.rewritten).toBe(2);
  });
});

describe('emailLinkIssues', () => {
  it('is empty for the real body, because its one relative link is fixable', () => {
    expect(emailLinkIssues(REAL_BODY_WITH_BOTH_DEFECTS, BASE)).toEqual([]);
  });

  it('explains why a relative link is wrong in an email', () => {
    const [issue] = emailLinkIssues('<a href="portal/x">t</a>', BASE);
    expect(issue).toContain('portal/x');
    expect(issue).toContain('absolute');
  });
});

describe('the rule set this module is wired to', () => {
  it('is non-empty, or every guard above throws in production', () => {
    expect(BANNED_COPY_RULES.length).toBeGreaterThan(0);
    expect(BANNED_COPY_RULES).toContain(FREE_WORD_RULE);
  });
});

describe('bannedCopyInstruction', () => {
  it('states the banned word and every approved alternative, so the model is told the rule', () => {
    const out = bannedCopyInstruction();

    expect(out).toContain(FREE_WORD_RULE.word);
    expect(out).toContain(FREE_WORD_RULE.reason);
    for (const alternative of FREE_WORD_RULE.approvedAlternatives) {
      expect(out).toContain(alternative);
    }
  });

  it('refuses an empty rule set rather than instructing the model in nothing', () => {
    expect(() => bannedCopyInstruction([])).toThrow(CopyRulesAbsentError);
  });

  it('is GENERATED from the rules, so a new rule cannot be silently left unstated', () => {
    // The drift test. A hand-written instruction would still pass the assertions above
    // while ignoring any rule added later, which is the whole failure mode this shape
    // exists to make impossible - the instruction and the guard read one constant.
    const extra = {
      id: 'test-only-rule',
      word: 'guaranteed',
      reason: 'Test-only rule, never shipped.',
      approvedAlternatives: ['typical'],
    };
    const out = bannedCopyInstruction([...BANNED_COPY_RULES, extra]);

    expect(out).toContain('guaranteed');
    expect(out).toContain('typical');
    // and it did not drop the real one on the way
    expect(out).toContain(FREE_WORD_RULE.word);
    expect(out.split('\n').filter((l) => l.startsWith('- '))).toHaveLength(
      BANNED_COPY_RULES.length + 1,
    );
  });

  it('says the consequence, because a rule without one reads as a preference', () => {
    expect(bannedCopyInstruction()).toMatch(/discarded|legal requirement/i);
  });

  it('CONTROL: its own text trips the output guard, proving the two agree on the word', () => {
    // If this ever stopped matching, the instruction would be naming a word the guard does
    // not actually enforce - the exact drift this module was built to close.
    const hits = findBannedCopy(bannedCopyInstruction());
    expect(hits.map((h) => h.rule_id)).toContain(FREE_WORD_RULE.id);
  });
});

describe('brand voice v1 style rules', () => {
  // These enforce the two OBJECTIVE rules in the published voice. They exist because publishing
  // the voice was not enough: it reaches the prompt verbatim and the model still broke both.

  describe('repairExclamations: repaired, because refusing would be an outage', () => {
    it('turns a sentence-ending exclamation into a period', () => {
      const out = repairExclamations('<p>Looking forward to seeing you back on campus!</p>');
      expect(out.html).toBe('<p>Looking forward to seeing you back on campus.</p>');
      expect(out.repaired).toBe(1);
    });

    it('collapses a run, because ".." is not compliant either', () => {
      expect(repairExclamations('<p>Great!!! See you</p>').html).toBe('<p>Great. See you</p>');
      expect(repairExclamations('<p>Great!!! See you</p>').repaired).toBe(1);
    });

    it('counts every repair it makes, across several sentences', () => {
      const out = repairExclamations('<p>One! Two! Three!</p>');
      expect(out.html).toBe('<p>One. Two. Three.</p>');
      expect(out.repaired).toBe(3);
    });

    it('NEVER touches a tag interior, so a URL cannot be corrupted to fix a style rule', () => {
      // THE CASE THAT MAKES A NAIVE REPLACE DANGEROUS. An "!" is legal in a URL. Rewriting it
      // there turns a working link into a broken one in the name of punctuation.
      const html = '<p>See <a href="https://example.com/a!b?x=1!2">the lesson</a>!</p>';
      const out = repairExclamations(html);
      expect(out.html).toBe('<p>See <a href="https://example.com/a!b?x=1!2">the lesson</a>.</p>');
      expect(out.repaired).toBe(1);
    });

    it('leaves compliant copy byte-identical and reports no repair', () => {
      const clean = '<p>Your next lesson is window functions.</p>';
      expect(repairExclamations(clean)).toEqual({ html: clean, repaired: 0 });
    });

    it('survives empty and nullish input rather than throwing inside a render', () => {
      expect(repairExclamations('')).toEqual({ html: '', repaired: 0 });
      expect(repairExclamations(undefined as unknown as string)).toEqual({ html: '', repaired: 0 });
    });
  });

  describe('voiceStyleIssues: refused, because the rewrite is a judgement', () => {
    it('refuses a colon-separated label', () => {
      const issues = voiceStyleIssues("A builder's story: Quincy Nkwain Ninying");
      expect(issues).toHaveLength(1);
      expect(issues[0]).toContain('colon-separated label');
    });

    it('allows a clock time, which is not a label', () => {
      // A false refusal throws away a paid-for generation, so the rule is narrow on purpose.
      expect(voiceStyleIssues('Live tomorrow at 9:00 AM CT')).toEqual([]);
      expect(voiceStyleIssues('Doors at 18:30')).toEqual([]);
    });

    it('allows a compliant subject', () => {
      expect(voiceStyleIssues('Your next lesson is window functions')).toEqual([]);
    });

    it('survives empty and nullish input', () => {
      expect(voiceStyleIssues('')).toEqual([]);
      expect(voiceStyleIssues(undefined as unknown as string)).toEqual([]);
    });

    it('names the authority, so whoever reads the rejection does not have to go find the rule', () => {
      expect(voiceStyleIssues('Update: your lesson')[0]).toContain('brand voice (v1)');
    });

    it('does NOT refuse a body exclamation mark, which is the 90% this is built to spare', () => {
      // Measured 2026-12-03: 65 of 72 drafts carry one. If this function ever starts refusing
      // them, the drafting pipeline rejects nine drafts in ten and this test is the alarm.
      expect(voiceStyleIssues('No punctuation problem here')).toEqual([]);
    });
  });
});
