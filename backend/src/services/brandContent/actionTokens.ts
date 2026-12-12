/**
 * One-click email decisions (BE4.1, BCE-21). A link in the approval email carries a token for ONE decision:
 * approve or skip one slot's post at one revision, for one approver, until it expires. "edit" tokens only open the
 * queue; they never change anything.
 *
 *   mint     random 32 bytes (base64url, 43 chars) -> only its sha256 is stored; the raw token lives in the email
 *   inspect  read-only: what the link would do, or why it cannot. The GET page uses ONLY this, because mail
 *            scanners open links on their own: opening a link must never decide anything.
 *   decide   the POST from the confirm page's button. Checks, in order: known, not edit, not used, not expired,
 *            still the brand's approver, the post is still at the token's revision. Then it CLAIMS the token in one
 *            conditional UPDATE (used_at IS NULL AND expires_at > now): two concurrent clicks, one wins, the other
 *            reads "already used". Then the decision runs through the BE2.1 approval queue service (approveSlot,
 *            skipSlot), the same path as the tab.
 *
 * Failure: a decision that throws releases the claim (the link works again for a retry) and the reason is shown.
 * approveSlot/skipSlot are idempotent, so a retry after a partial run completes it. Not handled here: sending the
 * email (BE4.2). Tokens are never logged; log lines carry the token row id only.
 */
import { createHash, randomBytes } from 'crypto';
import type { BrandContentAction } from '../../models/brandContentModels';
import type { Actor } from '../content/contentWorkflowService';

/** A stable error_class: the error's own class, its name when it is a real subclass, never the bare 'Error'. */
const classify = (e: unknown): string => {
  const x = e as { errorClass?: unknown; name?: unknown };
  if (typeof x?.errorClass === 'string' && x.errorClass) return x.errorClass;
  if (typeof x?.name === 'string' && x.name && x.name !== 'Error') return x.name;
  return 'UpstreamUnavailable';
};

export const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
export const DEFAULT_TTL_MS = 48 * 3_600_000;

export const hashToken = (raw: string): string => createHash('sha256').update(raw).digest('hex');

export interface TokenRow {
  id: string;
  brand_id: string;
  slot_id: string;
  content_item_id: string;
  revision: number;
  action: BrandContentAction;
  actor_admin_id: string | null;
  actor_email: string | null;
  expires_at: Date;
  used_at: Date | null;
  outcome: string | null;
}

export interface TokenStore {
  insert(row: Omit<TokenRow, 'id' | 'used_at' | 'outcome'> & { token_hash: string }): Promise<string>;
  findByHash(hash: string): Promise<TokenRow | null>;
  /** One conditional UPDATE: true only for the caller that flipped used_at from null. */
  claim(id: string, now: Date): Promise<boolean>;
  finish(id: string, outcome: string): Promise<void>;
  /** Undo a claim whose decision failed, so the link can be used again. */
  release(id: string): Promise<void>;
}

export interface DecisionDeps {
  store: TokenStore;
  /** The slot's current post and its revision, or null when the slot is gone or belongs to another brand. */
  current(brandId: string, slotId: string): Promise<{ itemId: string | null; revision: number } | null>;
  isApprover(brandId: string, actor: Actor): Promise<boolean>;
  approve(brandId: string, slotId: string, revision: number, actor: Actor, now: Date): Promise<{ already: boolean }>;
  skip(brandId: string, slotId: string, actor: Actor): Promise<{ already: boolean }>;
  log?: (event: string, context: Record<string, unknown>, level?: 'info' | 'warn' | 'error') => void;
}

export interface MintInput {
  brandId: string;
  slotId: string;
  itemId: string;
  revision: number;
  action: BrandContentAction;
  actor: Actor;
  /** The link never outlives this (e.g. the approval cutoff before the slot). */
  notAfter?: Date;
}

/** Mint one token. Returns the raw token for the email; only its hash is stored. */
export async function mintActionToken(input: MintInput, store: TokenStore, now: Date, ttlMs = DEFAULT_TTL_MS): Promise<string> {
  const raw = randomBytes(32).toString('base64url');
  const ttlEnd = now.getTime() + ttlMs;
  const expires = new Date(input.notAfter ? Math.min(ttlEnd, input.notAfter.getTime()) : ttlEnd);
  await store.insert({
    brand_id: input.brandId, slot_id: input.slotId, content_item_id: input.itemId, revision: input.revision,
    action: input.action, token_hash: hashToken(raw), actor_admin_id: input.actor.adminId ?? null,
    actor_email: input.actor.email ?? null, expires_at: expires,
  });
  return raw;
}

