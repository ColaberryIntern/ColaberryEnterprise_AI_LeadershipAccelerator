import { resolveExplorerBrandContext } from '../../explorerIdentity';

/*
 * Its own module, NOT in explorerSenderIdentity.ts: that module reads the brand ROLE, and
 * `brandRoleNoPromptLeak.test.ts` allows exactly one importer of it. The delivery path needs only
 * the brand NAME, which this reads from the same brand context and nothing else.
 */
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
