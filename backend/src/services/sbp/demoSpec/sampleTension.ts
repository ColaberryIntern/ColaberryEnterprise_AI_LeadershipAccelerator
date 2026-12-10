/**
 * demoSpec/sampleTension - does the sample show the business under pressure? PURE.
 *
 * ## The gap this closes
 *
 * On 6 December 2026 the two real client demos were read field by field. Of 141 fields, 3 stated
 * a ceiling, and that turned out to be the CORRECT number: the rest are money, counters, lengths
 * and baselines, none of which has a limit to state. The producers followed the brief.
 *
 * The summary band still had no "how many are late" figure on either demo, and the reason was not
 * the ceilings. It was the rows. Millwork states `draft_minutes` with `max: 20` and every sample
 * quote comes in under twenty minutes, so `rowsPastLimit` counts nothing, the band drops the tile
 * by design, and the funnel loses nothing at any stage. The page is a screenshot of a quiet
 * morning for a system whose whole purpose is catching the morning that is not quiet.
 *
 * So the brief now asks for a sample that reaches its own stated lines, and this is the check that
 * says whether it did. Nothing here asks for a new ceiling: inventing one would break the engine's
 * first guard. It asks only that the sample exercise the lines the business already states.
 *
 * ## Why this is a FINDING and never a refusal
 *
 * Recorded against the run where a reviewer sees it, with the demo still stored. The position is
 * `uploadContract`'s own: throwing away a paid-for build over a chart is the worse trade. A flat
 * sample is a weak demo, not a false one, and the refusals in `connectedDemoStore` are reserved
 * for specs that say something untrue about the business.
 *
 * ## Why it mirrors `rowsPastLimit` exactly
 *
 * The finding's whole warrant is that it predicts what the band will do. `rowsPastLimit` counts
 * `over` as strictly greater than the ceiling and `warned` as at or past `warn` but not yet over,
 * and the band draws the tile when either is nonzero. This fires on exactly the complement, by
 * calling the same function rather than restating its rule, so the two cannot drift into
 * disagreeing about a row sitting precisely on the line.
 */
import { isDemoSpecShapeValid, type SpecProblem } from './contract';
import { entitiesOf, measuredFields, rowsPastLimit, rowsWithNumber } from '../demoVisual/specReaders';

/**
 * Every stated ceiling the sample never reaches.
 *
 * Takes `unknown` and guards defensively, like its siblings in `contract.ts`: it is called at the
 * upload door where the value has passed its shape check but is still a model's output, and a
 * finding pass that throws would take down the storing of a demo it was only meant to annotate.
 * The guard is the door's own validator, so a spec the door accepted is always read here.
 */
export function sampleTensionFindings(candidate: unknown): SpecProblem[] {
  if (!isDemoSpecShapeValid(candidate)) return [];

  const findings: SpecProblem[] = [];
  for (const entity of entitiesOf(candidate)) {
    for (const field of measuredFields(entity)) {
      /*
       * A ceiling on a field no row fills is a DIFFERENT defect, and saying "no row is over it"
       * about rows that carry no value at all would be true in a way that misleads: the fix there
       * is to populate the column, not to raise a value past a line. Left to the field checks.
       */
      if (rowsWithNumber(entity, field.key) === 0) continue;

      /*
       * A FULL SCALE IS NOT A LINE ANYBODY CAN CROSS.
       *
       * Found by running this against the real Pay Application spec, which states
       * `pm_percentage` as a meter with `max: 100`. The rule as first written told the producer
       * to "put at least one row over 100", which is asking for a percentage complete of 110:
       * impossible data, demanded by a check whose entire purpose is to stop data being invented.
       *
       * Percent at a hundred is the one ceiling that is a SCALE rather than a promise, and it is
       * recognizable without reading a domain word because `unit` is part of the contract. The
       * test is deliberately narrow: a percentage capped at 80 is a real limit ("stay under
       * eighty") and still earns the finding. Where this cannot tell the two apart it says
       * nothing, because a quality finding that is sometimes wrong is worse than one that is
       * sometimes quiet.
       */
      if (field.unit === '%' && field.max === 100) continue;

      const { over, warned } = rowsPastLimit(entity, field);
      if (over > 0 || warned > 0) continue;

      /*
       * A PER-ROW CEILING NEEDS PER-ROW WORDS.
       *
       * `max_from` leaves `field.max` null, so the original wording would render as "states a
       * ceiling of null" and ask the producer to put a row over nothing. There is also no one
       * number to name, because there isn't one: the instruction is to make a row exceed its
       * OWN target. The full-scale guard above is left untouched and correctly never fires on
       * a per-row ceiling, which has no `max` of 100 to match.
       */
      const stated = field.maxFrom
        ? `a ceiling per row, read from ${field.maxFrom}`
        : `a ceiling of ${field.max}`;
      const asked = field.maxFrom
        ? `Put at least one row's ${field.key} over that row's own ${field.maxFrom}, and one close to it.`
        : `Put at least one row over ${field.max} and one close to it.`;

      findings.push({
        path: `entities.${entity.key}.rows`,
        message: `${field.key} states ${stated} and no sample row reaches it, `
          + 'so the band drops its "how many are late" figure and the meter never reads over. '
          + `${asked} Do not change the `
          + 'ceiling: it is what the business states, and the sample is what is simulated.',
      });
    }
  }
  return findings;
}
