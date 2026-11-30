import type { EvidenceLinkInput } from './evidenceLinkService';
import {
  describeThread,
  resolveThreadInitiative,
  SEED_MAP,
  type CounterpartyEntry,
  type EmailSkipReason,
  type IngestibleThread,
} from './emailCounterpartyMap';

/**
 * R8 — turn a batch of email threads into the links that should exist, and an account of
 * everything that was refused.
 *
 * PURE ON PURPOSE: no database, no network, no clock. Every decision this feature makes is in
 * here or in `emailCounterpartyMap.ts`, which means the decisions can be asserted directly
 * rather than inferred from rows that appeared afterwards. R5's planner is the same shape for
 * the same reason, and the two are deliberately not merged — a shared planner would need a
 * parameter for every difference, and the differences are the interesting part.
 */

/**
 * A stable job string, never a person's name. `linked_by` on an automatic link answers "what
 * put this here", and a human name there would claim a judgement nobody made. R5 uses
 * `r5-basecamp-todo-ingestion` for the same reason.
 */
export const EMAIL_INGESTION_ACTOR = 'r8-email-thread-ingestion';

/** Every reason, always present, so a zero is reported rather than missing. */
export type SkipTally = Record<EmailSkipReason, number>;

const emptyTally = (): SkipTally => ({
  personal_mailbox: 0,
  sensitive_sender: 0,
  undeclared_counterparty: 0,
  consumer_mail_domain: 0,
  unusable_row: 0,
});

export interface UndeclaredCounterparty {
  kind: 'sender_address' | 'sender_domain';
  id: string;
  /** How many threads this counterparty would bring in if declared. */
  threadCount: number;
  /** The most recent thread, so a dead correspondent is not proposed as live work. */
  latest: string;
}

export interface EmailIngestionPlan {
  links: EvidenceLinkInput[];
  skipped: SkipTally;
  /**
   * Undeclared counterparties, biggest first. Reported rather than guessed at, and carried on
   * the run row so the proposals can never disagree with the counts printed beside them.
   */
  undeclared: UndeclaredCounterparty[];
  coverage: {
    considered: number;
    matched: number;
    /**
     * Null when nothing was considered, never 0. "0% of nothing" reads as a failure; the
     * honest statement is that there is no figure yet. Same rule as R5's planner.
     */
    pct: number | null;
  };
}

export function buildEmailIngestionPlan(
  threads: ReadonlyArray<IngestibleThread>,
  map: ReadonlyArray<CounterpartyEntry> = SEED_MAP,
  undeclaredLimit = 25,
): EmailIngestionPlan {
  const links: EvidenceLinkInput[] = [];
  const skipped = emptyTally();
  const proposals = new Map<string, UndeclaredCounterparty>();

  for (const thread of threads) {
    const outcome = resolveThreadInitiative(thread, map);

    if (!outcome.matched) {
      skipped[outcome.reason] += 1;
      // Only an undeclared counterparty is worth proposing. A personal mailbox or a bank is
      // refused by policy, so offering it as something to declare would invite the one
      // mistake the policy exists to prevent.
      if (outcome.reason === 'undeclared_counterparty' && outcome.counterparty) {
        const key = `${outcome.counterparty.kind}:${outcome.counterparty.id}`;
        const seen = proposals.get(key);
        const latest = thread.lastReceivedAt instanceof Date
          && !Number.isNaN(thread.lastReceivedAt.getTime())
          ? thread.lastReceivedAt.toISOString().slice(0, 10)
          : '';
        if (seen) {
          seen.threadCount += 1;
          if (latest > seen.latest) seen.latest = latest;
        } else {
          proposals.set(key, { ...outcome.counterparty, threadCount: 1, latest });
        }
      }
      continue;
    }

    const { entry } = outcome;
    const described = describeThread(thread, entry.label);
    links.push({
      sourceSystem: 'email_thread',
      sourceId: thread.threadKey,
      sourceUrl: described.sourceUrl,
      title: described.title,
      initiativeType: entry.initiativeType,
      initiativeKey: entry.initiativeKey,
      relation: entry.relation,
      observedAt: thread.firstReceivedAt,
      linkedBy: EMAIL_INGESTION_ACTOR,
      // Automatic, and the spine REQUIRES a confidence for that: this link rests on a human's
      // declaration about a counterparty, not on a human's judgement about this thread.
      linkMethod: 'automatic',
      confidence: entry.confidence,
      notes: described.notes,
    });
  }

  const considered = threads.length;
  return {
    links,
    skipped,
    undeclared: [...proposals.values()]
      .sort((a, b) => b.threadCount - a.threadCount || (a.id < b.id ? -1 : 1))
      .slice(0, undeclaredLimit),
    coverage: {
      considered,
      matched: links.length,
      pct: considered === 0 ? null : Math.round((links.length / considered) * 100),
    },
  };
}
