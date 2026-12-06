jest.mock('../../config/database', () => ({
  sequelize: { close: jest.fn(), authenticate: jest.fn() },
}));

import { formatStanding, main } from '../mayaEvidenceStanding';
import { evaluateStanding, readSendEmailEvidence } from '../../services/maya/sendEmailEvidenceFloor';

jest.mock('../../services/maya/sendEmailEvidenceFloor', () => {
  const actual = jest.requireActual('../../services/maya/sendEmailEvidenceFloor');
  return { ...actual, readSendEmailEvidence: jest.fn() };
});

/**
 * The read-only "where do we stand" surface. It is the one Ali actually runs, from a shell on
 * the production host, so what it PRINTS is the contract - a wrong number here is worse than no
 * script, because it would be believed.
 *
 * `evaluateStanding` is the real one throughout; only the database read is mocked.
 */

const mockRead = readSendEmailEvidence as jest.MockedFunction<typeof readSendEmailEvidence>;

describe('formatStanding', () => {
  it('shows both lines unticked and the shortfall when the floor is not met', () => {
    const out = formatStanding(evaluateStanding({ decisions: 9, rejections: 2 })).join('\n');
    expect(out).toContain('[ ] decisions   9 of 20');
    expect(out).toContain('11 short');
    expect(out).toContain('[ ] rejections  2 of 5');
    expect(out).toContain('3 short');
    expect(out).toContain('NOT MET');
  });

  it('ticks the half that is met and leaves the other unticked', () => {
    // The case that reads wrong if the marks are driven by `meetsFloor` instead of each
    // shortfall: 40 decisions is genuinely done, and showing it as outstanding would send
    // somebody off to collect decisions that are already there.
    const out = formatStanding(evaluateStanding({ decisions: 40, rejections: 1 })).join('\n');
    expect(out).toContain('[x] decisions');
    expect(out).toContain('[ ] rejections');
    expect(out).toContain('NOT MET');
  });

  it('says MET without saying promotion is approved', () => {
    // A clean "[x] [x]" with nothing beside it reads as permission, and the floor is one
    // prerequisite of four.
    const out = formatStanding(evaluateStanding({ decisions: 20, rejections: 5 })).join('\n');
    expect(out).toContain('[x] decisions');
    expect(out).toContain('[x] rejections');
    expect(out).toContain('MET');
    expect(out).toContain('GROWTH_JOURNEY_EXECUTION_ENABLED');
    expect(out).toContain('MAYA_PROMOTION_CHECKLIST');
  });

  it('names the floor and whose decision it is', () => {
    const out = formatStanding(evaluateStanding({ decisions: 0, rejections: 0 })).join('\n');
    expect(out).toContain('20 decisions, at least 5 rejections');
    expect(out).toContain('2026-12-06');
  });

  it('never prints two blank lines in a row', () => {
    for (const counts of [{ decisions: 0, rejections: 0 }, { decisions: 20, rejections: 5 }]) {
      const lines = formatStanding(evaluateStanding(counts));
      const doubled = lines.some((l, i) => l === '' && lines[i - 1] === '');
      expect(doubled).toBe(false);
    }
  });
});

describe('main', () => {
  let logged: string[];
  let spy: jest.SpyInstance;

  beforeEach(() => {
    logged = [];
    spy = jest.spyOn(console, 'log').mockImplementation((...a: unknown[]) => { logged.push(a.join(' ')); });
    mockRead.mockResolvedValue(evaluateStanding({ decisions: 9, rejections: 2 }));
  });
  afterEach(() => spy.mockRestore());

  it('prints the checklist by default', async () => {
    await main([]);
    expect(logged.join('\n')).toContain('[ ] decisions   9 of 20');
  });

  it('prints one JSON document with --json, carrying the floor as well as the standing', async () => {
    await main(['--json']);
    const doc = JSON.parse(logged.join('\n'));
    expect(doc.floor).toEqual({ decisions: 20, rejections: 5 });
    expect(doc.standing).toMatchObject({ decisions: 9, rejections: 2, meetsFloor: false });
  });

  it('refuses an unknown argument rather than ignoring it', async () => {
    // A typo'd flag that silently prints the default is how somebody reads a human checklist
    // believing they asked for JSON, or asks for a filter that was never applied.
    await expect(main(['--decisions=40'])).rejects.toThrow(/unknown argument/);
    expect(logged).toHaveLength(0);
  });

  it('CONTROL: it reads the queue rather than printing a hardcoded standing', async () => {
    mockRead.mockResolvedValue(evaluateStanding({ decisions: 20, rejections: 5 }));

    await main([]);

    expect(logged.join('\n')).toContain('[x] decisions   20 of 20');
    expect(mockRead).toHaveBeenCalled();
  });
});
