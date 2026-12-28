import fs from 'fs';
import path from 'path';

/**
 * The contact's card is light. On /ali/p it sits inside .ali-card, whose `.ali-card h1, .ali-card h2, .ali-card h3`
 * rule makes headings light (aliCard.css); the greeting h3 was light on light and could not be read. The card's own
 * rule must outrank that one, so it cannot depend on which stylesheet loads last.
 */
const RC = fs.readFileSync(path.join(__dirname, '..', 'recipientCard.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const AC = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'pages', 'ali', 'aliCard.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
/** Every declaration block whose selector list names `sel`, joined (a selector can appear in several rules). */
const rule = (css: string, sel: string): string | null => {
  const bodies = css.split('}').map((chunk) => chunk.split('{'))
    .filter(([sels, body]) => body !== undefined && sels.split(',').map((x) => x.trim()).includes(sel)).map(([, body]) => body);
  return bodies.length ? bodies.join(';') : null;
};
const color = (body: string | null): string | null => body?.match(/(?:^|;)\s*color:\s*([^;]+)/)?.[1].trim() ?? null;

describe('recipient card heading color', () => {
  it('the /ali theme does make h3 light (the reason for the rule below)', () => {
    expect(color(rule(AC, '.ali-card h3'))).toBe('var(--ac-paper)');
  });
  it('the greeting is dark inside .ali-card, with a more specific selector than the theme rule', () => {
    expect(color(rule(RC, '.ali-card .rc-card h3'))).toBe('#14202e');
  });
  it('and dark outside it (the review preview)', () => {
    expect(color(rule(RC, '.rc-card h3'))).toBe('#14202e');
  });
});
