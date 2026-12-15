/**
 * productDemoChrome: how the product demo LOOKS and PRINTS, lifted out of
 * `productDemoStory.ts` verbatim on 2026-12-14.
 *
 * ## Why it moved
 *
 * `productDemoStory.ts` reached exactly 500 lines, the hard ceiling in
 * CLAUDE.md's Modular Composition Rule, and the rule is explicit that the next
 * change to a file at the ceiling splits it before adding new code. The section
 * being added there answers "what are they walking away with"; these two
 * sections answer "what does the page look like and how does it print". Those
 * are different questions, so this is where the seam already was.
 *
 * Nothing here was rewritten in the move. The branding rule is the one that
 * stops a runner inventing a Colaberry mark, which it did on 2026-12-12, and
 * the printing rule is the one that stops a deck that only works on screen.
 * Both are load-bearing and both are proven by tests that moved with them.
 *
 * PURE. No arguments, byte-identical lines out, so a test can diff it.
 */
import { bullet } from './commandCenterTabContext';
import {
  ENTERPRISE_ACCENT, ENTERPRISE_ACCENT_DARK, ENTERPRISE_LOCKUP_CSS, ENTERPRISE_LOCKUP_HTML,
} from './colaberryMark';

/** The branding rule and the printing rule, in the order the brief reads them. */
export function chromeAndPrinting(): string[] {
  const lines: string[] = [];

  lines.push('### Branding, and the line not to cross');
  lines.push('');
  lines.push(
    'Use the client\'s own colors INSIDE the product you are showing — their screens should look '
    + 'like theirs. Everything around the product is Colaberry chrome: our wordmark, our type, our '
    + 'surface. **Never use the client\'s logo, and never embed an image of one.** The presentation '
    + 'should read as ours, showing something that will become theirs. A page wearing their logo '
    + 'reads as a forgery, whatever the intent.',
  );
  lines.push('');
  lines.push(
    'The simplest way to hold that line is to ship zero `<img>` elements: draw everything in inline '
    + 'SVG. Then there is no file that could be a logo.',
  );
  lines.push('');

  /*
   * THE MARK, SUPPLIED RATHER THAN NAMED.
   *
   * The paragraph above asked for "our wordmark" and the briefs gave the runner no way to obtain
   * one. On 2026-12-12 it did the only thing that instruction permits: it invented a mark, an arc
   * glyph in the accent color beside the words "Colaberry Enterprise", and shipped it on a page
   * meant for a paying client. Ali: "it's using incorrect logos on the Colaberry Enterprise
   * branding."
   *
   * Asking more firmly would change nothing. A brief that demands an asset it does not carry is
   * answered with a forgery every time, because forging is the only available compliance. So the
   * geometry travels in the brief, verbatim, and `checkProductDemo` refuses a page that does not
   * contain it.
   */
  lines.push('**Our mark is given to you below. Use it exactly, and draw no other mark.**');
  lines.push('');
  lines.push('```html');
  lines.push(ENTERPRISE_LOCKUP_HTML);
  lines.push('```');
  lines.push('');
  lines.push('```css');
  lines.push(ENTERPRISE_LOCKUP_CSS);
  lines.push('```');
  lines.push('');
  lines.push(
    `Paste both blocks in and put the lockup in the page header. The accent is \`${ENTERPRISE_ACCENT}\` `
    + `on light ground and \`${ENTERPRISE_ACCENT_DARK}\` on dark; the mark takes it from \`currentColor\`, `
    + 'so it needs no second copy. Keep it horizontal, at least 120px wide, the mark at least 16px, '
    + 'and never stretch, rotate or add effects to it.',
  );
  lines.push('');
  lines.push(
    '**Do not draw a Colaberry mark of your own, and do not approximate this one from memory.** '
    + 'There is exactly one correct shape and it is in the block above. A page that carries a '
    + 'different glyph beside our name is claiming a brand it does not have, which is the same '
    + 'defect as wearing the client\'s logo. The platform checks for this one and refuses a '
    + 'product demo without it.',
  );
  lines.push('');

  lines.push('### Printing');
  lines.push('');
  lines.push(
    'This gets sent as a PDF, so printing is a feature, not an afterthought. Two things break it, '
    + 'and both have shipped before:',
  );
  lines.push('');
  lines.push(bullet(
    'Declare the page size in INCHES, not pixels: `@page { size: 13.333in 7.5in; margin: 0 }`. A '
    + 'pixel size larger than any real paper is discarded, and the browser falls back to portrait '
    + 'Letter and rotates every slide sideways.',
  ));
  lines.push(bullet(
    'The print engine does NOT lay the page out at the paper\'s width — measured at under 900 CSS '
    + 'pixels for a 13.333in page, then scaled up to the sheet. Every responsive breakpoint fires '
    + 'while printing, so a three-column slide silently becomes one column. Re-assert the screen\'s '
    + 'own grid inside `@media print`.',
  ));
  lines.push('');
  lines.push(
    'Check it by looking at the printed pages, not at the page in a browser. They are not the same '
    + 'thing, which is the point.',
  );
  lines.push('');
  return lines;
}
