/**
 * Cross-post rules for brand LinkedIn posts (BE6.3, BCE-43 and BCE-44; 08_YOUTUBE_AND_AVATAR.md).
 *
 *   BCE-43: the same master is posted natively to LinkedIn, so a YouTube link never goes in a LinkedIn body.
 *   BCE-44: an avatar video carries the disclosure line ("Presented by my AI avatar.") on every network.
 *
 * Pure: no I/O, no imports. A leaf on purpose, like businessFraming.ts: services/content/contentApprovalService.ts calls
 * `crossPostRefusal` at approval time, and services/brandContent already imports services/content, so anything this
 * file imported from brandContent could close a cycle. youtubePackage.ts reuses these helpers for its own checks.
 *
 * WHICH POSTS: any engine draft (metadata.draft is set by the drafter on every brand draft). The YouTube rule covers all
 * of them, not only video posts: the profile's `never_link_youtube_in_linkedin_body` is a publishing rule. The
 * disclosure rule applies when metadata.draft.host is 'avatar', which the cross-post step sets when the producer
 * delivers an avatar master (crossPost.ts).
 *
 * NOT HANDLED: a YouTube link hidden behind a link shortener, and the on-screen disclosure inside the video itself
 * (the producer brief carries that line; only the caption can be checked here).
 */

export const DEFAULT_DISCLOSURE_LINE = 'Presented by my AI avatar.';

/** youtube.com (any subdomain), youtu.be and youtube-nocookie.com, with or without a scheme. */
const YOUTUBE_LINK = /(?:^|[^a-z0-9-])((?:https?:\/\/)?(?:[a-z0-9-]+\.)*(?:youtube(?:-nocookie)?\.com|youtu\.be)(?:[/?#][^\s]*)?)/i;

/** The first YouTube link in the text, or null. */
export function findYoutubeLink(text: string | null | undefined): string | null {
  const m = YOUTUBE_LINK.exec(text ?? '');
  return m ? m[1] : null;
}

const fold = (s: string): string => s.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();

/** True when the text holds the disclosure line, ignoring case and punctuation. */
export function hasDisclosure(text: string | null | undefined, line: string = DEFAULT_DISCLOSURE_LINE): boolean {
  const want = fold(line);
  return want.length > 0 && fold(text ?? '').includes(want);
}

export function youtubeLinkMessage(link: string): string {
  return `A LinkedIn post never links to YouTube: the video is posted natively from the same master. Remove ${link}.`;
}

export function disclosureMessage(line: string = DEFAULT_DISCLOSURE_LINE): string {
  return `This avatar video is missing the disclosure "${line}" Add it to the caption.`;
}

interface DraftMeta { host?: unknown; disclosure_line?: unknown }

/** Why an engine draft cannot be approved under the cross-post rules, or null when it can. */
export function crossPostRefusal(body: string | null | undefined, metadata: unknown): string | null {
  const draft = (metadata as { draft?: DraftMeta } | null)?.draft;
  if (!draft || typeof draft !== 'object') return null;
  const problems: string[] = [];
  const link = findYoutubeLink(body);
  if (link) problems.push(youtubeLinkMessage(link));
  if (draft.host === 'avatar') {
    const line = typeof draft.disclosure_line === 'string' && draft.disclosure_line.trim() ? draft.disclosure_line.trim() : DEFAULT_DISCLOSURE_LINE;
    if (!hasDisclosure(body, line)) problems.push(disclosureMessage(line));
  }
  return problems.length ? problems.join(' ') : null;
}
