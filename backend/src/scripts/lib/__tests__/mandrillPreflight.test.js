const fs = require('fs');
const path = require('path');

const {
  validateBeforeSend,
  countSignatureBlocks,
  hasBrandedSignature,
  findInformalSignoff,
  ALI_TITLE_PATTERN,
} = require('../mandrillPreflight');

/**
 * There were no tests on this module, which is how a false positive here managed to
 * silently block three scheduled jobs for weeks. These lock in both halves of the
 * contract: the guard still catches a genuinely duplicated signature, and it no longer
 * fires on an email that merely mentions Ali more than once.
 */

// The real branded signature, so the fixtures fail the way production would.
const SIG_HTML = `<table cellpadding="0" cellspacing="0" border="0" style="font-family: arial, sans-serif; font-size: 14px; color: #2d3748; border-left: 3px solid #1a365d; padding-left: 14px; margin-top: 24px;">
<tr><td>
<div style="font-weight: 700; font-size: 16px; color: #1a365d;">Ali Muwwakkil</div>
<div style="color: #2b6cb0; font-weight: 600;">Managing Director / Forward Deployed AI Engineer</div>
<div style="color: #718096;">Colaberry Inc.</div>
<div style="margin-top: 10px; color: #2d3748;">200 Chisholm Place, Suite 200 &middot; Plano, TX 75075</div>
</td></tr>
</table>`;

const SIG_TEXT = `Ali Muwwakkil
Managing Director / Forward Deployed AI Engineer
Colaberry Inc.

200 Chisholm Place, Suite 200, Plano, TX 75075
ali@colaberry.com  |  enterprise.colaberry.ai`;

describe('countSignatureBlocks', () => {
  it('counts one for a single branded signature', () => {
    expect(countSignatureBlocks(SIG_HTML)).toBe(1);
    expect(countSignatureBlocks(SIG_TEXT)).toBe(1);
  });

  it('counts two when the signature is genuinely pasted twice', () => {
    expect(countSignatureBlocks(SIG_HTML + SIG_HTML)).toBe(2);
    expect(countSignatureBlocks(`${SIG_TEXT}\n\n${SIG_TEXT}`)).toBe(2);
  });

  it('does not count a bare mention of the name', () => {
    expect(countSignatureBlocks('<p>Assigned to Ali Muwwakkil for review.</p>')).toBe(0);
  });

  it('counts only the signature when quoted content also names him', () => {
    const body =
      '<p>Ali Muwwakkil opened this ticket.</p>' +
      '<p>Ali Muwwakkil is the approver.</p>' +
      '<p>Waiting on Ali Muwwakkil.</p>' +
      SIG_HTML;
    expect(countSignatureBlocks(body)).toBe(1);
  });

  it('handles empty and null bodies without throwing', () => {
    expect(countSignatureBlocks('')).toBe(0);
    expect(countSignatureBlocks(null)).toBe(0);
    expect(countSignatureBlocks(undefined)).toBe(0);
  });
});

describe('validateBeforeSend — the duplicate-signature guard still works', () => {
  it('rejects a signature pasted twice in the HTML body', () => {
    expect(() => validateBeforeSend(`<p>Hello.</p>${SIG_HTML}${SIG_HTML}`, 'Hello.')).toThrow(
      /2 branded signature blocks/,
    );
  });

  it('rejects a signature pasted twice in the text body', () => {
    expect(() =>
      validateBeforeSend(`<p>Hello.</p>${SIG_HTML}`, `Hello.\n${SIG_TEXT}\n\n${SIG_TEXT}`),
    ).toThrow(/TEXT has 2 branded signature blocks/);
  });

  it('accepts exactly one signature', () => {
    expect(() => validateBeforeSend(`<p>Hello.</p>${SIG_HTML}`, `Hello.\n\n${SIG_TEXT}`)).not.toThrow();
  });
});

