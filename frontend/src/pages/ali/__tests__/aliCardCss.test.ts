import fs from 'fs';
import path from 'path';

/**
 * SC2.1: the card's stylesheet cannot reach any other page. Every selector, including those inside @media, starts with
 * the root class .ali-card, and the theme's custom properties are declared only on that root. A selector added without
 * the prefix fails here.
 */
const CSS = fs.readFileSync(path.join(__dirname, '..', 'aliCard.css'), 'utf8');
const ROOT = '.ali-card';

/** Selector lists of every style rule, skipping @keyframes bodies (their "from"/"to"/% are not selectors). */
function selectors(css: string): string[] {
  const src = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const out: string[] = [];
  let i = 0;
  const walk = (inKeyframes: boolean): void => {
    let prelude = '';
    while (i < src.length) {
      const ch = src[i++];
      if (ch === '{') {
        const p = prelude.trim();
        prelude = '';
        if (p.startsWith('@keyframes')) walk(true);
        else if (p.startsWith('@')) walk(false);
        else {
          if (!inKeyframes) out.push(...p.split(',').map((s) => s.trim()));
          let depth = 1;
          while (i < src.length && depth > 0) { if (src[i] === '{') depth++; if (src[i] === '}') depth--; i++; }
        }
      } else if (ch === '}') return;
      else prelude += ch;
    }
  };
  walk(false);
  return out;
}

describe('aliCard.css is scoped to the card', () => {
  const all = selectors(CSS);

  it('parses a real number of selectors (the parser is not vacuous)', () => {
    expect(all.length).toBeGreaterThan(40);
    expect(all).toContain('.ali-card .ac-tiles');
    expect(all).toContain('.ali-card *'); // from inside @media
  });

  it('every selector starts with the root class', () => {
    const stray = all.filter((s) => s !== ROOT && !s.startsWith(`${ROOT} `) && !s.startsWith(`${ROOT}:`) && !s.startsWith(`${ROOT}.`));
    expect(stray).toEqual([]);
  });

  it('custom properties are declared only on the root rule', () => {
    const src = CSS.replace(/\/\*[\s\S]*?\*\//g, '');
    const rules = [...src.matchAll(/([^{}]+)\{([^{}]*)\}/g)];
    const declaring = rules.filter((m) => /(^|[;\s])--ac-[a-z-]+\s*:/.test(m[2])).map((m) => m[1].trim());
    expect(declaring).toEqual([ROOT]);
  });

  it('headings set their own color, so the app-wide dark h1-h6 color cannot reach the dark card', () => {
    const src = CSS.replace(/\/\*[\s\S]*?\*\//g, '');
    const colored = [...src.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter((m) => /(^|[;\s])color\s*:\s*var\(--ac-paper\)/.test(m[2]))
      .flatMap((m) => m[1].split(',').map((x) => x.trim()));
    for (const h of ['h1', 'h2', 'h3']) expect(colored).toContain(`${ROOT} ${h}`);
  });

  it('the parser catches an unscoped selector, including one inside @media', () => {
    expect(selectors('.ali-card .a{} .b{}')).toContain('.b');
    expect(selectors('@media (max-width:1px){ body{} }')).toEqual(['body']);
    expect(selectors('@keyframes x{from{} to{}} .ali-card{}')).toEqual(['.ali-card']);
  });
});
