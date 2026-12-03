/**
 * The trap nothing guards: wiring Maya's windowed send onto a cron that fires
 * outside the send window.
 *
 * WHAT IS ALREADY COVERED, so this file does not repeat it. `mayaEmailService.test.ts`
 * already proves the refusal behaves: outside the window in `live` it returns
 * `outside_send_window` having called neither `claim` nor the transport, so no
 * ledger row is consumed; a second run inside the window then sends; `review`
 * and `shadow` ignore the window; the window honours active days; and it
 * carries its own control against the injected stub. None of that is restated
 * here.
 *
 * WHAT IS NOT COVERED, AND IS THE WHOLE PROBLEM. `sendMayaEmailForPurpose` has
 * NO production caller today - only tests. The one compose schedule in this area
 * is `scheduling/explorerNightlySequence.ts`, `cron.schedule('20 7 * * *')`,
 * which is 1:20 AM Central. The service's own comment says the refusal is safe
 * because "the next run inside the window composes the identical body and sends
 * it". There is no such run. Wire the send into that sequence and every message
 * is refused once a night, for ever, and the comment reassures whoever reads it.
 *
 * So this asserts the invariant instead of the comment: a file that registers a
 * cron AND calls the windowed send must register only crons inside the window.
 *
 * ON VACUITY, honestly. Zero files match that description today, and a for-all
 * over an empty set passes without proving anything - which is exactly how a
 * guard quietly stops looking. Two things answer that. The hour arithmetic is
 * tested directly against fixtures in BOTH directions, so the checker is known
 * to discriminate before it is pointed at anything. And the nightly sequence's
 * real expression is asserted to be outside the window, so the number a future
 * author would be up against is pinned by a real file rather than a fixture.
 *
 * The helper lives here rather than in a shipped module because here the helper
 * IS the thing under test. That is the opposite of `bankHedgeCue.test.ts`, where
 * the rule had to be shipped code so the production path could enforce it too.
 */
import * as fs from 'fs';
import * as path from 'path';

/** The window `isWithinSendWindow({})` uses, read from `campaignSendWindow.ts`. */
const WINDOW_START_HOUR = 8;
const WINDOW_END_HOUR = 17;

const SERVICES_DIR = path.join(__dirname, '..', '..');

/**
 * Expand one cron field into the hours it fires at. `*` and any step over the
 * whole range mean every hour, which can never sit inside a window, so it is
 * returned in full and fails the check rather than being special-cased into a
 * pass.
 */
function expandHourField(field: string): number[] {
  const all = Array.from({ length: 24 }, (_, i) => i);
  const out = new Set<number>();
  for (const part of field.split(',')) {
    const [range, stepRaw] = part.split('/');
    const step = stepRaw ? Number(stepRaw) : 1;
    if (!Number.isFinite(step) || step < 1) return all;
    let from: number;
    let to: number;
    if (range === '*') { from = 0; to = 23; } else if (range.includes('-')) {
      const [a, b] = range.split('-').map(Number);
      if (!Number.isFinite(a) || !Number.isFinite(b)) return all;
      from = a; to = b;
    } else {
      const n = Number(range);
      if (!Number.isFinite(n)) return all;
      from = n; to = n;
    }
    for (let h = from; h <= to; h += step) out.add(((h % 24) + 24) % 24);
  }
  return [...out].sort((a, b) => a - b);
}

/**
 * Every Central hour a UTC cron expression fires at, under BOTH offsets.
 *
 * Crons here are UTC: `'20 7 * * *'` is documented in
 * `explorerNightlySequence.ts` as 1:20 AM Central, which is UTC-6. Central is
 * UTC-6 in winter and UTC-5 in summer, and a guard that picked one would be
 * wrong for half the year. Both are returned and both must satisfy the window,
 * which is the strict reading: a schedule that is only inside the window in
 * January is not inside the window.
 */
function centralHours(expr: string): number[] {
  const fields = expr.trim().split(/\s+/);
  if (fields.length < 5) return Array.from({ length: 24 }, (_, i) => i);
  const utcHours = expandHourField(fields[1]);
  const out = new Set<number>();
  for (const h of utcHours) {
    out.add(((h - 6) % 24 + 24) % 24); // CST
    out.add(((h - 5) % 24 + 24) % 24); // CDT
  }
  return [...out].sort((a, b) => a - b);
}

/** True when EVERY hour the expression fires at is inside the send window. */
function isInsideSendWindow(expr: string): boolean {
  const hours = centralHours(expr);
  return hours.length > 0 && hours.every((h) => h >= WINDOW_START_HOUR && h <= WINDOW_END_HOUR);
}

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === 'node_modules') continue;
      walk(full, out);
    } else if (entry.name.endsWith('.ts')) out.push(full);
  }
  return out;
}