describe('validateBeforeSend — the false positive that blocked three jobs', () => {
  /**
   * Each of these reproduces a real production failure. The counts are the ones the
   * logs actually recorded.
   */

  it('Task Prompt Worker: a digest quoting four of Ali’s tasks now sends', () => {
    const tasks = [
      'Ali Muwwakkil to approve the Q3 curriculum',
      'Follow up with Ali Muwwakkil on the Anthropic thread',
      'Ali Muwwakkil: sign the Essnova teaming agreement',
      'Waiting on Ali Muwwakkil for the PaySimple decision',
    ];
    const html =
      '<div>Ready-to-run prompts</div>' +
      tasks.map((t) => `<div style="padding:10px">${t}</div>`).join('') +
      SIG_HTML;
    const text = `READY TO RUN\n${tasks.join('\n')}\n\n${SIG_TEXT}`;

    // Before the fix this threw: 'HTML has "Ali Muwwakkil" 4 times'.
    expect(() => validateBeforeSend(html, text)).not.toThrow();
  });

  it('David ad escalation: two mentions plus a signature now sends', () => {
    const html = `<p>David replied. Ali Muwwakkil needs to review before Thursday.</p>
      <blockquote>Original request from Ali Muwwakkil.</blockquote>${SIG_HTML}`;
    const text = `David replied. Ali Muwwakkil needs to review.\nOriginal from Ali Muwwakkil.\n\n${SIG_TEXT}`;

    expect(() => validateBeforeSend(html, text)).not.toThrow();
  });

  it('Family Command Center: five mentions plus a signature now sends', () => {
    const rows = Array.from(
      { length: 5 },
      (_, i) => `<tr><td>Task ${i + 1}</td><td>Ali Muwwakkil</td></tr>`,
    ).join('');
    const html = `<table>${rows}</table>${SIG_HTML}`;

    expect(() => validateBeforeSend(html, `Assigned to Ali Muwwakkil\n\n${SIG_TEXT}`)).not.toThrow();
  });
});

describe('validateBeforeSend — the other rules are untouched', () => {
  it('still rejects an em-dash in the HTML body', () => {
    expect(() => validateBeforeSend('<p>One thing — then another.</p>', 'ok')).toThrow(
      /Em-dash/,
    );
  });

  it('still rejects an em-dash in the text body', () => {
    expect(() => validateBeforeSend('<p>ok</p>', 'One thing — then another.')).toThrow(
      /Em-dash/,
    );
  });

  it('still rejects a branded signature alongside an informal closer', () => {
    const html = `<p>Thanks for the update.</p><p>Best,<br/>Ali</p>${SIG_HTML}`;
    expect(() => validateBeforeSend(html, 'ok')).toThrow(/branded signature AND informal signoff/);
  });

  it('reports every violation at once rather than only the first', () => {
    const html = `<p>One — two.</p>${SIG_HTML}${SIG_HTML}`;
    let message = '';
    try {
      validateBeforeSend(html, 'ok');
    } catch (err) {
      message = err.message;
    }
    expect(message).toMatch(/Em-dash/);
    expect(message).toMatch(/branded signature blocks/);
  });

  it('accepts an ordinary email with no signature at all', () => {
    expect(() => validateBeforeSend('<p>Short internal note.</p>', 'Short internal note.')).not.toThrow();
  });
});

describe('exported helpers keep their existing behaviour', () => {
  it('hasBrandedSignature detects the block', () => {
    expect(hasBrandedSignature(SIG_HTML)).toBe(true);
    expect(hasBrandedSignature('<p>nothing here</p>')).toBe(false);
  });

  it('findInformalSignoff detects a closer', () => {
    expect(findInformalSignoff('<p>Best,<br/>Ali</p>')).toBeTruthy();
    expect(findInformalSignoff('<p>nothing here</p>')).toBeNull();
  });
});

