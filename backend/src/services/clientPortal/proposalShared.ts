/**
 * Proposal room (EP2.2), the pure pieces both sides share: the refusal class (its status is the HTTP status),
 * the stored-JSON readers, and the comment threads. No database access, so the client view can use it
 * without crossing the wall.
 */
export class ProposalRefused extends Error {
  readonly name = 'ProposalRefused';
  constructor(message: string, readonly status: 400 | 403 | 404 | 409) { super(message); }
}

export interface ProposalDocumentRef { fileId: string; label: string }

/** The stored section names, defensively (anything that is not a non-empty string is dropped). */
export function sectionsOf(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.filter((s): s is string => typeof s === 'string' && s.trim().length > 0) : [];
}

/** The stored document list, defensively. */
export function documentsOf(raw: unknown): ProposalDocumentRef[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((d): d is ProposalDocumentRef => Boolean(d) && typeof (d as ProposalDocumentRef).fileId === 'string' && typeof (d as ProposalDocumentRef).label === 'string')
    .map((d) => ({ fileId: d.fileId, label: d.label }));
}

/** `version`: which proposal version the question was asked on (the client sees questions from every published version). */
export interface CommentRow { id: string; parentId: string | null; section: string; body: string; byClient: boolean; author: string; at: string; version?: number }
export interface CommentThread { id: string; section: string; body: string; author: string; at: string; version?: number; replies: Array<{ id: string; body: string; author: string; byClient: boolean; at: string }> }

/** Top-level comments in time order, each with its replies in time order. A reply whose parent is gone is dropped. */
export function threads(rows: CommentRow[]): CommentThread[] {
  const byTime = [...rows].sort((a, b) => a.at.localeCompare(b.at));
  const tops = byTime.filter((r) => !r.parentId);
  return tops.map((t) => ({
    id: t.id, section: t.section, body: t.body, author: t.author, at: t.at, ...(t.version !== undefined ? { version: t.version } : {}),
    replies: byTime.filter((r) => r.parentId === t.id).map((r) => ({ id: r.id, body: r.body, author: r.author, byClient: r.byClient, at: r.at })),
  }));
}

/** The version a client may accept: the highest published one. Older versions are history, never acceptable. */
export function currentVersion(versions: number[]): number | null {
  return versions.length ? Math.max(...versions) : null;
}
