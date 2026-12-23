/**
 * WHO MAYA SIGNS AS, RESOLVED FROM THE BRAND RATHER THAN HARDCODED.
 *
 * Ali, 2026-12-05: *"make sure this is in Colaberry training brand and I need to be able to
 * control her role becuase for Colaberry Enterprise, Maya will be a Business Development
 * Manager. In Hire.refactored.ai brand, she will be a recruiter so I need her to be dynamic
 * across all brands."*
 *
 * ─── WHAT WAS ACTUALLY WRONG ────────────────────────────────────────────────
 *
 * The four lines under Maya's name in a live Explorer email came from two hardcoded places
 * with no brand between them:
 *
 *   Maya at Colaberry          `explorerApproval.MAYA_SENDER.name`, a frozen constant
 *   Director of Admissions     `campaignEmailWrapper`, a ternary on the FROM ADDRESS
 *   Colaberry Inc.             a literal in the wrapper
 *   enterprise.colaberry.ai    a literal in the wrapper
 *
 * Explorer's population is Colaberry Training, whose site is `training.colaberry.com`. So every
 * Explorer email signed a Training learner over to the Enterprise site, and gave Maya a title
 * chosen by which mailbox sent it. Neither could be changed without a deploy.
 *
 * ─── IT READS THE ROLE STORE THAT ALREADY EXISTS, AND WAS ALREADY ALI'S ─────
 *
 * `growthJourney/brandRoleService` has stored a per-brand role since 2026-11-22, with a
 * GET/PUT route and the `BrandRolePanel` screen, keyed by journey kind where nobody has set
 * one: `learner` -> Enrollment Specialist, `business` -> Business Development Specialist,
 * `consulting` -> Engagement Specialist. Measured on production 2026-12-05: no brand has ever
 * had one written, so every brand is showing its kind default.
 *
 * So this is not a new control. The control existed and the email ignored it. This connects
 * the two, which means Ali's answer to "Business Development Manager" is editing a field on a
 * page, with no deploy and no code change.
 *
 * ─── THE LINE THIS DELIBERATELY DOES NOT CROSS ──────────────────────────────
 *
 * `brandRoleNoPromptLeak.test.ts` asserts that nothing on the Maya or agent surface, and
 * nothing that builds a prompt, imports `brandRoleService`. Its reason is sound and is not
 * being relaxed: a stored string that reaches a prompt can rewrite an agent's persona, and an
 * operator-typed title must never become an instruction a model follows.
 *
 * A SIGNATURE IS NOT A PROMPT. The persona already tells the model *"Do NOT add a sign-off
 * name or signature: Maya's signature is added automatically"*, so the block this feeds is
 * system-rendered chrome appended after the model is done, not anything Maya says. That is the
 * "display and copy only" the role service was built for.
 *
 * It does widen where an operator-typed string can appear, from an admin table to a real
 * person's inbox, so it is guarded at both ends rather than trusted:
 *
 *   - `brandRoleBodySchema.stripRoleText` already removes tags, stray angle brackets, control
 *     characters and newlines before a title can be stored, and bounds it to 80 characters.
 *   - `campaignEmailWrapper` HTML-escapes the title it prints, because the stored value is
 *     configuration and the wrapper is the consumer that must not assume it is clean.
 *
 * Both guards are asserted by test, and the no-prompt-leak test stays green and unedited.
 *
 * ─── A SHORT TTL, NOT THE PERMANENT CACHE THE BRAND ID GETS ─────────────────
 *
 * `resolveExplorerBrandContext` caches forever, correctly: a brand id for a slug does not
 * change. A role does, the moment Ali edits it, so caching it forever would mean his change
 * never appears until the container restarts and he would reasonably conclude the field does
 * nothing.
 *
 * The resolution costs two queries, and drafting renders roughly a thousand drafts a day in
 * one batch, so resolving per draft is two thousand queries to answer a question whose answer
 * is the same all day. A short TTL takes both: the batch pays twice, and an edit shows up
 * within a minute.
 */