/* ────────────────────────────────────────────────────────────────────────────
 * THE TITLE MATCHER, widened and tightened together on 2026-12-11.
 *
 * Widened: it now sees "Forward Deployed Engineer" with no AI in it. Until that
 * day the campaign signature had carried that wording since the program rename
 * and no matcher anywhere could see it, so a stale title read as no title.
 *
 * Tightened: what may sit between "Managing Director" and the title is now
 * whitespace, markup, an entity or a separator, where it used to be eighty
 * characters of anything. Without that, accepting the AI-less title would have
 * made ordinary prose about the role read as a signature, which is the same
 * class of bug that killed three cron jobs silently for weeks.
 * ──────────────────────────────────────────────────────────────────────────── */

// The same block with the title it carried before 2026-12-11.
const SIG_HTML_STALE = SIG_HTML.replace(
  'Forward Deployed AI Engineer',
  'Forward Deployed Engineer',
);
const SIG_TEXT_STALE = SIG_TEXT.replace(
  'Forward Deployed AI Engineer',
  'Forward Deployed Engineer',
);

describe('the AI-less title is recognised as a signature', () => {
  it('hasBrandedSignature sees it in both bodies', () => {
    expect(hasBrandedSignature(SIG_HTML_STALE)).toBe(true);
    expect(hasBrandedSignature(SIG_TEXT_STALE)).toBe(true);
    expect(ALI_TITLE_PATTERN.test('Managing Director | Forward Deployed Engineer')).toBe(true);
  });

  it('the duplicate-signature rule counts it, so a stale block pasted twice fails', () => {
    // Before this change the title anchor could not see these blocks at all. The
    // address anchor still counted them, which is why this was a latent gap rather
    // than a live defect, and why the test below removes the address.
    expect(countSignatureBlocks(SIG_HTML_STALE + SIG_HTML_STALE)).toBe(2);
  });

  it('counts a stale block that carries no postal address, which the title anchor alone must catch', () => {
    // Ali dropped the address from his signature on 2026-12-10, so the address anchor
    // is no longer a safety net for new blocks: the title has to carry the count.
    const noAddress = SIG_HTML_STALE.replace(
      /<div style="margin-top: 10px[^>]*>200 Chisholm Place[^<]*<\/div>/,
      '',
    );
    expect(noAddress).not.toMatch(/Chisholm/);
    expect(countSignatureBlocks(noAddress)).toBe(1);
    expect(countSignatureBlocks(noAddress + noAddress)).toBe(2);
  });

  it('the double sign-off rule fires on a stale signature plus an informal closer', () => {
    const html = `<p>Thanks for the update.</p><p>Best,<br/>Ali</p>${SIG_HTML_STALE}`;
    expect(() => validateBeforeSend(html, 'ok')).toThrow(
      /branded signature AND informal signoff/,
    );
  });

  it('still sees the pre-rename title, so an old signed body is not read as unsigned', () => {
    expect(ALI_TITLE_PATTERN.test('Managing Director / AI Systems Architect')).toBe(true);
  });
});

describe('prose about the role is not a signature', () => {
  /**
   * "Forward Deployed Engineer" is the industry name for the job. It appears
   * correctly across program copy, pricing pages, decks and the alumni series, and
   * an email may well mention both it and Ali's role in the same sentence.
   */
  const PROSE = [
    ['his role and the job in one sentence',
      'Ali Muwwakkil, our Managing Director, on the Forward Deployed Engineer path.'],
    ['the AI form in prose, which the old eighty-character window DID match',
      'Our Managing Director has been talking about the Forward Deployed AI Engineer role.'],
    ['a Maya call script naming both',
      'Ali Muwwakkil, our Managing Director, personally reviews every Forward Deployed Engineer application.'],
    ['the role alone', 'Turn your people into Forward Deployed Engineers.'],
    ['the title with no role after it', 'Managing Director, Colaberry Inc.'],
  ];

  it.each(PROSE)('is not a signature: %s', (_label, body) => {
    expect(ALI_TITLE_PATTERN.test(body)).toBe(false);
    expect(countSignatureBlocks(`<p>${body}</p>`)).toBe(0);
  });

  it('a digest quoting the role three times plus one real signature counts one', () => {
    // The shape of the three jobs this module once killed, with the role in the copy.
    const body =
      '<p>Three Forward Deployed Engineer applications are waiting on Ali Muwwakkil.</p>'
      + '<p>Our Managing Director reviews each Forward Deployed Engineer offer.</p>'
      + SIG_HTML;
    expect(countSignatureBlocks(body)).toBe(1);
    expect(() => validateBeforeSend(body, 'ok')).not.toThrow();
  });
});

