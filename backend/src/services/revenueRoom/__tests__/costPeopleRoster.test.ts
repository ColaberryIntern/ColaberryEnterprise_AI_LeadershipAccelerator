import fs from 'fs';
import os from 'os';
import path from 'path';
import { loadPeopleRoster, parseRoster } from '../costPeopleRoster';

/**
 * The roster loader is the thing standing between a public repository and twenty-three
 * people's pay, so it is tested for the ways it could quietly do the wrong thing rather
 * than only for the way it works.
 *
 * The distinction these tests keep insisting on: an empty roster is reported as
 * `not-configured`, never as a roster that happens to be empty. A caller that cannot tell
 * those apart will render "nobody costs anything", which is the one wrong answer that looks
 * like a right one.
 */

const PERSON = {
  id: 'p1',
  name: 'A Person',
  role: 'Engineer',
  region: 'US',
  amount: 1000,
  unit: 'mo',
  fullTime: true,
  active: true,
  confidence: 'estimate',
};

let tmpDir: string;
let warnSpy: jest.SpyInstance;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'roster-'));
  // The loader logs refusals on purpose. Silence it so a passing run is readable, but keep
  // the spy so the tests below can assert that it actually did log.
  warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  warnSpy.mockRestore();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

function writeRoster(name: string, body: unknown): string {
  const file = path.join(tmpDir, name);
  fs.writeFileSync(file, typeof body === 'string' ? body : JSON.stringify(body), 'utf8');
  return file;
}

describe('where the roster is read from', () => {
  it('prefers inline JSON in the environment, which is how a container gets one', () => {
    const got = loadPeopleRoster({ COST_PANEL_PEOPLE: JSON.stringify([PERSON]) }, '');
    expect(got.source).toBe('env-inline');
    expect(got.people).toHaveLength(1);
    expect(got.people[0].id).toBe('p1');
  });

  it('falls to the named file when there is no inline roster', () => {
    const file = writeRoster('named.json', [PERSON]);
    const got = loadPeopleRoster({ COST_PANEL_PEOPLE_FILE: file }, '');
    expect(got.source).toBe('env-file');
    expect(got.people).toHaveLength(1);
  });

  it('falls to the local development file when the environment says nothing', () => {
    const file = writeRoster('local.json', [PERSON]);
    const got = loadPeopleRoster({}, file);
    expect(got.source).toBe('local-file');
    expect(got.people).toHaveLength(1);
  });

  it('skips a named file that is not there and still finds the local one', () => {
    const file = writeRoster('local.json', [PERSON]);
    const got = loadPeopleRoster(
      { COST_PANEL_PEOPLE_FILE: path.join(tmpDir, 'absent.json') },
      file,
    );
    expect(got.source).toBe('local-file');
  });

  it('reports not-configured, not an empty roster, when there is no source at all', () => {
    const got = loadPeopleRoster({}, path.join(tmpDir, 'absent.json'));
    expect(got.source).toBe('not-configured');
    expect(got.people).toEqual([]);
  });

  it('treats an empty or whitespace env value as absent rather than as empty JSON', () => {
    const file = writeRoster('local.json', [PERSON]);
    expect(loadPeopleRoster({ COST_PANEL_PEOPLE: '   ' }, file).source).toBe('local-file');
    expect(loadPeopleRoster({ COST_PANEL_PEOPLE_FILE: '  ' }, file).source).toBe('local-file');
  });
});

