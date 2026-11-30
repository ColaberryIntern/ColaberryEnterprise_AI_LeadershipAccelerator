import type { InitiativeType, Relation } from './evidenceLinkService';

/**
 * R8 — which email threads belong to which revenue initiative, decided by declaration.
 *
 * ── WHY NOTHING IS INFERRED ──────────────────────────────────────────────────────────────
 *
 * R5 refused to guess which Basecamp container served which initiative, on the grounds that a
 * wrong link does not look like a bug, it looks like evidence. Email makes that argument
 * stronger, and this is not a hunch — it was measured on the live mailbox on 2026-11-30.
 *
 * The mirror holds 115,572 messages in 70,896 threads. Excluding robots, internal senders and
 * known tooling and then ranking what remains BY VOLUME, the top counterparty domains are:
 *
 *   Equifax alerts, Bank of America alerts, ProductHunt, Nextdoor, Amazon, RetailMeNot,
 *   TripAdvisor, Priceline, Instagram, Walmart, Temu, and a dozen newsletters.
 *
 * Not one of the top 25 is a revenue counterparty. Any relevance heuristic built on volume,
 * recency or reply rate would fill the evidence spine with marketing mail, and it would do so
 * while looking like it was working. Meanwhile the correspondence that DOES matter is small
 * and specific: Bonfire 409 threads, OpenAI 141, Microsoft partner 39, Anthropic 26, Texas
 * Workforce 10. Of 70,896 threads only 915 are two-sided human conversations at all.
 *
 * So a human declares the counterparty, and nothing else is linked. Same rule as R5.
 *
 * ── THE PRIVACY DECISION, AND WHERE IT LIVES ─────────────────────────────────────────────
 *
 * The ticket says to decide explicitly what Ram can see before this ships. Ali decided on
 * 2026-11-30: METADATA ONLY — subject, counterparty, date span and message count. No body
 * text, for anyone, ever.
 *
 * That decision is enforced in two independent places, which matters because one of them is
 * not mine to weaken:
 *
 *   1. The spine itself cannot hold a body. `ensureEvidenceLinkSchema.ts` declares
 *      FORBIDDEN_CONTENT_COLUMNS ('body', 'html', 'raw') and a test fails if such a column
 *      ever appears. So "no body text" is structural, not a convention.
 *   2. Everything that reaches a screen is built by `describeThread` below, from counted and
 *      dated metadata. No function in this module is given a message body at all.
 *
 * ── AND WHY SOME MAIL IS REFUSED EVEN WHEN DECLARED ──────────────────────────────────────
 *
 * Two exclusions are checked BEFORE the declaration map, so a declaration cannot override
 * them. This is deliberate: a declaration is a judgement about relevance, and neither of these
 * is a relevance question.
 *
 *   `personal_mailbox`  — the same table mirrors Ali's hotmail and personal Gmail, 6,314
 *                         messages of them. They are his, they are not company records, and
 *                         no revenue initiative is served by linking them. Enforced on the
 *                         provider column rather than by asking people to be careful.
 *   `sensitive_sender`  — 1,618 messages come from banks, credit bureaux, the IRS and payroll
 *                         processors. Nobody would declare Equifax as a revenue counterparty,
 *                         which is exactly why this is a hard block: the failure it guards is
 *                         a mistyped domain declaration, and the cost of that mistake is a
 *                         data-protection incident rather than a wrong number.
 *
 * Robot senders are NOT blocked, and that is also deliberate. Bonfire's portal mail arrives
 * from a no-reply address and IS the government submission record — the largest genuinely
 * relevant set in the mailbox. Blocking machine senders would have dropped it. Whether
 * automated mail from a declared counterparty counts as evidence is precisely the judgement a
 * declaration exists to record.
 */

/** What a declaration can name. An address is the finer grain and wins over its domain. */
export type CounterpartyKind = 'sender_address' | 'sender_domain';

export interface CounterpartyRef {
  kind: CounterpartyKind;
  /** Lower-cased address or bare domain. Never a pattern. */
  id: string;
}

