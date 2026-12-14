/**
 * Idea source: shipped work Ali marks as shareable (BE3.2, BCE-08).
 *
 * The ONLY way shipped work becomes an idea is Ali pressing "Mark as shareable" with a link (or an
 * id) and a one-line description. Nothing is read from logs, tickets, PRs or client work on its own.
 * Keyed on (brand, "shipped:<normalized ref>"): marking the same work twice is one idea, and marking
 * work whose idea Ali dismissed does not bring it back.
 */
import type { Actor } from '../../content/contentWorkflowService';
import type { ProgramView } from '../programStore';
import { IdeaError, createSourcedIdea, defaultInboxDeps, type CaptureResult, type InboxDeps } from '../ideasInbox';

export interface ShippedMark { ref: string; description: string; pillar?: string | null }

/**
 * A stable key for a link or id: https links lose their fragment, query and trailing slash and are
 * lower-cased in scheme and host; anything else is trimmed and lower-cased. Links must be https.
 */
export function normalizeRef(ref: string): string {
  const raw = ref.trim();
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) {
    let u: URL;
    try { u = new URL(raw); } catch { throw new IdeaError(400, 'ValidationError', 'That link is not a valid URL'); }
    if (u.protocol !== 'https:') throw new IdeaError(400, 'ValidationError', 'Links must be https');
    return `https://${u.host.toLowerCase()}${u.pathname.replace(/\/+$/, '')}`;
  }
  return raw.toLowerCase().replace(/\s+/g, ' ');
}

export async function markShipped(program: ProgramView, actor: Actor, input: ShippedMark, d: InboxDeps = defaultInboxDeps()): Promise<CaptureResult> {
  const description = input.description.trim();
  if (!description) throw new IdeaError(400, 'ValidationError', 'Say in one line what shipped');
  const ref = normalizeRef(input.ref);
  if (!ref) throw new IdeaError(400, 'ValidationError', 'Give a link or an id for the work');
  return createSourcedIdea(program, actor, {
    source: 'shipped_work', source_ref: `shipped:${ref}`, title: description, pillar: input.pillar ?? null,
    body: `${description}\n\nShipped: ${input.ref.trim()}`,
  }, d);
}