describe('the gap still spans real markup, which is why it is not whitespace only', () => {
  it('sees a title split across elements', () => {
    expect(hasBrandedSignature(
      '<div>Managing Director</div> <div>Forward Deployed AI Engineer</div>',
    )).toBe(true);
  });

  it('sees a title separated by an entity', () => {
    expect(ALI_TITLE_PATTERN.test('Managing Director &middot; Forward Deployed AI Engineer')).toBe(true);
    expect(ALI_TITLE_PATTERN.test('Managing Director &#124; Forward Deployed Engineer')).toBe(true);
  });

  it('is not a global regex, whose lastIndex would make a second call fail', () => {
    const body = 'Managing Director | Forward Deployed AI Engineer';
    expect(ALI_TITLE_PATTERN.test(body)).toBe(true);
    expect(ALI_TITLE_PATTERN.test(body)).toBe(true);
  });

  it('returns promptly on an adversarial body rather than backtracking forever', () => {
    // A bounded quantifier over single-character alternatives cannot blow up, but the
    // gap is the one part of this module a future edit could make quadratic, and a
    // validator that hangs blocks the send it was meant to check.
    const nasty = `Managing Director${' '.repeat(20000)}x`;
    const started = Date.now();
    expect(ALI_TITLE_PATTERN.test(nasty)).toBe(false);
    expect(countSignatureBlocks(nasty)).toBe(0);
    expect(Date.now() - started).toBeLessThan(2000);
  });
});

describe('parity with ALI_TITLE_PATTERN in config/aliSignature.ts', () => {
  /**
   * Two matchers for the same title in two runtimes: this module is plain .js outside
   * the typed tree and cannot import the TypeScript one. That is exactly how they
   * drifted apart in the first place, so the titles they accept are compared here.
   *
   * The GAP they allow differs on purpose. The TypeScript one reads plain text and
   * rendered bodies, so it allows whitespace around a separator; this one reads raw
   * HTML, where markup and entities land between the words. The cases below therefore
   * use a plain separator, where both must agree.
   */
  function typescriptPattern() {
    const src = fs.readFileSync(
      path.join(__dirname, '..', '..', '..', 'config', 'aliSignature.ts'),
      'utf8',
    );
    const m = src.match(/export const ALI_TITLE_PATTERN\s*=\s*\/(.+)\/i;/);
    if (!m) throw new Error('could not find ALI_TITLE_PATTERN in config/aliSignature.ts');
    return new RegExp(m[1], 'i');
  }

  const CASES = [
    ['the approved title, pipe', 'Managing Director | Forward Deployed AI Engineer', true],
    ['the approved title, slash', 'Managing Director / Forward Deployed AI Engineer', true],
    ['the AI-less title', 'Managing Director | Forward Deployed Engineer', true],
    ['the pre-rename title', 'Managing Director / AI Systems Architect', true],
    ['a bare mention', 'Ali Muwwakkil approved this on Thursday.', false],
    ['the role alone', 'Turn your people into Forward Deployed Engineers.', false],
    ['prose naming both', 'Our Managing Director, on the Forward Deployed Engineer path.', false],
    ['the title with nothing after it', 'Managing Director, Colaberry Inc.', false],
  ];

  it.each(CASES)('both matchers agree on %s', (_label, body, expected) => {
    expect(ALI_TITLE_PATTERN.test(body)).toBe(expected);
    expect(typescriptPattern().test(body)).toBe(expected);
  });
});
