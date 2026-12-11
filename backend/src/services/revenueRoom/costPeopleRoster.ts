import fs from 'fs';
import path from 'path';
import type { Confidence, PayUnit, PersonCost, Region } from './costModel';

/**
 * The cost panel's person roster, loaded from outside the repository.
 *
 * ── WHY THIS FILE EXISTS ─────────────────────────────────────────────────────────────────
 *
 * The roster used to be a literal array in `costInputsSeed.ts`: twenty-three real people by
 * full name, each next to a monthly pay figure, two of them annotated with the date they were
 * laid off. This repository is public. That array was readable by anyone for the ten days
 * between 2026-11-29 and 2026-12-09, and no access check in the product made any difference,
 * because nobody had to touch the product to read it.
 *
 * The lesson is not "add a gate". The cost panel already had a gate, narrower than admin, and
 * it was working correctly the whole time. The lesson is that an access check protects an
 * endpoint, and a public repository has no endpoint: source is the surface. Person-level pay
 * cannot live in source here no matter how well the endpoint is guarded.
 *
 * So the roster is supplied at runtime and never committed. A checkout that has not been
 * given one has no roster at all, which is the honest state rather than a misleading zero:
 * `PEOPLE_ROSTER_SOURCE` says which it is, so a reader of the panel can tell "nobody costs
 * anything" apart from "this deployment was never told who works here".
 *
 * ── WHERE IT COMES FROM, IN ORDER ────────────────────────────────────────────────────────
 *
 *   1. `COST_PANEL_PEOPLE`      — the roster as inline JSON. Use this in a container, where
 *                                 there is no writable path outside the image.
 *   2. `COST_PANEL_PEOPLE_FILE` — an absolute path to the roster JSON.
 *   3. `backend/cost-panel-people.json` — the local-development default, gitignored.
 *
 * The JSON is an array of `PersonCost`. Anything that does not match that shape is dropped
 * with a logged reason rather than silently coerced, because a half-parsed roster would show
 * up as a quietly wrong total and those are the expensive kind.
 */

const VALID_UNITS: readonly PayUnit[] = ['yr', 'mo', 'hr'];
const VALID_REGIONS: readonly Region[] = ['US', 'India', 'Other'];
const VALID_CONFIDENCE: readonly Confidence[] = ['measured', 'estimate', 'unknown'];

/** Where the roster in memory came from. Surfaced so the panel can say so out loud. */
export type RosterSource = 'env-inline' | 'env-file' | 'local-file' | 'not-configured';

export interface RosterLoad {
  people: PersonCost[];
  source: RosterSource;
  /** Entries present in the input but refused, with the reason. Empty on a clean load. */
  rejected: string[];
}

const DEFAULT_LOCAL_PATH = path.resolve(__dirname, '../../../cost-panel-people.json');

function warn(event: string, context: Record<string, unknown>): void {
  // Matches the observability contract in CLAUDE.md: JSON to stdout, a stable error_class,
  // and never the roster contents, which are the thing we are trying not to spill.
  console.warn(
    JSON.stringify({
      timestamp: new Date().toISOString(),
      level: 'warn',
      service: 'cost-panel',
      event,
      outcome: 'partial',
      ...context,
    }),
  );
}

/**
 * Validate one entry.
 *
 * Returns the person, or a string explaining the refusal. The id is safe to name in a
 * rejection message; no other field is, so no other field is quoted.
 */