export interface CounterpartyEntry {
  kind: CounterpartyKind;
  id: string;
  /** What to call this counterparty on screen. */
  label: string;
  initiativeType: InitiativeType;
  initiativeKey: string;
  relation: Relation;
  /** 0..1. The spine requires it for an automatic link and forbids it for a human one. */
  confidence: number;
  /** Why this counterparty belongs to that initiative, in a sentence someone can argue with. */
  evidence: string;
  source: 'seed' | 'assigned';
}

/**
 * Domains nobody may declare WHOLESALE, because one declaration would sweep in thousands of
 * unrelated threads. A named individual at one of these is still declarable as an ADDRESS,
 * which is the grain that actually describes a counterparty.
 *
 * Borrowed from `enterpriseIntakeSync.ts`, which already matches mail to intakes by exact
 * address or exact domain and keeps the same blocklist for the same reason.
 */
export const CONSUMER_MAIL_DOMAINS: ReadonlyArray<string> = [
  'gmail.com', 'googlemail.com', 'yahoo.com', 'hotmail.com', 'outlook.com',
  'live.com', 'aol.com', 'icloud.com', 'me.com', 'msn.com', 'proton.me', 'protonmail.com',
];

/**
 * Senders whose mail is never linked, whatever anyone declares. Matched on the address, so a
 * subdomain such as `ealerts.bankofamerica.com` is covered.
 */
export const SENSITIVE_SENDER_PATTERN =
  /(equifax|experian|transunion|bankofamerica|chase\.|wellsfargo|citibank|capitalone|amex\.|americanexpress|irs\.gov|ssa\.gov|paysimple|intuit|quickbooks|adp\.|paychex|gusto\.com|fidelity|vanguard|schwab)/i;

/** The only mailbox that holds company correspondence. The other two are Ali's own. */
export const WORK_PROVIDER = 'gmail_colaberry';

/**
 * The seed, measured rather than guessed: every entry below was confirmed to have live
 * correspondence in production on 2026-11-30, and the thread counts are from that probe.
 *
 * A seed exists so the feature does something on the day it ships rather than waiting for
 * someone to fill a form. Ali's stored declarations override it, same precedence as R5.
 */
export const SEED_MAP: ReadonlyArray<CounterpartyEntry> = [
  {
    kind: 'sender_domain',
    id: 'gobonfire.com',
    label: 'Bonfire (government bid portals)',
    initiativeType: 'hypothesis',
    initiativeKey: 'hypothesis_partner_delivered',
    relation: 'corresponded',
    confidence: 0.6,
    evidence:
      'Bonfire is the portal every government pursuit runs through, and its mail is the '
      + 'submission and amendment record. 409 threads in production on 2026-11-30. Declared '
      + 'against the partner hypothesis rather than a single bid because one domain serves '
      + 'every bid; per-bid declarations belong on the gov_bid keys once R8 covers them.',
    source: 'seed',
  },
  {
    kind: 'sender_domain',
    id: 'anthropic.com',
    label: 'Anthropic',
    initiativeType: 'hypothesis',
    initiativeKey: 'hypothesis_partner_delivered',
    relation: 'corresponded',
    confidence: 0.8,
    evidence:
      'The partner-delivered hypothesis is in large part the Anthropic relationship. 26 '
      + 'threads in production, most recent 2026-11-30.',
    source: 'seed',
  },
  {
    kind: 'sender_domain',
    id: 'openai.com',
    label: 'OpenAI',
    initiativeType: 'hypothesis',
    initiativeKey: 'hypothesis_partner_delivered',
    relation: 'corresponded',
    confidence: 0.8,
    evidence:
      'The second named partner track, including the Partner Network application. 141 threads '
      + 'in production, most recent 2026-11-25.',
    source: 'seed',
  },
];

