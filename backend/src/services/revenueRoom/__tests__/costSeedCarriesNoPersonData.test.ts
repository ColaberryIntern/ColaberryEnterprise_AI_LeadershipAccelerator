import fs from 'fs';
import path from 'path';

/**
 * This test exists because of what happened, not because of what might.
 *
 * `costInputsSeed.ts` carried twenty-three real people by full name, each beside a monthly pay
 * figure, with two of them annotated with the date they were laid off. It was committed to a
 * PUBLIC repository on 2026-11-29 and was readable by anyone until 2026-12-09. The cost panel's
 * own access gate was correct and working the entire time and made no difference, because
 * reading a file on GitHub does not go through the panel.
 *
 * Every check below is the shape of that specific mistake. If one fails, do not relax it - the
 * roster belongs in `cost-panel-people.json`, supplied at runtime and never committed. See
 * `costPeopleRoster.ts`.
 *
 * ── WHY THE CHECKS RUN ON CODE WITH THE COMMENTS REMOVED ─────────────────────────────────
 *
 * The first draft of this file scanned the raw text and failed twice, both times on itself:
 * once on the prose above, which has to say the words "laid off" to explain what went wrong,
 * and once on `SEED_REVENUE`'s notes, which carry dollar figures for company revenue lines and
 * are exactly the kind of cited evidence this repository wants. Neither is person data. A guard
 * that fires on its own documentation gets switched off, so the checks look at data literals
 * and the prose is excluded on purpose.
 */

const REVENUE_ROOM = path.resolve(__dirname, '..');
const SEED = path.join(REVENUE_ROOM, 'costInputsSeed.ts');
const REPO_ROOT = path.resolve(__dirname, '../../../../..');
const ROSTER_RELATIVE = 'backend/cost-panel-people.json';

/** Block comments, and line comments that are a whole line, so a `//` inside a string survives. */
function stripComments(text: string): string {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter((line) => !line.trim().startsWith('//'))
    .join('\n');
}

const seedText = fs.readFileSync(SEED, 'utf8');
const seedCode = stripComments(seedText);

describe('costInputsSeed.ts holds no person-level data', () => {
  it('stripped the comments without emptying the file, so the checks below are real', () => {
    // If stripComments ever eats everything, every assertion here would pass vacuously.
    expect(seedCode).toContain('SEED_PEOPLE');
    expect(seedCode).toContain('SEED_REVENUE');
    expect(seedCode.length).toBeGreaterThan(400);
  });

  it('declares no name at all', () => {
    // Both quote styles: the roster had one name in double quotes, for the apostrophe in it.
    expect(seedCode.match(/name: *['"]/g) ?? []).toEqual([]);
  });

  it('declares no roster entry literal', () => {
    // Every literal entry opened with an id followed immediately by a name.
    expect(seedCode).not.toMatch(/\{ *id: *['"][^'"]+['"], *name:/);
    // And nothing should declare a person's pay field at all in this file any more.
    expect(seedCode).not.toMatch(/amount: *-?\d/);
  });

  it('takes the roster from the runtime loader', () => {
    expect(seedText).toContain('loadPeopleRoster');
    expect(seedText).toContain('PEOPLE_ROSTER_SOURCE');
  });

  it('records nobody as laid off, and carries no tax document figure', () => {
    expect(seedCode).not.toMatch(/laid off/i);
    expect(seedCode).not.toMatch(/terminated/i);
    expect(seedCode).not.toMatch(/1099-NEC/i);
  });
});

describe('nothing in revenueRoom pairs a name with an amount', () => {
  // The exposure shape, stated exactly: a name literal and a pay amount on one line. Company
  // line items such as `label: 'Meta advertising'` are untouched by this, which is why it looks
  // for `name:` specifically and for an amount beside it.
  const sources = fs
    .readdirSync(REVENUE_ROOM)
    .filter((f) => f.endsWith('.ts'))
    .map((f) => ({ file: f, code: stripComments(fs.readFileSync(path.join(REVENUE_ROOM, f), 'utf8')) }));

  it('found the files it means to check', () => {
    expect(sources.length).toBeGreaterThan(5);
    expect(sources.map((s) => s.file)).toContain('costInputsSeed.ts');
  });

  it.each(sources.map((s) => s.file))('%s pairs no name with an amount', (file) => {
    const code = sources.find((s) => s.file === file)!.code;
    const offenders = code
      .split('\n')
      .map((line, i) => ({ line, n: i + 1 }))
      .filter(({ line }) => /name: *['"][^'"]+['"]/.test(line) && /(amount|monthly): *-?\d/.test(line))
      .map(({ n }) => `${file}:${n}`);
    expect(offenders).toEqual([]);
  });
});

describe('the roster file can never be committed', () => {
  const gitignore = fs.readFileSync(path.join(REPO_ROOT, '.gitignore'), 'utf8');

  it('resolved the repository root, so the check below is real', () => {
    // A wrong REPO_ROOT would make this suite pass by reading the wrong file.
    expect(fs.existsSync(path.join(REPO_ROOT, 'package.json'))).toBe(true);
    expect(gitignore.length).toBeGreaterThan(0);
  });

  it('is named in .gitignore', () => {
    const ignored = gitignore
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'));
    expect(ignored).toContain(ROSTER_RELATIVE);
  });
});
