import type { ProhibitedClaim } from '../content/brandGovernance';
import {
  BASE_RULE_SET,
  EM_DASH_RULE,
  FREE_CLAIM_RULE,
  type RuleSetDraft,
} from '../content/brandGovernanceSeed';

/**
 * Brand Content Engine governance rules (BE1.2, BCE-03, BCE-25).
 *
 * These are DATA for the existing engine (`brandGovernance.checkContent`), published as a new
 * version for the engine's own brand only. They are enforced where every other brand rule is:
 * `composerService.validateItem`, whose blocking result makes send_for_approval, schedule and
 * publish_now refuse the item. Nothing here changes the rules of any other brand.
 *
 * Each rule is one regex over the post body, applied case-insensitively and WITHOUT the `u` flag
 * (that is how `checkContent` compiles them), so the emoji rule is written with surrogate ranges
 * rather than `\p{...}`. Every rule has a stable id, which is what a failed check names.
 *
 * Known limits, stated so nobody reads these as more than they are:
 * - The placement-rate and partnership rules catch the phrasings below, not every possible one.
 *   The drafting prompt (BE4.1) carries the same bans; these are the backstop.
 * - The link rule applies to `links` found in the canonical body, which is the text LinkedIn posts.
 */

/** Emoji: pictographs (U+1F000 to U+1FAFF, as surrogate pairs), misc symbols and dingbats, stars. */
export const EMOJI_RULE: ProhibitedClaim = {
  id: 'bce-no-emoji',
  pattern: '[\\uD83C-\\uD83E][\\uDC00-\\uDFFF]|[\\u2600-\\u27BF\\u2B50\\u2B55]',
  reason: 'Emoji found. This brand uses no emojis (voice rules).',
};

export const PLACEMENT_RATE_RULE: ProhibitedClaim = {
  id: 'bce-no-placement-rate',
  pattern:
    '\\b(placement|employment|hiring|hire|job)\\s+(success\\s+)?rates?\\b'
    + '|\\b\\d{1,3}(\\.\\d+)?\\s?(%|percent)\\s+(of\\s+)?(our\\s+)?(graduates|grads|students|learners|alumni|participants)?\\s*(were\\s+|are\\s+|got\\s+|get\\s+)?(placed|hired|employed)\\b'
    + '|\\b(graduates|grads|students|learners|alumni)\\s+(were\\s+|are\\s+|got\\s+|get\\s+)(placed|hired)\\s+(in|into|at|within)\\b',
  reason: 'Placement or employment rate claim. Never state or imply one.',
};

export const PARTNERSHIP_RULE: ProhibitedClaim = {
  id: 'bce-no-implied-partnership',
  pattern:
    '\\b(in\\s+partnership\\s+with|partnered\\s+with|partnering\\s+with|(official|certified|preferred)\\s+partner|(certified|endorsed|sponsored|accredited|recognized)\\s+by|in\\s+collaboration\\s+with|our\\s+partners?\\s+at)\\b',
  reason: 'Implied partnership or endorsement. Name another company only as a tool you used.',
};

/** Four or more hashtags anywhere in the body. A '#' inside a URL does not count. */
export const HASHTAG_CAP_RULE: ProhibitedClaim = {
  id: 'bce-max-three-hashtags',
  pattern: '(^|\\s)#[a-z][\\w-]*([\\s\\S]*?(^|\\s)#[a-z][\\w-]*){3}',
  reason: 'More than three hashtags. Use at most three, at the end.',
};