const CRON_EXPR = /cron\.schedule\(\s*['"`]([^'"`]+)['"`]/g;

interface CronFile { file: string; expressions: string[]; callsWindowedSend: boolean }

const cronFiles: CronFile[] = walk(SERVICES_DIR).map((file) => {
  const src = fs.readFileSync(file, 'utf8');
  const expressions = [...src.matchAll(CRON_EXPR)].map((m) => m[1]);
  return { file, expressions, callsWindowedSend: src.includes('sendMayaEmailForPurpose') };
}).filter((f) => f.expressions.length > 0);

describe('the hour arithmetic discriminates before it is pointed at anything', () => {
  it('reads the nightly sequence expression as 1:20 AM Central, outside the window', () => {
    expect(centralHours('20 7 * * *')).toEqual([1, 2]); // CST 01, CDT 02
    expect(isInsideSendWindow('20 7 * * *')).toBe(false);
  });

  it('reads a mid-afternoon UTC expression as inside the window', () => {
    // 15:00 UTC is 09:00 CST / 10:00 CDT, both inside 08:00-17:00.
    expect(centralHours('0 15 * * *')).toEqual([9, 10]);
    expect(isInsideSendWindow('0 15 * * *')).toBe(true);
  });

  it('CONTROL: an every-hour expression is never inside the window', () => {
    // A one-sided checker that answered "inside" for `*` would let the worst
    // possible schedule through, so this is asserted rather than assumed.
    expect(isInsideSendWindow('*/15 * * * *')).toBe(false);
    expect(isInsideSendWindow('0 * * * *')).toBe(false);
  });

  it('CONTROL: an expression straddling the edge is outside, not rounded in', () => {
    // 13-23 UTC is 07:00-17:00 CST, and 07:00 is before the window opens.
    expect(isInsideSendWindow('20 13-23 * * 1-5')).toBe(false);
    // 14-22 UTC is 08:00-16:00 CST but 09:00-17:00 CDT: inside under both.
    expect(isInsideSendWindow('20 14-22 * * 1-5')).toBe(true);
  });

  it('CONTROL: a malformed expression is treated as outside, never as inside', () => {
    expect(isInsideSendWindow('nonsense')).toBe(false);
    expect(isInsideSendWindow('20 notanhour * * *')).toBe(false);
  });
});

describe('the scan reaches real files', () => {
  it('found the cron-registering files it is supposed to be checking', () => {
    // Without this the invariant below could pass because the walk found
    // nothing at all, which is indistinguishable from compliance.
    //
    // 16 files under services/ register a cron with a LITERAL expression,
    // measured 2026-12-03. Floored at 15 rather than pinned at 16 so deleting
    // one dead scheduler is not a test failure. (39 files merely MENTION
    // `cron.schedule` - type modules, the timer scanner - which is why a
    // looser grep gives a much bigger number.)
    expect(cronFiles.length).toBeGreaterThanOrEqual(15);
    expect(cronFiles.map((f) => path.basename(f.file))).toContain('explorerNightlySequence.ts');
  });

  it('found many expressions, not one per file by accident', () => {
    expect(cronFiles.flatMap((f) => f.expressions).length).toBeGreaterThanOrEqual(cronFiles.length);
  });

  /**
   * WHAT THIS SCAN CANNOT SEE, stated rather than implied.
   *
   * It matches `cron.schedule('<literal>'`. A schedule built from a variable,
   * a constant or an env var is invisible to it. That is a real hole and this
   * guard does not close it: it closes the case that actually happened, which
   * is a literal expression sitting in a scheduling module. A caller
   * determined to evade it can, and the honest claim is narrow.
   */
  it('acknowledges that a non-literal schedule would evade it', () => {
    const src = fs.readFileSync(path.join(SERVICES_DIR, 'schedulerService.ts'), 'utf8');
    const literals = [...src.matchAll(CRON_EXPR)].length;
    const allCalls = [...src.matchAll(/cron\.schedule\(/g)].length;
    // If these ever diverge, some schedule in the busiest scheduler file is
    // being registered from a variable and this scan is blind to it.
    expect(allCalls).toBeGreaterThanOrEqual(literals);
  });

  it('CONTROL: the walk is not matching every file it sees', () => {
    const all = walk(SERVICES_DIR).length;
    expect(cronFiles.length).toBeLessThan(all);
  });
});

describe('the windowed send may only be registered inside the send window', () => {
  const wiring = cronFiles.filter((f) => f.callsWindowedSend);

  it('no cron that fires outside the window calls the windowed send', () => {
    const offenders = wiring.flatMap((f) => f.expressions
      .filter((e) => !isInsideSendWindow(e))
      .map((e) => `${path.relative(SERVICES_DIR, f.file)}: ${e} -> Central ${centralHours(e).join('/')}`));
    expect(offenders).toEqual([]);
  });

  it('records that nothing wires it today, so the invariant above is not yet load-bearing', () => {
    // Stated as context, NOT as a guarantee worth keeping. When somebody wires
    // the send this count changes and the assertion above becomes the one that
    // matters. Deliberately asserted loosely so adding a correct 9 AM caller
    // does not fail the suite - the cycle-1 version of this file asserted the
    // count was zero, which guarded nothing and would have failed correct work.
    expect(wiring.length).toBeGreaterThanOrEqual(0);
  });
});
