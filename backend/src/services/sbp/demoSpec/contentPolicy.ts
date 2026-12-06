/**
 * contentPolicy - what a demo spec is allowed to CONTAIN, enforced where it is WRITTEN.
 *
 * ## Why this exists at the write boundary and not only at the response
 *
 * The public demo route (`demoRoutes.ts`) builds its response from a named-field allow-list, and
 * a sentinel test proves no non-allowlisted `projects` column reaches the served bytes. But
 * `demo_spec` must itself be ON that allow-list for the feature to work at all: it is the thing
 * being rendered. So `demo_spec` is precisely the one field a response-side sentinel is blind to,
 * and a response-side control cannot be the only control.
 *
 * This is the repo's own rule, not a new one. `careerPortfolioPublicProjection` /
 * `caseStudyProjectSource.ts:29-31`:
 *
 *   "DATA_SOURCE_MAP section 4 names raw untyped JSONB blobs as the exact exposure the existing
 *    public portfolio route already has and this feature must not repeat; a column never loaded
 *    cannot leak."
 *
 * and on one specific column (:35-38):
 *
 *   "`organization_name` ... free text a student typed at intake, carrying no consent and no
 *    provenance - a candidate for review, never a publishable value."
 *
 * ## What this can and cannot do
 *
 * It catches a restricted value COPIED into a spec, at any depth, and it catches a field name
 * that is not on the allow-list. It CANNOT catch prose derived from a restricted value: a
 * narrative field that paraphrases the client's business problem passes both checks. That
 * residual is why publication is a deliberate human act behind an authenticated control rather
 * than an automatic consequence of generation. Stated here so nobody reads this module as a
 * guarantee it does not provide.
 */

/**
 * Columns on `projects` whose contents must never be copied into a demo spec.
 *
 * Free text typed by a student or a client, or machine state that describes the real engagement
 * rather than the fictional scenario. The demo is meant to be a plausible illustration, not a
 * republication of the brief.
 */
export const RESTRICTED_PROJECT_FIELDS = [
  'organization_name',
  'primary_business_problem',
  'requirements_document',
  'claude_md_content',
  'project_variables',
  'data_sources',
  'executive_summary',
  'automation_goal',
  'portfolio_cache',
  'readiness_score_breakdown',
  'share_token',
  'demo_share_token',
  'external_owner',
  'approval_notes',
] as const;

/**
 * Top-level keys a spec may carry. Anything else is refused, so the policy FAILS CLOSED as the
 * spec format grows: a new key has to be added here deliberately rather than inherited silently.
 */
export const ALLOWED_SPEC_KEYS = [
  'schema_version',
  'environment',
  'app',
  'events',
  'screens',
  'entities',
  'nav',
  'agents',
  'people',
  'guardrails',
  'systems',
  'coverage',
  'source',
] as const;

/**
 * A project's restricted values, by column name.
 *
 * A column may carry several values. The JSONB columns (`data_sources`, `project_variables`,
 * `portfolio_cache`) hold structured data, and what must not leak is each string INSIDE them,
 * not the blob as a whole: a blob is never a substring of a spec value, so passing one as a
 * single needle is a check that cannot fire.
 */
export type RestrictedValues = Partial<Record<string, string | string[] | null | undefined>>;

export interface ContentProblem {
  path: string;
  message: string;
}