/** Training is the consumer program. It is never talent, staff or hires for businesses (05_CONTENT_SYSTEM.md). */
export const TRAINING_AS_TALENT_RULE: ProhibitedClaim = {
  id: 'bce-training-not-talent',
  pattern:
    '\\bColaberry\\s+Training\\b[^.!?\\n]*\\b(talent\\s+(for|to|pipeline)|staffing|candidates\\s+for|(supplies|supply|provides?|places?|sends?)\\s+(you\\s+)?(talent|staff|people|analysts|engineers|developers|hires|graduates))\\b'
    + '|\\b(hire|hiring|recruit|recruiting)\\s+[^.!?\\n]*\\b(from|through|via|out\\s+of)\\s+Colaberry\\s+Training\\b'
    + '|\\b(talent|staff|staffing|candidates?|hires)\\s+(from|through|via|out\\s+of)\\s+Colaberry\\s+Training\\b'
    + '|\\bColaberry\\s+Training\\b[^.!?\\n]*\\bworkforce\\b'
    + '|\\bhire\\s+(our|my)\\s+(graduates|grads|students|learners|alumni)\\b'
    // Release 2 (carried from the R1 handoff): "Colaberry Training has talent ready" and "Colaberry Training hires are ...".
    + '|\\bColaberry\\s+Training\\b[^.!?\\n]*(?<!\\b(not|never|to)\\s+)(?<!n\'t\\s+)\\b(has|have)\\s+((?!(to|hire|hiring|recruit|need|be|helped|coached|prepared|taught|mentored|guided|supported)\\b)\\w+\\s+){0,3}(talent|candidates|hires|analysts|engineers|developers)\\s+((ready|available|waiting|on\\s+hand)(\\s*([.!?,;:]|$)|\\s+(now|today|immediately|to\\s+(start|join|work)|for\\s+(hire|hiring|you\\b|your\\s+(team|company|business|organi[sz]ation|org|firm|department)s?\\b(?![\'’]))))|for\\s+(you\\b|your\\s+(team|company|business|organi[sz]ation|org|firm|department)s?\\b(?![\'’])))'
    + '|\\bColaberry\\s+Training\\s+(hires|talent)\\s+(are|is|can|will|ready|available)\\b'
    // Release 3 (carried from the R2 handoff): staff or people offered to a business, and candidates ready for hiring.
    // Learner support stays allowed: "staff available for questions", "people ready to help you" name no business recipient.
    + '|\\bColaberry\\s+Training\\b[^.!?\\n]*(?<!\\b(not|never|to)\\s+)(?<!n\'t\\s+)\\b(has|have)\\s+((?!(to|hire|hiring|recruit|need|be|helped|coached|prepared|taught|mentored|guided|supported)\\b)\\w+\\s+){0,3}(staff|people|talent|engineers|analysts|developers)\\s+((ready|available|waiting|on\\s+hand)\\s+)?(for|to|to\\s+join|to\\s+work\\s+for)\\s+(your|you\\s+and\\s+your)\\s+(team|company|business|organi[sz]ation|org|firm|department)s?\\b(?![\'’])'
    + '|\\bColaberry\\s+Training\\b[^.!?\\n]*\\b(candidates?\\s+(are|is)\\s+(ready|available)\\s+for\\s+interviews?(?!\\s+with\\s+(their|our|the)\\b)|(candidates?|graduates|grads|alumni)\\s+(are|is)\\s+(ready|available)\\s+(to\\s+(interview(?!\\s+(the|a|an|their|our|its)\\b)|be\\s+hired|work\\s+for)|for\\s+(hire|hiring|your\\s+(team|company|business|organi[sz]ation|org|firm|department)s?\\b(?![\'’]))))\\b'
    // "engineers who are ready for your team" and "people we can place on your team" (9f4ae3a12 grade probes).
    + '|\\bColaberry\\s+Training\\b[^.!?\\n]*\\b(staff|people|talent|engineers|analysts|developers|graduates|candidates)\\s+(who|that)\\s+(are|is)\\s+(ready|available)\\s+(for|to\\s+join)\\s+your\\s+(team|company|business|organi[sz]ation|org|firm|department)s?\\b(?![\'’])'
    + '|\\bColaberry\\s+Training\\b[^.!?\\n]*\\b(can|could|will)\\s+(place|staff|supply|deploy|embed)\\s+(\\w+\\s+){0,2}(on|in|with|at|into)\\s+your\\s+(team|company|business|organi[sz]ation|org|firm|department)s?\\b(?![\'’])',
  reason: 'Colaberry Training presented as talent or staffing for businesses. Training is where individuals learn to build with AI.',
};

export const YOUTUBE_LINK_RULE: ProhibitedClaim = {
  id: 'bce-no-youtube-link-in-linkedin',
  pattern: '\\b(youtube\\.com|youtu\\.be)\\/',
  reason: 'YouTube link in a LinkedIn post body. Never link YouTube from LinkedIn; upload the clip natively.',
};

/**
 * Placeholders block approval (BE3.4, BCE-16). The drafter writes `[number of steps]` for a fact the source
 * does not have, and `[check: 40%]` for one it could not trace to the source. Every approval path runs
 * validateItem first (sendForApproval and schedule both gate on it), so a draft with one cannot be approved
 * until Ali fills it in or removes it. Same shape as the composer's findPlaceholders.
 */
export const PLACEHOLDER_RULE: ProhibitedClaim = {
  id: 'bce-no-placeholder',
  pattern: '\\[[^\\]\\n]{2,60}\\]',
  reason: 'Unresolved [placeholder]. Fill it in or remove it before this post can be approved.',
};

export const BRAND_CONTENT_PROHIBITED: readonly ProhibitedClaim[] = [
  EM_DASH_RULE,
  FREE_CLAIM_RULE,
  EMOJI_RULE,
  PLACEMENT_RATE_RULE,
  PARTNERSHIP_RULE,
  HASHTAG_CAP_RULE,
  TRAINING_AS_TALENT_RULE,
  YOUTUBE_LINK_RULE,
  PLACEHOLDER_RULE,
];

/**
 * The engine brand's rule set: the shared base (em-dash, "free", Colaberry spelling), plus the
 * rules above, the kit's two CTAs as the approved offer copy, and links only on offer posts.
 * Disclosures, link domains and approvers stay empty, for the reason the base gives: each one
 * blocks on absence, and the tracked-link domain does not exist until BE7.1.
 */
export function brandContentRuleSet(ctas: { learner: string; business: string }): RuleSetDraft {
  return {
    ...BASE_RULE_SET,
    voice: {
      tone: 'A builder showing his work. First person, short sentences, plain words, specific numbers, real screens. No hype.',
      guidance: 'One idea per post. Open with the most concrete line. End with nothing, a real question, or one call to action. Never a fact that is not in the source material.',
    },
    approvedOffers: [
      { id: 'bce-cta-learner', label: 'Monday session (learners)', cta: ctas.learner },
      { id: 'bce-cta-business', label: '15 minute Split (businesses)', cta: ctas.business },
    ],
    prohibitedClaims: [...BRAND_CONTENT_PROHIBITED],
    linkPolicy: { bodyLinks: 'offer_only' },
  };
}