describe('when the roster is wrong rather than missing', () => {
  it('does not throw on unparseable JSON, and says why in the log', () => {
    const got = parseRoster('{not json', 'env-inline');
    expect(got.source).toBe('not-configured');
    expect(got.people).toEqual([]);
    expect(got.rejected).toEqual(['document is not valid JSON']);
    expect(warnSpy).toHaveBeenCalled();
    const logged = JSON.parse(warnSpy.mock.calls[0][0] as string);
    expect(logged.error_class).toBe('ValidationError');
    expect(logged.event).toBe('cost_roster_unparseable');
  });

  it('refuses a document that is an object instead of an array', () => {
    const got = parseRoster(JSON.stringify(PERSON), 'env-inline');
    expect(got.source).toBe('not-configured');
    expect(got.rejected).toEqual(['document is not an array']);
  });

  it('does not throw when the file cannot be read', () => {
    // A directory where a file is expected: readFileSync throws EISDIR.
    const dir = path.join(tmpDir, 'adirectory');
    fs.mkdirSync(dir);
    const got = loadPeopleRoster({ COST_PANEL_PEOPLE_FILE: dir }, '');
    expect(got.source).toBe('not-configured');
    const logged = JSON.parse(warnSpy.mock.calls[0][0] as string);
    expect(logged.error_class).toBe('UpstreamUnavailable');
  });

  it('drops a bad entry and keeps the good ones, rather than failing the whole roster', () => {
    const got = parseRoster(
      JSON.stringify([PERSON, { ...PERSON, id: 'p2', region: 'Mars' }]),
      'env-inline',
    );
    expect(got.people.map((p) => p.id)).toEqual(['p1']);
    expect(got.rejected).toEqual(['p2: region not one of US/India/Other']);
  });

  it.each([
    ['missing id', { ...PERSON, id: '' }, 'entry 0: missing id'],
    ['missing name', { ...PERSON, name: '  ' }, 'p1: missing name'],
    ['missing role', { ...PERSON, role: '' }, 'p1: missing role'],
    ['bad unit', { ...PERSON, unit: 'week' }, 'p1: unit not one of yr/mo/hr'],
    ['bad confidence', { ...PERSON, confidence: 'guess' },
      'p1: confidence not one of measured/estimate/unknown'],
    ['negative amount', { ...PERSON, amount: -1 },
      'p1: amount is not a number at or above zero'],
    ['non-numeric amount', { ...PERSON, amount: 'lots' },
      'p1: amount is not a number at or above zero'],
    ['non-boolean fullTime', { ...PERSON, fullTime: 'yes' }, 'p1: fullTime is not a boolean'],
    ['non-boolean active', { ...PERSON, active: 1 }, 'p1: active is not a boolean'],
    ['non-string note', { ...PERSON, note: 7 }, 'p1: note is not a string'],
    ['not an object', 'a string', 'entry 0: not an object'],
    ['null entry', null, 'entry 0: not an object'],
  ])('refuses an entry with a %s', (_label, entry, reason) => {
    const got = parseRoster(JSON.stringify([entry]), 'env-inline');
    expect(got.people).toEqual([]);
    expect(got.rejected).toEqual([reason]);
    expect(got.source).toBe('not-configured');
  });

  it('refuses a duplicate id rather than letting the later one win silently', () => {
    const got = parseRoster(JSON.stringify([PERSON, { ...PERSON, amount: 9999 }]), 'env-inline');
    expect(got.people).toHaveLength(1);
    expect(got.people[0].amount).toBe(1000);
    expect(got.rejected).toEqual(['p1: duplicate id']);
  });

  it('never puts roster contents in the log', () => {
    parseRoster(JSON.stringify([{ ...PERSON, region: 'Mars' }]), 'env-inline');
    const logged = warnSpy.mock.calls.map((c) => String(c[0])).join('\n');
    expect(logged).not.toContain('A Person');
    expect(logged).not.toContain('1000');
  });
});

describe('boundaries and replayability', () => {
  it('accepts zero as an amount, which is a measurement and not a gap', () => {
    const got = parseRoster(JSON.stringify([{ ...PERSON, amount: 0 }]), 'env-inline');
    expect(got.people).toHaveLength(1);
    expect(got.people[0].amount).toBe(0);
  });

  it('reports an array that parsed but held nobody as not-configured', () => {
    expect(parseRoster('[]', 'env-inline').source).toBe('not-configured');
  });

  it('keeps an optional note when there is one and omits the key when there is not', () => {
    expect(parseRoster(JSON.stringify([PERSON]), 'env-inline').people[0]).not.toHaveProperty('note');
    const withNote = parseRoster(JSON.stringify([{ ...PERSON, note: ' why ' }]), 'env-inline');
    expect(withNote.people[0].note).toBe('why');
  });

  it('is idempotent: the same input read twice gives the same roster', () => {
    const file = writeRoster('local.json', [PERSON, { ...PERSON, id: 'p2' }]);
    const first = loadPeopleRoster({}, file);
    const second = loadPeopleRoster({}, file);
    expect(second).toEqual(first);
  });

  it('hands back its own objects, so a caller cannot mutate the loaded roster for everyone', () => {
    const file = writeRoster('local.json', [PERSON]);
    const first = loadPeopleRoster({}, file);
    first.people[0].amount = 1;
    expect(loadPeopleRoster({}, file).people[0].amount).toBe(1000);
  });
});