export type TokenStatus = 'ready' | 'unknown' | 'used' | 'expired' | 'not_approver' | 'stale';
export interface TokenView {
  status: TokenStatus;
  action: BrandContentAction | null;
  revision: number | null;
  currentRevision: number | null;
  brandId: string | null;
  outcome: string | null;
}

const actorOf = (t: TokenRow): Actor => ({ adminId: t.actor_admin_id, email: t.actor_email });
const empty = (status: TokenStatus): TokenView => ({ status, action: null, revision: null, currentRevision: null, brandId: null, outcome: null });

async function look(raw: string, d: DecisionDeps, now: Date): Promise<{ view: TokenView; token: TokenRow | null }> {
  if (!TOKEN_RE.test(raw)) return { view: empty('unknown'), token: null };
  const token = await d.store.findByHash(hashToken(raw));
  if (!token) return { view: empty('unknown'), token: null };
  const base = { action: token.action, revision: token.revision, brandId: token.brand_id, outcome: token.outcome };
  if (token.used_at) return { view: { ...base, status: 'used', currentRevision: null }, token };
  if (token.expires_at.getTime() <= now.getTime()) return { view: { ...base, status: 'expired', currentRevision: null }, token };
  if (!(await d.isApprover(token.brand_id, actorOf(token)))) return { view: { ...base, status: 'not_approver', currentRevision: null }, token };
  const cur = await d.current(token.brand_id, token.slot_id);
  const currentRevision = cur?.revision ?? null;
  if (!cur || cur.itemId !== token.content_item_id || cur.revision !== token.revision) {
    return { view: { ...base, status: 'stale', currentRevision }, token };
  }
  return { view: { ...base, status: 'ready', currentRevision }, token };
}

/** Read-only. Safe for a GET: it never writes. */
export async function inspectActionToken(raw: string, d: DecisionDeps, now: Date): Promise<TokenView> {
  return (await look(raw, d, now)).view;
}

export type DecideResult =
  | { status: 'done'; action: 'approve' | 'skip'; already: boolean }
  | { status: Exclude<TokenStatus, 'ready'> | 'edit_only'; view: TokenView }
  | { status: 'failed'; message: string; errorClass: string };

/** The confirm button. Claims the token, then decides through the approval queue service. */
export async function decideActionToken(raw: string, d: DecisionDeps, now: Date): Promise<DecideResult> {
  const { view, token } = await look(raw, d, now);
  if (view.status !== 'ready' || !token) return { status: view.status === 'ready' ? 'unknown' : view.status, view };
  if (token.action === 'edit') return { status: 'edit_only', view };
  const log = d.log ?? (() => undefined);
  if (!(await d.store.claim(token.id, now))) {
    log('brand_action_token_race_lost', { token_id: token.id });
    return { status: 'used', view: { ...view, status: 'used' } };
  }
  // Re-check after the claim: the post may have been edited between look() and the claim. skipSlot takes no
  // revision, so this is the only revision guard a skip has; for approve it adds the item check assertRevision lacks.
  let after: Awaited<ReturnType<typeof d.current>>;
  try {
    after = await d.current(token.brand_id, token.slot_id);
  } catch (e) {
    // A failed re-read is an error, not a changed post: release the claim, log it with its class, and say so.
    await d.store.release(token.id);
    const errorClass = classify(e);
    log('brand_action_token_reread_failed', { token_id: token.id, action: token.action, error_class: errorClass }, 'error');
    return { status: 'failed', message: 'Something went wrong on our side.', errorClass };
  }
  if (!after || after.itemId !== token.content_item_id || after.revision !== token.revision) {
    await d.store.release(token.id);
    return { status: 'stale', view: { ...view, status: 'stale', currentRevision: after?.revision ?? null } };
  }
  try {
    const r = token.action === 'approve'
      ? await d.approve(token.brand_id, token.slot_id, token.revision, actorOf(token), now)
      : await d.skip(token.brand_id, token.slot_id, actorOf(token));
    const outcome = `${token.action === 'approve' ? 'approved' : 'skipped'}${r.already ? '_already' : ''}`;
    await d.store.finish(token.id, outcome);
    log('brand_action_token_decided', { token_id: token.id, action: token.action, outcome });
    return { status: 'done', action: token.action, already: r.already };
  } catch (e) {
    await d.store.release(token.id);
    const err = e as Error & { errorClass?: string };
    const errorClass = classify(err);
    log('brand_action_token_failed', { token_id: token.id, action: token.action, error_class: errorClass }, 'warn');
    // Only the approval service's own refusals (WorkflowError) are written as user copy. Anything else (a database
    // error, say) may carry internal detail, and this page needs no login: it gets a generic line.
    const userCopy = err.name === 'WorkflowError' && typeof err.errorClass === 'string' && err.message;
    return { status: 'failed', message: userCopy || 'Something went wrong on our side.', errorClass };
  }
}
