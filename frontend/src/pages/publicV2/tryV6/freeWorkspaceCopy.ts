/**
 * Every line of /free-workspace copy that holds the word the copy ratchet counts
 * (backend frontendCopyBaseline.ts), declared once so the count sits in one file.
 *
 * The route is literally /free-workspace and the page is about an account with no charge, so the
 * word cannot leave this page entirely. What WS2.6 holds to: no visible instance beyond what the
 * live V2 page (TryV2, before the port) carried. That page had 9 counted occurrences; this file
 * has 6, and the page renders 7 (the button label below shows twice, as it did on live).
 *
 * Choices between Aleem's copy and live's (WS2.6-doc-notes.md):
 *   - SEO title and description: live's. His title and description each add the word again.
 *   - His hero kicker (a "Free" badge and a "Start free" eyebrow) is not rendered: W19 (Ali,
 *     2026-11-17) allows one small line above a page title, the breadcrumb.
 *   - His "Free preview" banner quotes the banner the workspace showed in August. The workspace
 *     now says "Preview with sample data ... Your account gives you ..." (ManagementPreviewPage,
 *     W21), so the banner quotes today's wording and holds none of the word.
 */

export const FREE_WORKSPACE_ROUTE = '/free-workspace';

/** Live's SEO title and description (TryV2 before WS2.6). */
export const FW_SEO = {
  title: 'Start free',
  description:
    'One free account gives a manager both the learner experience and the organization view. '
    + 'No credit card.',
} as const;

/** The breadcrumb's current page, as the footer and the header's More menu name it. */
export const FW_CRUMB = 'Free workspace';

/** The hero's and the closing band's button, live's label. Both go to /try. */
export const FW_OPEN = 'Open the free workspace';

/** The boundary band's eyebrow, live's wording and his. */
export const FW_BOUNDARY_EYEBROW = 'Where free stops';

/** The closing band's eyebrow, his; the same words as live's hero eyebrow. */
export const FW_CLOSING_EYEBROW = 'Start free';
