/**
 * demoSpec/strippedKeys - the defect class where a producer writes a field and the contract eats
 * it without a word. PURE.
 *
 * ## The class, and why it keeps happening
 *
 * Every object in `DemoSpecSchema` is a closed Zod object, and a closed Zod object STRIPS what it
 * does not declare rather than complaining about it. `persistConnectedDemoSpec` then stores the
 * PARSED value. So a producer that writes a field the contract has not been told about does not
 * get an error, does not get a warning, and does not get the field. It gets a smaller spec, and
 * everything downstream behaves as though the field had never been written.
 *
 * This is not a hypothetical. It has happened FOUR times in this subsystem, each time with the
 * same shape and each time found weeks later by somebody noticing a page looked wrong:
 *
 *   1. `app.accent` - the scaffold wrote one, `prompts.ts` instructed the agent to set one, and
 *      the engine read `SPEC.app.accent`. Three producers, one consumer, and the contract in
 *      between had never been told the field existed. The color was right in the student's folder
 *      and on `standalone.html`, which read the spec off disk and never met this schema, and it
 *      was the engine default on every link anybody shared. The measured claim "28 tokens,
 *      exactly one of which varies per business" was therefore generous: on a published demo,
 *      ZERO varied.
 *   2. `source` - the strip rendered "plan v undefined" because `source.plan_version` was dropped
 *      at parse time.
 *   3. `kit_version` - the same, for the version the engine stamps on itself.
 *   4. The agent roster - a draft passed `parsed.agents` and there was no such thing, because the
 *      key never survived.
 *
 * Four instances of one mechanism is not bad luck. It is a missing check.
 *
 * ## What this module does instead
 *
 * It compares the producer's RAW value against the PARSED value and reports every key the parse
 * removed. Added keys are ignored on purpose: Zod's `.default()` legitimately adds, and a check
 * that complained about defaults would be turned off within a week. Changed values are ignored
 * too, because a transform is a declared intention and a strip is an accident.
 *
 * ## Why a refusal rather than a log line
 *
 * Because all four instances above were already observable. The field was missing from the stored
 * JSON the whole time, in plain sight, and nobody was looking at the stored JSON. A warning goes
 * to the same place nobody was looking. A refusal goes to the person running the build, while
 * they are running it, which is the only moment the fix is cheap.
 */

/** A key the producer wrote and the parse removed, as a dotted path a reader can follow. */
export interface StrippedKey {
  path: string;
  /** What kind of value was lost, so a reader can tell a dropped flag from a dropped object. */
  kind: string;
}

/**
 * THE KILL SWITCH, and what flipping it costs.
 *
 * `false` turns the refusal off while leaving the detection in place, so a caller can still log
 * what was stripped. It exists for the same reason `RATIONALE_ENFORCED` does: this runs on a write
 * path, and a gate on a write path that needs a deploy to disable is a gate that will one day be
 * the reason nobody can ship.
 *
 * What it costs is the whole defect class coming back. A producer that gains a field the contract
 * has not been told about goes back to losing it silently, which is how the four cases above each
 * took weeks to find. Flip it in a commit that says why and when it goes back.
 */
export const STRIPPING_REFUSED = true;

/** How deep to walk. Deeper than any legal spec, shallow enough that a cycle cannot hang a build. */
export const MAX_DEPTH = 12;

const isPlainObject = (v: unknown): v is Record<string, unknown> => (
  typeof v === 'object' && v !== null && !Array.isArray(v)
);

function kindOf(v: unknown): string {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  return typeof v;
}

/**
 * Keys present in `raw` and absent from `parsed`, as dotted paths.
 *
 * Walks objects by key and arrays by index, stopping at `MAX_DEPTH`. A key whose raw value is
 * `undefined` is not a loss: `JSON.parse` never produces one, and an in-memory producer that sets
 * a field to `undefined` has not written anything a reader could have seen.
 *
 * `rows` is the one place a spec legitimately carries keys the contract does not name, and it
 * needs no exception here: the schema passes row objects through, so nothing in them is stripped
 * and nothing in them is reported. That is worth stating because the obvious first draft of this
 * module had an allow-list for `rows`, which would have hidden a real strip the day the schema
 * closed that object.
 */
export function strippedKeys(raw: unknown, parsed: unknown, depth = 0): StrippedKey[] {
  if (depth >= MAX_DEPTH) return [];

  if (Array.isArray(raw)) {
    if (!Array.isArray(parsed)) return [];
    const out: StrippedKey[] = [];
    const n = Math.min(raw.length, parsed.length);
    for (let i = 0; i < n; i += 1) {
      for (const k of strippedKeys(raw[i], parsed[i], depth + 1)) {
        out.push({ path: `[${i}]${k.path.startsWith('[') ? '' : '.'}${k.path}`, kind: k.kind });
      }
    }
    return out;
  }

  if (!isPlainObject(raw)) return [];
  if (!isPlainObject(parsed)) return [];

  const out: StrippedKey[] = [];
  for (const key of Object.keys(raw)) {
    const before = raw[key];
    if (before === undefined) continue;
    if (!(key in parsed)) {
      out.push({ path: key, kind: kindOf(before) });
      continue;
    }
    for (const k of strippedKeys(before, parsed[key], depth + 1)) {
      out.push({ path: `${key}${k.path.startsWith('[') ? '' : '.'}${k.path}`, kind: k.kind });
    }
  }
  return out;
}

/**
 * The one entry point a caller should use: the keys this parse lost, or nothing when the switch
 * is off.
 *
 * Shaped this way so the call site has no opinion about whether the gate is on, which is the same
 * choice `designRationale` and `designDistinctness` make. A caller that re-implements the policy
 * drifts from it in the direction that hides the bug, because whoever edits the policy is not
 * whoever maintains the caller.
 */
export function strippingProblems(raw: unknown, parsed: unknown): StrippedKey[] {
  if (!STRIPPING_REFUSED) return [];
  return strippedKeys(raw, parsed);
}
