/**
 * The one tag that marks a GoHighLevel contact as one of our Explorer sign-ups.
 *
 * ─── WHY THIS EXISTS, AND WHY IT GOES ON THE CREATE CALL ────────────────────
 *
 * GHL's "Contact Created" workflow routes every new contact carrying a phone
 * number into Cora's outbound AI calling. Measured by Kes Delele on 2026-11-21
 * against 100 Explorer sign-ups that had a phone number: Cora had called all of
 * them, and for the 87 with an account date the first call landed within 11
 * hours of the account being created. Three were ever reached.
 *
 * Cora now refuses to call any contact carrying this tag, checked both when a
 * campaign starts and again immediately before each dial. For that to work from
 * the first instant, the tag has to be present the moment the contact exists.
 *
 * ─── THE RACE THIS CLOSES ───────────────────────────────────────────────────
 *
 * `createContact` previously sent a contact with NO `tags` key at all on an
 * Explorer sign-up, because it only sets tags when an interest group is supplied
 * and the Explorer path supplies none. Our provenance tags then arrived as
 * separate follow-up requests, one per tag, because GHL v1 has no bulk tag
 * endpoint. So at the instant "Contact Created" fired, the contact was bare, and
 * any workflow reading tags at trigger time saw nothing.
 *
 * Passing this on the CREATE payload removes the gap entirely for a new contact.
 * There is no later request to lose, retry or reorder.
 *
 * ─── WHY A HYPHEN ───────────────────────────────────────────────────────────
 *
 * Kes chose the hyphenated spelling, and Cora refuses on both spellings.
 *
 * THIS BLOCK USED TO CLAIM that `ghlProvenanceTags.clean()` maps every character
 * outside [a-z0-9._-] to a hyphen, "so a two-word tag with a space is not
 * constructible by this codebase". That was false, and it was repeated to Kes on
 * 2026-11-24 as the reason she could trust the hyphen. `clean()` is private to
 * `ghlProvenanceTags` and runs ONLY on provenance tags, at
 * `provenanceTagsFor`. It never touches this constant, the `createTags` argument,
 * the create payload, or `addContactTag`, all of which transmit whatever they are
 * handed — `unsubscribeEnforcementService` relies on exactly that to send an
 * uppercase `'DND'`.
 *
 * So the hyphen held because the literal below has no space in it, which is a
 * property of one value rather than an invariant anything enforced. It is now
 * enforced: the literal goes through `sanitizeTag` at definition, and a test
 * pins the result. That makes the guarantee true for the tag this module owns,
 * and it is deliberately not a claim about every string any caller might pass.
 *
 * The separate, space-separated tag seen on some older contacts is applied
 * inside GHL by something neither system owns; this one is ours and is written
 * deliberately.
 *
 * ─── WHY IT CARRIES NO PREFIX ───────────────────────────────────────────────
 *
 * The provenance tags are all prefixed (`brand-`, `src-`, `utm-`, `camp-`)
 * because they answer "where did this person come from". This one answers a
 * different question, "is this person one of ours to leave alone", and it is
 * consumed by a system outside this codebase that asked for this exact string.
 * A prefix here would be our taxonomy leaking into their contract.
 */
/**
 * The same normalisation `ghlProvenanceTags.clean()` applies, duplicated here on
 * purpose rather than exported from there.
 *
 * Exporting `clean()` would invite callers to treat provenance normalisation and
 * classification normalisation as one rule, and they are not: provenance tags are
 * derived from arbitrary lead data and may legitimately be dropped to null, while
 * a classification tag is a fixed string this module owns and must never silently
 * become nothing. So this one THROWS instead of returning null. A tag that cannot
 * survive normalisation is a mistake in the literal, caught at module load, not a
 * value to quietly discard at runtime.
 */
export function sanitizeTag(value: string): string {
  const safe = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  if (safe === '') {
    throw new Error('explorerSignupTag: a classification tag normalised to nothing');
  }
  return safe;
}

/**
 * Normalised at definition, so the "no space is constructible" guarantee above is
 * enforced by code rather than by the literal happening to be well formed.
 */
export const AI_EXPLORER_TAG = sanitizeTag('ai-explorer');

/**
 * The tag list an Explorer sign-up door passes to the GHL sync.
 *
 * A list rather than the bare string so a second classification tag can be added
 * later without touching four call sites and their signatures.
 */
export const EXPLORER_SIGNUP_TAGS: readonly string[] = [AI_EXPLORER_TAG];

/**
 * Which tags still need a request of their own after a contact has been synced.
 *
 * ─── WHY THIS IS A FUNCTION RATHER THAN TWO LINES INSIDE THE SYNC ───────────
 *
 * It encodes the one rule that is easy to get wrong and impossible to see from
 * the outside: a contact we CREATED already carries its classification tags on
 * the create payload, and a contact we MATCHED never saw that payload.
 *
 * The matched case is the one that matters. A returning person signing up for
 * the free class already has a GoHighLevel contact, so the create branch never
 * runs for them — and they are exactly who an outbound dialer is most likely to
 * call again, because they have been in the system longest. A version of this
 * that only tagged new contacts would look correct in every test written about
 * sign-ups and would quietly miss the highest-risk group.
 *
 * Extracted so that rule can be tested directly. Reaching it through
 * `syncLeadToGhl` means standing up account routing, settings, test overrides and
 * two contact lookups first, which is how a branch ends up with no test at all.
 *
 * @param provenanceTags      where the person came from; always applied here
 * @param classificationTags  what the person IS; applied here only on a match
 * @param contactWasJustCreated  true when the create branch ran for this contact
 */
export function tagsNeedingTheirOwnRequest(
  provenanceTags: readonly string[],
  classificationTags: readonly string[] | undefined,
  contactWasJustCreated: boolean
): string[] {
  const classification = contactWasJustCreated ? [] : (classificationTags ?? []);
  return Array.from(new Set([...provenanceTags, ...classification]));
}
