/**
 * threeSurfaceShape — the READ side of the three-surface rollout, and the rule that the env flag
 * is not the source of truth for it.
 *
 * Four things are proved here, and the fourth is the one that would otherwise rot:
 *
 *   1. the comparison, in BOTH directions, including lists that LOOK like the composed one;
 *   2. the row lookup, including what it does when the database is unavailable;
 *   3. that the resolved story id is what is looked up, so a domain board is asked about the row
 *      it actually carries;
 *   4. a SOURCE invariant — that no READ path reaches for `env.sbpThreeSurfaces`. That is
 *      mechanical because it describes a mistake a future change makes by omission, and an
 *      omission is exactly what a behaviour-only suite cannot see.
 */
import fs from 'fs';
import path from 'path';

const findOne = jest.fn(async () => null as unknown);
jest.mock('../../../models/StudentTask', () => ({
  __esModule: true,
  default: { findOne: (...a: unknown[]) => findOne(...(a as [])) },
}));

import { isThreeSurfaceAcceptance, threeSurfaceMaterializedFor } from '../threeSurfaceShape';
import { threeSurfaceAcceptance } from '../threeSurfaceStory';
import { COMMAND_CENTER_ACCEPTANCE, COMMAND_CENTER_STORY_ID } from '../commandCenterStory';

const PROJECT = '11111111-1111-1111-1111-111111111111';
const composed = () => threeSurfaceAcceptance();

beforeEach(() => {
  jest.clearAllMocks();
  findOne.mockResolvedValue(null);
});

describe('isThreeSurfaceAcceptance: the comparison, both directions', () => {
  it('recognises the composed list, as an array and as the JSON a driver may not have parsed', () => {
    expect(isThreeSurfaceAcceptance(composed())).toBe(true);
    expect(isThreeSurfaceAcceptance(JSON.stringify(composed()))).toBe(true);
  });

  it('rejects the old one-surface list, which is what every existing row holds', () => {
    expect(isThreeSurfaceAcceptance([...COMMAND_CENTER_ACCEPTANCE])).toBe(false);
  });

  /**
   * The false rows live in the same block as the true ones deliberately. A suite that listed only
   * the positive case would pass with `return true`, which is the recurring defect in this repo.
   */
  it('rejects anything that is merely CLOSE to the composed list', () => {
    const full = composed();
    // One line short.
    expect(isThreeSurfaceAcceptance(full.slice(0, full.length - 1))).toBe(false);
    // One line too many.
    expect(isThreeSurfaceAcceptance([...full, 'and one more thing'])).toBe(false);
    // Right length, one line reworded — a drifted row is NOT this shape.
    const reworded = [...full];
    reworded[0] = `${reworded[0]} (reworded)`;
    expect(isThreeSurfaceAcceptance(reworded)).toBe(false);
    // Right lines, wrong ORDER. Order is displayed and seeded, so it is a real difference.
    expect(isThreeSurfaceAcceptance([...full].reverse())).toBe(false);
  });

  it('rejects null, undefined, a bare string, a number and an object', () => {
    expect(isThreeSurfaceAcceptance(null)).toBe(false);
    expect(isThreeSurfaceAcceptance(undefined)).toBe(false);
    expect(isThreeSurfaceAcceptance('')).toBe(false);
    expect(isThreeSurfaceAcceptance('all three surfaces work')).toBe(false);
    expect(isThreeSurfaceAcceptance(19)).toBe(false);
    expect(isThreeSurfaceAcceptance({ 0: 'a' })).toBe(false);
  });
});

