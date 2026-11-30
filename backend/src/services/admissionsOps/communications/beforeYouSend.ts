/**
 * The before-you-send panel (AO7.2, kit demo/Communications.html). PURE: the thread, the person's opt-outs, the open
 * conversations and the approved Knowledge in; the four checks out. Nothing here sends.
 *
 *   commitments    sentences in the thread that read as a promise ("I will", "we'll", "by Friday", "promise"), so a
 *                  reply does not contradict one. A pattern match, labeled as such: it flags, a person reads.
 *   open           other open conversations about this person (support tickets, drafts waiting in Approvals)
 *   consent        per channel, opted out (with the source and date) or no opt-out on file
 *   policy         for a draft: each sensitive topic it touches (refund, forgiveness, extension, attendance, a
 *                  guarantee, a discount) with the current approved Knowledge that covers it, or "no approved policy
 *                  covers this" (a mismatch a person must resolve)
 * Bulk: a draft to more than one person is level 5 (intentPolicy rule 4); the check says so before it is sent anywhere.
 */
import { recipientCount } from '../intentPolicy';
import type { Citation } from '../knowledge/knowledgeRules';

export interface ThreadMessage { at: string; channel: string; direction: 'inbound' | 'outbound'; source: string; subject: string | null; text: string; status: string }
export interface OpenConversation { kind: 'ticket' | 'approval'; label: string; since: string; link: string | null }
export type Channel = 'email' | 'sms' | 'voice';
export interface ConsentState { channel: Channel; state: 'opted_out' | 'no_opt_out_on_file'; source: string | null; since: string | null }

/** Email bodies arrive as HTML: tags, styles and entities out, whitespace collapsed, capped. */
export function plainText(body: string | null, max = 600): string {
  const t = (body ?? '').replace(/<(style|script)[\s\S]*?<\/\1>/gi, ' ').replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;|&rsquo;/g, "'").replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

const PROMISE = /\b(I|we)\s*('ll|\s+will|\s+can|\s+promise|\s+guarantee)\b|\bpromise\b|\bby (monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|the end of)\b/i;
/** Sentences that read as a promise, newest first, at most 5. */
export function findCommitments(messages: ThreadMessage[]): Array<{ at: string; channel: string; direction: string; sentence: string }> {
  const out: Array<{ at: string; channel: string; direction: string; sentence: string }> = [];
  for (const m of messages) {
    for (const s of m.text.split(/(?<=[.!?])\s+/)) if (PROMISE.test(s) && s.length <= 300) out.push({ at: m.at, channel: m.channel, direction: m.direction, sentence: s.trim() });
  }
  return out.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 5);
}

const CHANNELS: Channel[] = ['email', 'sms', 'voice'];
export function consentOf(optOuts: Array<{ channel: string; source: string; at: string }>): ConsentState[] {
  return CHANNELS.map((channel) => {
    const hits = optOuts.filter((o) => o.channel.toLowerCase() === channel).sort((a, b) => b.at.localeCompare(a.at));
    return hits[0] ? { channel, state: 'opted_out', source: hits[0].source, since: hits[0].at } : { channel, state: 'no_opt_out_on_file', source: null, since: null };
  });
}

export const TOPICS: Array<{ id: string; label: string; pattern: RegExp; search: string }> = [
  { id: 'refund', label: 'a refund', pattern: /\brefund/i, search: 'refund' },
  { id: 'forgiveness', label: 'forgiving a balance', pattern: /\b(forgiv|write[- ]?off|waive)/i, search: 'forgive' },
  { id: 'extension', label: 'an extension', pattern: /\bextend|\bextension/i, search: 'extension' },
  { id: 'attendance', label: 'attendance or keeping a seat', pattern: /\b(keep attending|continue attending|attend(ance)?|your seat|stay in the (class|program|cohort))/i, search: 'attendance' },
  { id: 'guarantee', label: 'a guaranteed outcome (job, placement, salary)', pattern: /\bguarantee|\bjob offer|\bplacement\b|\bsalary/i, search: 'placement' },
  { id: 'discount', label: 'a price or a discount', pattern: /\bdiscount|\bcoupon|\bprice|\$\s?\d/i, search: 'price' },
];
export type PolicyFinding = { topic: string; label: string; state: 'covered'; policy: Pick<Citation, 'doc_key' | 'title' | 'version' | 'effective_on'> } | { topic: string; label: string; state: 'no_policy'; note: string };

export interface DraftCheck {
  recipients: number; level: 3 | 5; bulk_note: string | null;
  channel: Channel | null; opted_out: boolean; consent_note: string | null;
  policy: PolicyFinding[]; clear: boolean;
}
/** search: the current approved Knowledge for one topic word (knowledgeRules.retrieve), injected so this stays pure. */
export function checkDraft(input: { body: string; recipients: string; channel: Channel | null }, consent: ConsentState[], search: (q: string) => Citation[]): DraftCheck {
  const n = recipientCount(input.recipients);
  const policy: PolicyFinding[] = TOPICS.filter((t) => t.pattern.test(input.body)).map((t) => {
    const hit = search(t.search)[0];
    return hit ? { topic: t.id, label: t.label, state: 'covered' as const, policy: { doc_key: hit.doc_key, title: hit.title, version: hit.version, effective_on: hit.effective_on } }
      : { topic: t.id, label: t.label, state: 'no_policy' as const, note: `No approved policy covers ${t.label}; a person must decide before this is sent.` };
  });
  const c = input.channel ? consent.find((x) => x.channel === input.channel) : undefined;
  const optedOut = c?.state === 'opted_out';
  return {
    recipients: n, level: n > 1 ? 5 : 3, bulk_note: n > 1 ? `${n} recipients: anything to more than one person is level 5 and waits for the owner.` : null,
    channel: input.channel, opted_out: optedOut, consent_note: optedOut && c ? `Opted out of ${c.channel} (${c.source}, ${c.since?.slice(0, 10)}). Do not send on this channel.` : null,
    policy, clear: !optedOut && policy.every((p) => p.state === 'covered'),
  };
}