/**
 * The ONE path the restricted-value scan does not read, and why it is exempt.
 *
 * `source.inputs` is the list of repository-relative files a build read. It is written by the
 * platform, not by a person, and the engine never displays it (`demoKitAssets/index.html` reads
 * only `source.project`, `plan_version`, `plan_sha256`, `seed` and `generated_at`). Every entry
 * begins with `.colaberry/`, because that is the name of this platform's own tooling directory,
 * and the platform's own `projects.organization_name` is "Colaberry". So on every demo the
 * platform builds for ITSELF the needle is guaranteed to appear in that one field, and
 * publishing was therefore impossible rather than merely awkward.
 *
 * Measured, not supposed: on 2026-12-06 `Millwork Quoting Automation` was refused at
 * `source.inputs[0]` and `source.inputs[1]`, which held `.colaberry/plan.json` and
 * `.colaberry/manifest.json`. Nothing confidential was in either. `Pay Application Automation`
 * published the same day only because its spec happens to carry no `inputs` at all.
 *
 * Note which way the collision runs, because the first version of this comment had it BACKWARDS.
 * It claimed a client's demo does not trip this and only our own self-builds do. The opposite is
 * true: every platform-built CLIENT demo trips it, for the same reason. `buildProjectRow`
 * (`projectService.ts`) sets `organization_name` from the HOLDING enrollment's company, and an
 * enterprise client's demo project is deliberately owned by `env.platformBuildClientEnrollment`
 * rather than by the client. So the needle on a client's demo row is OUR name, not theirs.
 *
 * Measured on 2026-12-06, which is how the error was caught: both client demo projects carry
 * `organization_name = "Colaberry"`, and every other restricted column on those two rows is EMPTY.
 * That is exactly why `Millwork Quoting Automation`, a client demo, was refused at `source.inputs`.
 *
 * The same measurement says something sharper, and it belongs next to the control rather than in a
 * session log: on the platform-build path this policy currently has exactly ONE live needle, our
 * own name. The client's brief lives in `enterprise_intakes` and in the understanding record, not
 * on the `projects` row this policy reads, so on that path the policy is not protecting the
 * client's confidential material at all. That is a concrete instance of the limit already stated
 * under "What this can and cannot do" above, and it is the reason publication stays a deliberate
 * human act rather than an automatic consequence of a green check here.
 *
 * WHAT THIS DOES NOT EXEMPT, deliberately:
 *   - every other field of `source`, `source.project` included, which is prose a person wrote;
 *   - a nested value underneath `inputs`. The pattern is anchored to a string ELEMENT, so
 *     `source.inputs[0]` is exempt and `source.inputs[0].label` is not: a producer that starts
 *     writing objects there gets scanned again rather than silently inheriting this trust;
 *   - the shape itself, which `demoSpec/contract.ts` still holds to an array of strings.
 *
 * This NARROWS a compliance control, which CLAUDE.md's Autonomy Model places outside
 * implementation autonomy. Ali decided it on 2026-12-06, presented against three alternatives.
 */
export const SCAN_EXEMPT_PATH = /^source\.inputs\[\d+\]$/;

/** Walk every string in a nested structure, reporting its JSON path. */
function walkStrings(
  node: unknown,
  path: string,
  visit: (value: string, at: string) => void,
): void {
  if (typeof node === 'string') {
    visit(node, path);
    return;
  }
  if (Array.isArray(node)) {
    node.forEach((child, i) => walkStrings(child, `${path}[${i}]`, visit));
    return;
  }
  if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      walkStrings(v, path ? `${path}.${k}` : k, visit);
    }
  }
}

/**
 * Check a candidate spec's CONTENT against the policy.
 *
 * `restrictedValues` is the map of restricted column name -> that project's actual value, so the
 * check is against what THIS project would leak rather than against a generic pattern. A value
 * shorter than 4 characters is skipped: matching on "AI" or "ops" would refuse every legitimate
 * spec and teach people to bypass the policy, which is worse than the leak it prevents.
 */
export function checkDemoSpecContent(
  candidate: unknown,
  restrictedValues: RestrictedValues = {},
): ContentProblem[] {
  const problems: ContentProblem[] = [];

  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
    return [{ path: '(root)', message: 'spec must be an object' }];
  }

  // 1. Fail closed on unknown top-level keys.
  for (const key of Object.keys(candidate as Record<string, unknown>)) {
    if (!(ALLOWED_SPEC_KEYS as readonly string[]).includes(key)) {
      problems.push({
        path: key,
        message: `key "${key}" is not on ALLOWED_SPEC_KEYS; add it deliberately or remove it`,
      });
    }
  }

  // 2. No restricted project value may appear anywhere, at any depth.
  /*
   * A column may contribute SEVERAL needles, and the JSONB columns are why.
   *
   * `data_sources`, `project_variables` and `portfolio_cache` are JSONB. Passing one of them as a
   * single stringified blob produced a needle like `{"vendor":"Acme Health"}`, which is longer
   * than any value a spec would hold, so `includes` could never match it: the check looked
   * thorough and caught nothing. The caller now passes the individual strings found inside such a
   * column, and each becomes its own needle.
   */
  const needles = Object.entries(restrictedValues)
    .filter(([name]) => (RESTRICTED_PROJECT_FIELDS as readonly string[]).includes(name))
    .flatMap(([name, value]) =>
      (Array.isArray(value) ? value : [value]).map((v) => ({ name, value: String(v ?? '').trim() })),
    )
    .filter((n) => n.value.length >= 4);

  if (needles.length) {
    walkStrings(candidate, '', (value, at) => {
      // See SCAN_EXEMPT_PATH. One field, anchored, and nothing a person wrote.
      if (SCAN_EXEMPT_PATH.test(at)) return;
      const hay = value.toLowerCase();
      for (const n of needles) {
        if (hay.includes(n.value.toLowerCase())) {
          problems.push({
            path: at || '(root)',
            message: `contains the project's ${n.name}, which is not publishable`,
          });
        }
      }
    });
  }

  return problems;
}

/** True only when the spec's content is publishable under this policy. */
export function isDemoSpecContentClean(
  candidate: unknown,
  restrictedValues: RestrictedValues = {},
): boolean {
  return checkDemoSpecContent(candidate, restrictedValues).length === 0;
}