import { resolveExplorerBrandContext } from '../../explorerIdentity';

/** What the signature block needs, and nothing else. */
export interface ExplorerSenderIdentity {
  /** The brand's role title for Maya, or null to leave the wrapper's existing behaviour alone. */
  title: string | null;
  /** The brand's own site, or null to leave the wrapper's existing link alone. */
  siteUrl: string | null;
}

/** Null on both fields: the honest "could not resolve", and byte-identical to the old behaviour. */
const UNRESOLVED: ExplorerSenderIdentity = Object.freeze({ title: null, siteUrl: null });

export const IDENTITY_TTL_MS = 60_000;

let cached: { at: number; value: ExplorerSenderIdentity } | null = null;

/** Visible for tests, so one case cannot leak its stub into the next. */
export function resetExplorerSenderIdentityCache(): void {
  cached = null;
}

/**
 * Maya's title and site for the brand Explorer Growth serves.
 *
 * NEVER THROWS, and never returns a guess. Every failure path returns `UNRESOLVED`, which the
 * wrapper reads as "keep doing what you did before", so a database blip degrades the signature
 * to the one that shipped for months rather than taking the drafting run down or printing a
 * blank title.
 *
 * `no_programme` is one of those paths and is not hypothetical: measured on production
 * 2026-12-05, Refactored.ai, AI Workforce Designer, Trust Before Intelligence and World of
 * Taxonomy have no journey programme, so there is nowhere to store a role for them. They
 * resolve to no title rather than to another brand's.
 */
export async function resolveExplorerSenderIdentity(now = Date.now()): Promise<ExplorerSenderIdentity> {
  if (cached && now - cached.at < IDENTITY_TTL_MS) return cached.value;
  try {
    const context = await resolveExplorerBrandContext();
    if (!context) return UNRESOLVED;

    // Lazy, in a function, for the reason `explorerApproval` imports this way: this module sits
    // on the drafting path, and `brandRoleService` reaches the model layer and a live connection.
    const { getBrandRole } = await import('../../growthJourney/brandRoleService');
    const resolved = await getBrandRole(context.brandId);

    // `set` is Ali's own value, `default` is the kind default. Both are legitimate answers and
    // the signature treats them the same: the two no-role outcomes are the ones that must not
    // print a title.
    const title =
      resolved.status === 'set' || resolved.status === 'default'
        ? String(resolved.role?.title ?? '').trim() || null
        : null;

    const value: ExplorerSenderIdentity = { title, siteUrl: context.publicUrl };
    cached = { at: now, value };
    return value;
  } catch {
    // Not logged, matching `explorerIdentity`: this runs per drafting batch and a database
    // outage would turn one fault into a wall of identical lines.
    return UNRESOLVED;
  }
}

/**
 * The display name an Explorer email is FROM, for the brand it belongs to.
 *
 * Ali, 2026-12-23 (option A): the signature already read Colaberry Training, but the inbox line
 * still read "Maya - Colaberry Admissions", a name hardcoded for all of Maya's mail. This is the
 * brand's own name in the form the signature already uses ("Maya at Colaberry Training"). The
 * address does not change; only the name a person sees in their inbox does.
 *
 * Quotes, angle brackets and line breaks are removed because the value is placed inside a From
 * header. Null (keep the old name) when the brand cannot be read; never throws.
 */
export function fromNameFor(brandName: string | null | undefined): string | null {
  const name = String(brandName ?? '').replace(/["<>\r\n\\]/g, '').replace(/\s+/g, ' ').trim();
  return name ? `Maya at ${name}`.slice(0, 80) : null;
}

export async function resolveExplorerFromName(): Promise<string | null> {
  try {
    const context = await resolveExplorerBrandContext();
    return fromNameFor(context?.brandName);
  } catch {
    return null;
  }
}