export interface IngestibleThread {
  /** Stable identity for the spine. The provider thread id, or a message id as a fallback. */
  threadKey: string;
  subject: string;
  /** Every address seen on the thread, lower-cased: senders, to and cc. */
  participants: ReadonlyArray<string>;
  /** Distinct providers the thread's messages were mirrored from. */
  providers: ReadonlyArray<string>;
  messageCount: number;
  /**
   * When the thread STARTED. Used as `observed_at`, and first rather than last on purpose: a
   * link is idempotent on `(source_system, source_id, initiative_type, initiative_key)`, so a
   * later reply never rewrites the stored date. Anchoring to the first message means the date
   * on screen is stable and means one thing. Anchoring to the last would mean "whenever this
   * thread was first seen by a run", which is a fact about the cron, not about the deal.
   */
  firstReceivedAt: Date;
  lastReceivedAt: Date;
}

export type EmailSkipReason =
  /** Not the work mailbox. Ali's personal mail is never company evidence. */
  | 'personal_mailbox'
  /** A bank, bureau, tax authority or payroll processor. Blocked past any declaration. */
  | 'sensitive_sender'
  /** Nothing is wrong; no human has said which initiative this correspondent serves. */
  | 'undeclared_counterparty'
  /** A declaration named a consumer mailbox provider wholesale, which cannot be honoured. */
  | 'consumer_mail_domain'
  /** No stable thread identity or no usable date, so a link would lead nowhere. */
  | 'unusable_row';

export type EmailMatchOutcome =
  | { matched: true; entry: CounterpartyEntry; via: CounterpartyRef }
  | { matched: false; reason: EmailSkipReason; counterparty: CounterpartyRef | null };

const domainOf = (address: string): string => {
  const at = address.lastIndexOf('@');
  return at === -1 ? '' : address.slice(at + 1).toLowerCase().trim();
};

/** True when any participant is a sender this feature refuses to touch. */
export function hasSensitiveParticipant(participants: ReadonlyArray<string>): boolean {
  return participants.some((p) => SENSITIVE_SENDER_PATTERN.test(p));
}

/**
 * Decide the initiative for one thread. Pure: no database, no clock, no network.
 *
 * Pure because the expensive failure here is not a crash, it is a plausible wrong link, and a
 * plausible wrong link is only catchable by asserting on the decision itself.
 */
export function resolveThreadInitiative(
  thread: IngestibleThread,
  map: ReadonlyArray<CounterpartyEntry> = SEED_MAP,
): EmailMatchOutcome {
  // The two exclusions that a declaration cannot override, checked first for that reason.
  if (!thread.providers.every((p) => p === WORK_PROVIDER)) {
    return { matched: false, reason: 'personal_mailbox', counterparty: null };
  }
  if (hasSensitiveParticipant(thread.participants)) {
    return { matched: false, reason: 'sensitive_sender', counterparty: null };
  }

  // Both of these are load bearing in the spine: one is the identity its unique index is built
  // on, the other places the evidence in the story. Refused rather than defaulted.
  if (!thread.threadKey.trim()
    || !(thread.firstReceivedAt instanceof Date)
    || Number.isNaN(thread.firstReceivedAt.getTime())) {
    return { matched: false, reason: 'unusable_row', counterparty: null };
  }

  const addresses = thread.participants.map((p) => p.toLowerCase().trim()).filter(Boolean);
  const domains = [...new Set(addresses.map(domainOf).filter(Boolean))];

  // Address before domain: the finer grain is the more specific claim. Same rule as R5's
  // todolist-beats-project.
  for (const a of addresses) {
    const hit = map.find((e) => e.kind === 'sender_address' && e.id.toLowerCase() === a);
    if (hit) return { matched: true, entry: hit, via: { kind: 'sender_address', id: a } };
  }

  for (const d of domains) {
    const hit = map.find((e) => e.kind === 'sender_domain' && e.id.toLowerCase() === d);
    if (!hit) continue;
    // A wholesale consumer-mail declaration is reported rather than honoured, so the person who
    // made it finds out instead of quietly linking several thousand threads.
    if (CONSUMER_MAIL_DOMAINS.includes(d)) {
      return { matched: false, reason: 'consumer_mail_domain', counterparty: { kind: 'sender_domain', id: d } };
    }
    return { matched: true, entry: hit, via: { kind: 'sender_domain', id: d } };
  }

  // Report the most specific undeclared counterparty worth declaring: a non-consumer external
  // domain. Internal and consumer-mail addresses are not useful proposals.
  const candidate = domains.find((d) => !CONSUMER_MAIL_DOMAINS.includes(d) && !d.endsWith('colaberry.com'));
  return {
    matched: false,
    reason: 'undeclared_counterparty',
    counterparty: candidate ? { kind: 'sender_domain', id: candidate } : null,
  };
}