describe('threeSurfaceMaterializedFor: the board row is the source of truth', () => {
  it('is true when the row holds the composed criteria', async () => {
    findOne.mockResolvedValue({ acceptance: composed() });
    expect(await threeSurfaceMaterializedFor(PROJECT, COMMAND_CENTER_STORY_ID)).toBe(true);
  });

  it('is false when the row holds the old criteria — every existing build keeps today behaviour', async () => {
    findOne.mockResolvedValue({ acceptance: [...COMMAND_CENTER_ACCEPTANCE] });
    expect(await threeSurfaceMaterializedFor(PROJECT, COMMAND_CENTER_STORY_ID)).toBe(false);
  });

  it('is false when there is no such row at all', async () => {
    findOne.mockResolvedValue(null);
    expect(await threeSurfaceMaterializedFor(PROJECT, COMMAND_CENTER_STORY_ID)).toBe(false);
  });

  it('looks up THIS project and the RESOLVED story id, reading only the criteria column', async () => {
    // A domain board carries `<domain>.STORY-000` and no bare row, so looking up the bare constant
    // there would answer false for a reason that has nothing to do with the shape.
    findOne.mockResolvedValue({ acceptance: composed() });
    await threeSurfaceMaterializedFor(PROJECT, 'platform.STORY-000');
    expect(findOne).toHaveBeenCalledWith({
      where: { project_id: PROJECT, story_id: 'platform.STORY-000' },
      attributes: ['acceptance'],
    });
  });

  it('answers false without a query when either the project or the story id is missing', async () => {
    // Not a failure — an ANSWER. Nothing can hold a row, and the platform-built Command Center
    // has no story of this shape to judge.
    for (const [p, s] of [[null, COMMAND_CENTER_STORY_ID], [PROJECT, null], ['', ''], [undefined, undefined]] as const) {
      expect(await threeSurfaceMaterializedFor(p as any, s as any)).toBe(false);
    }
    expect(findOne).not.toHaveBeenCalled();
  });

  it('fails SOFT to false and LOGS with an error class when the lookup throws', async () => {
    // Verification and pricing both run on a schedule. A throw here would take down a whole run
    // and pay nothing for ANY story on the build; false degrades the shape question alone.
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    findOne.mockRejectedValue(new TypeError('no database'));
    expect(await threeSurfaceMaterializedFor(PROJECT, COMMAND_CENTER_STORY_ID)).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    const line = JSON.parse(warn.mock.calls[0][0] as string);
    expect(line.event).toBe('three_surface_shape_lookup_failed');
    expect(line.error_class).toBe('TypeError');
    expect(line.outcome).toBe('partial');
    expect(line.context).toMatchObject({ projectId: PROJECT, fell_back_to: false });
    warn.mockRestore();
  });
});

/**
 * THE SOURCE INVARIANT.
 *
 * `env.sbpThreeSurfaces` decides whether a NEW build is written in the new shape. It must never
 * decide how an EXISTING build is graded or priced: narrowing or retiring the rollout would then
 * grade a student against five criteria while their board row showed nineteen, and pay one unit
 * for three surfaces' work. That is the orphaning defect `connectedDemoFlag` documents, and this
 * block is the same guard one feature further on.
 */
describe('no READ path consults the env flag', () => {
  const SRC = path.resolve(__dirname, '../../..');
  const rel = (f: string) => path.relative(SRC, f).split(path.sep).join('/');

  function walk(dir: string, out: string[] = []): string[] {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (e.name === 'node_modules' || e.name === '__tests__') continue;
        walk(p, out);
      } else if (e.name.endsWith('.ts')) out.push(p);
    }
    return out;
  }

  /**
   * The WRITE paths, and only the write paths. Every file here answers "should this build BE
   * written in the new shape?"; nothing here answers "what does this build's row SAY?".
   *
   * RND-34 added the second entry, and adding it was the point of the ticket. Until then the
   * backfill was the ONLY thing that read the setting, so a PUBLISH always wrote the old shape
   * and the feature was reachable only by running the backfill by hand. This suite pinned that
   * fact rather than smoothing it over, which is why fixing it had to come through here: the
   * list changing is a deliberate act, never a surprise.
   */
  const ALLOWED = [
    // `config/env.ts` is deliberately NOT here: it reads `process.env.SBP_THREE_SURFACES` to
    // DEFINE the setting and never dereferences `env.sbpThreeSurfaces`, so it is not a consumer
    // and listing it would have made the vacuity check below fail - which it did.
    'scripts/backfillStory000Prompt.ts',
    // RND-34: the publish path now ASKS. This is the only place a new build can be written in
    // the new shape, and the orchestrator resolves it ONCE above both of its return paths.
    'services/sbp/sbpOrchestrator.ts',
  ];

  it('is referenced in the write paths and nowhere else', () => {
    const offenders = walk(SRC)
      .filter((f) => fs.readFileSync(f, 'utf8').includes('env.sbpThreeSurfaces'))
      .map(rel)
      .filter((f) => !ALLOWED.includes(f));
    expect(offenders).toEqual([]);
  });

  it('and it IS referenced there, so the rule is not vacuously satisfied', () => {
    for (const f of ALLOWED) {
      expect(fs.readFileSync(path.join(SRC, f), 'utf8')).toContain('env.sbpThreeSurfaces');
    }
  });

  it('and the sweep actually reads files, proved against a string that must be found', () => {
    // The control. A broken walk returns nothing and makes the test above pass forever.
    const hits = walk(SRC).filter((f) => fs.readFileSync(f, 'utf8').includes('threeSurfaceMaterializedFor'));
    // The module, plus the two read paths that resolve the shape from the board.
    expect(hits.length).toBeGreaterThanOrEqual(3);
  });

  it('the pricing and verifying paths resolve the shape from the BOARD', () => {
    // Named explicitly, because "nobody reads the flag" is also satisfied by nobody asking at all
    // — which is exactly the state this change found: both paths defaulted the argument to false.
    for (const f of [
      'services/sbp/verification/storyPoints.ts',
      'services/sbp/verification/buildVerificationService.ts',
    ]) {
      expect(fs.readFileSync(path.join(SRC, f), 'utf8')).toContain('threeSurfaceMaterializedFor(');
    }
  });
});