function readPerson(raw: unknown, index: number): PersonCost | string {
  if (typeof raw !== 'object' || raw === null) return `entry ${index}: not an object`;
  const r = raw as Record<string, unknown>;

  const id = typeof r.id === 'string' ? r.id.trim() : '';
  if (!id) return `entry ${index}: missing id`;
  if (typeof r.name !== 'string' || !r.name.trim()) return `${id}: missing name`;
  if (typeof r.role !== 'string' || !r.role.trim()) return `${id}: missing role`;
  if (!VALID_REGIONS.includes(r.region as Region)) return `${id}: region not one of US/India/Other`;
  if (!VALID_UNITS.includes(r.unit as PayUnit)) return `${id}: unit not one of yr/mo/hr`;
  if (!VALID_CONFIDENCE.includes(r.confidence as Confidence)) {
    return `${id}: confidence not one of measured/estimate/unknown`;
  }

  const amount = Number(r.amount);
  if (!Number.isFinite(amount) || amount < 0) return `${id}: amount is not a number at or above zero`;
  if (typeof r.fullTime !== 'boolean') return `${id}: fullTime is not a boolean`;
  if (typeof r.active !== 'boolean') return `${id}: active is not a boolean`;
  if (r.note !== undefined && typeof r.note !== 'string') return `${id}: note is not a string`;

  const person: PersonCost = {
    id,
    name: r.name.trim(),
    role: r.role.trim(),
    region: r.region as Region,
    amount,
    unit: r.unit as PayUnit,
    fullTime: r.fullTime,
    active: r.active,
    confidence: r.confidence as Confidence,
  };
  if (typeof r.note === 'string' && r.note.trim()) person.note = r.note.trim();
  return person;
}

/** Parse a roster document. Never throws: a bad document is an empty roster plus a reason. */
export function parseRoster(text: string, source: RosterSource): RosterLoad {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch (err) {
    warn('cost_roster_unparseable', {
      error_class: 'ValidationError',
      source,
      reason: err instanceof Error ? err.message : 'unknown',
    });
    return { people: [], source: 'not-configured', rejected: ['document is not valid JSON'] };
  }

  if (!Array.isArray(doc)) {
    warn('cost_roster_not_an_array', { error_class: 'ContractViolation', source });
    return { people: [], source: 'not-configured', rejected: ['document is not an array'] };
  }

  const people: PersonCost[] = [];
  const rejected: string[] = [];
  const seen = new Set<string>();
  doc.forEach((raw, i) => {
    const result = readPerson(raw, i);
    if (typeof result === 'string') {
      rejected.push(result);
      return;
    }
    if (seen.has(result.id)) {
      rejected.push(`${result.id}: duplicate id`);
      return;
    }
    seen.add(result.id);
    people.push(result);
  });

  if (rejected.length) {
    warn('cost_roster_entries_refused', {
      error_class: 'ContractViolation',
      source,
      refused: rejected.length,
      accepted: people.length,
      reasons: rejected,
    });
  }

  // An array that parsed but yielded nobody is not a configured roster.
  if (!people.length) return { people, source: 'not-configured', rejected };
  return { people, source, rejected };
}

/**
 * Read the roster from the first source that supplies one.
 *
 * Deliberately synchronous: this runs once at module load, the inputs are a short env var or a
 * small local file, and making it async would push an await into every consumer of the seed
 * for no benefit. A read that fails is logged and treated as "no roster", never as a throw
 * that would take the whole backend down over a cost panel.
 */
export function loadPeopleRoster(
  env: NodeJS.ProcessEnv = process.env,
  localPath: string = DEFAULT_LOCAL_PATH,
): RosterLoad {
  const inline = env.COST_PANEL_PEOPLE;
  if (inline && inline.trim()) return parseRoster(inline, 'env-inline');

  const named = env.COST_PANEL_PEOPLE_FILE;
  const candidates: Array<{ file: string; source: RosterSource }> = [];
  if (named && named.trim()) candidates.push({ file: named.trim(), source: 'env-file' });
  if (localPath) candidates.push({ file: localPath, source: 'local-file' });

  for (const { file, source } of candidates) {
    try {
      if (!fs.existsSync(file)) continue;
      return parseRoster(fs.readFileSync(file, 'utf8'), source);
    } catch (err) {
      warn('cost_roster_unreadable', {
        error_class: 'UpstreamUnavailable',
        source,
        reason: err instanceof Error ? err.message : 'unknown',
      });
    }
  }

  return { people: [], source: 'not-configured', rejected: [] };
}