export interface ThreadDescription {
  /** Goes in the spine's `title`. The subject, which is metadata under Ali's decision. */
  title: string;
  /** Goes in the spine's `notes`. Counted and dated metadata only, never body text. */
  notes: string;
  /** Goes in the spine's `source_url`. Opens in Gmail, which only Ali can read. */
  sourceUrl: string;
}

const MAX_TITLE = 240;

/**
 * Everything about a thread that is allowed to reach a screen.
 *
 * This function is the privacy decision in code. It is given no body text — `IngestibleThread`
 * does not carry any — so the metadata-only rule cannot be broken here by accident, only by
 * changing the type above and this function together, which is a visible act.
 *
 * The URL points at Gmail rather than at anything this system serves. The thread stays one
 * click away for Ali, who owns the mailbox, and is unreachable for anyone who does not.
 */
export function describeThread(thread: IngestibleThread, counterpartyLabel: string): ThreadDescription {
  const subject = (thread.subject || '').replace(/\s+/g, ' ').trim() || '(no subject)';
  const first = thread.firstReceivedAt.toISOString().slice(0, 10);
  const last = thread.lastReceivedAt.toISOString().slice(0, 10);
  const span = first === last ? first : `${first} to ${last}`;
  const plural = thread.messageCount === 1 ? 'message' : 'messages';
  return {
    title: subject.length > MAX_TITLE ? `${subject.slice(0, MAX_TITLE - 1)}…` : subject,
    notes: `${thread.messageCount} ${plural} with ${counterpartyLabel}, ${span}. `
      + 'Metadata only: no message text is stored or shown.',
    sourceUrl: `https://mail.google.com/mail/u/0/#all/${encodeURIComponent(thread.threadKey)}`,
  };
}

/**
 * Merge stored declarations over the seed. An assignment wins, because the seed is this file's
 * reading of a probe and the assignment is a human's. Same precedence as R5 and the cost panel.
 */
export function effectiveCounterpartyMap(
  assigned: ReadonlyArray<CounterpartyEntry>,
): CounterpartyEntry[] {
  const keyOf = (e: CounterpartyEntry) => `${e.kind}:${e.id.toLowerCase()}`;
  const out = new Map<string, CounterpartyEntry>();
  for (const e of SEED_MAP) out.set(keyOf(e), e);
  for (const e of assigned) out.set(keyOf(e), { ...e, source: 'assigned' });
  return [...out.values()];
}

/** Rejected at declaration time, so a bad declaration never reaches a run. */
export function declarationProblem(kind: CounterpartyKind, id: string): string | null {
  const v = (id || '').toLowerCase().trim();
  if (!v) return 'an address or domain is required';
  if (kind === 'sender_address' && !v.includes('@')) return 'an address must contain @';
  if (kind === 'sender_domain' && v.includes('@')) return 'a domain must not contain @';
  if (kind === 'sender_domain' && CONSUMER_MAIL_DOMAINS.includes(v)) {
    return `${v} is a consumer mailbox provider; declare the individual address instead`;
  }
  if (SENSITIVE_SENDER_PATTERN.test(v)) {
    return `${v} is a financial, tax or payroll sender and is never linked`;
  }
  if (kind === 'sender_domain' && v.endsWith('colaberry.com')) {
    return 'colaberry.com is us, not a counterparty';
  }
  return null;
}
