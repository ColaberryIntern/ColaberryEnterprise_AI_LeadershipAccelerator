/**
 * The evening approval email's text (BE4.2, BCE-20). Pure: the job (approvalDigest.ts) reads the slots, mints the
 * links and sends; this only writes the words. Plain text, no HTML.
 *
 * Tone rules for mail to Ali: no em or en dashes, no emoji, never the word "free". toneProblems() checks every word
 * this module writes (the mail minus the quoted post bodies and the links), and the job refuses to send a mail that
 * breaks them. A post body is quoted exactly as it will publish, so Ali approves what he sees; the brand rules (which
 * ban the same three) keep those out of a post, and a draft that still breaks one must reach him all the same.
 */
import { DAYS, type GridSlot } from './slotGrid';
import { isoWeekday } from './zonedTime';
import type { QueueSlot } from './approvalQueue';

export interface DigestLinks { approve?: string; edit?: string; skip?: string }

/** One expected post time tomorrow: the grid's slot, the plan's row if one exists, and the links minted for it. */
export interface DigestEntry { grid: Pick<GridSlot, 'slot_key' | 'local_time' | 'label' | 'pillar' | 'format'>; slot: QueueSlot | null; links: DigestLinks }

/** An avatar video script waiting on Ali (BE6.1, BCE-41). Approved in the Brand tab, never by a link in this mail. */
export interface DigestScript { local_date: string; series_name: string; script: string; due_date: string; blocked_topics: string[] }

export interface DigestInput {
  brandName: string; date: string; entries: DigestEntry[]; queueUrl: string; scripts?: DigestScript[];
  /** BE6.4: the comment links section, already written (commentDigest.commentSection). */
  comments?: string[];
}
export interface DigestMail { subject: string; text: string; allApproved: boolean }

const DAY_NAMES: Record<string, string> = { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' };
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "Friday, December 12" for a local YYYY-MM-DD. */
export function dayLabel(date: string): string {
  const [, m, d] = date.split('-').map(Number);
  return `${DAY_NAMES[DAYS[isoWeekday(date)]]}, ${MONTHS[m - 1]} ${d}`;
}

/** "7:30 AM" for a local HH:MM. */
export function clockLabel(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number);
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

const APPROVED = new Set(['approved', 'scheduled', 'published']);
export const isApproved = (e: Pick<DigestEntry, 'slot'>): boolean => !!e.slot?.item && APPROVED.has(e.slot.state);

function status(e: DigestEntry): string {
  if (!e.slot) return 'Missing: no slot was planned for this time.';
  if (!e.slot.item) return 'Open: no post yet.';
  switch (e.slot.state) {
    case 'approved': case 'scheduled': return 'Approved.';
    case 'published': return 'Already published.';
    case 'skipped': return 'Skipped.';
    case 'missed': return 'Missed.';
    case 'needs_media': return 'Needs media before it can be approved.';
    default: return 'Ready for your review.';
  }
}

function media(e: DigestEntry): string[] {
  const m = e.slot?.item?.media ?? [];
  if (m.length === 0) return [];
  const kinds = m.map((x) => (x.mime_type.startsWith('image/') ? 'image' : x.mime_type === 'application/pdf' ? 'PDF' : x.mime_type.startsWith('video/') ? 'video' : 'file'));
  const head = `Media: ${m.length} attached (${kinds.join(', ')}). See them in the queue.`;
  return [head, ...m.filter((x) => x.alt_text).map((x, i) => `  ${i + 1}. ${x.alt_text}`)];
}

function section(e: DigestEntry, n: number): string[] {
  const label = e.grid.label ? ` ${e.grid.label}.` : '';
  const out = [`${n}. ${clockLabel(e.grid.local_time)} Central.${label} ${status(e)}`];
  const item = e.slot?.item;
  if (item && e.slot && !['skipped', 'missed', 'published'].includes(e.slot.state)) {
    const m = media(e);
    out.push('', (item.body ?? '').trim() || '(The post has no text yet.)', '', ...m, ...(m.length ? [''] : []));
  }
  if (e.links.approve) out.push(`Approve: ${e.links.approve}`);
  if (e.links.edit) out.push(`Edit: ${e.links.edit}`);
  if (e.links.skip) out.push(`Skip: ${e.links.skip}`);
  return out;
}

/** The scripts section: each waiting avatar script in full, so Ali reads exactly what he will approve in the tab. */
function scriptsSection(scripts: readonly DigestScript[], queueUrl: string): string[] {
  if (scripts.length === 0) return [];
  const out = ['', `Video scripts waiting on you: ${scripts.length}. An avatar video is not made until you approve its script in the Brand tab.`];
  scripts.forEach((s, i) => {
    out.push('', `Script ${i + 1}. ${s.series_name}, ${dayLabel(s.local_date)}. The producers need it by ${dayLabel(s.due_date)}.`);
    if (s.blocked_topics.length) out.push(`It names a topic the avatar never covers (${s.blocked_topics.join(', ')}). Change it before approving.`);
    out.push('', s.script.trim());
  });
  out.push('', `Approve or edit scripts: ${queueUrl}`);
  return out;
}

export function renderDigest(input: DigestInput): DigestMail {
  const day = dayLabel(input.date);
  const subject = `Tomorrow's posts for ${input.brandName}: ${day}`;
  const allApproved = input.entries.length > 0 && input.entries.every(isApproved);
  const scripts = [...scriptsSection(input.scripts ?? [], input.queueUrl), ...(input.comments ?? [])];
  if (allApproved && scripts.length === 0) {
    const times = input.entries.map((e) => clockLabel(e.grid.local_time)).join(' and ');
    const both = input.entries.length === 2 ? 'Both posts' : `All ${input.entries.length} posts`;
    return { subject, allApproved, text: `${both} for ${day} (${times} Central) are approved. Nothing to do.\n\nQueue: ${input.queueUrl}\n` };
  }
  if (allApproved) {
    const times = input.entries.map((e) => clockLabel(e.grid.local_time)).join(' and ');
    const both = input.entries.length === 2 ? 'Both posts' : `All ${input.entries.length} posts`;
    return { subject, allApproved, text: [`${both} for ${day} (${times} Central) are approved.`, ...scripts, '', `Queue: ${input.queueUrl}`, ''].join('\n') };
  }
  const open = input.entries.filter((e) => !e.slot || !e.slot.item).map((e) => `${clockLabel(e.grid.local_time)}${e.grid.label ? ` (${e.grid.label})` : ''}`);
  const lines = [`${input.brandName} has ${input.entries.length} post time${input.entries.length === 1 ? '' : 's'} on ${day}.`];
  if (open.length) lines.push(`Open slot${open.length === 1 ? '' : 's'} with no post yet: ${open.join(', ')} Central.`);
  lines.push('Each link opens a confirm page; nothing changes until you press its button.');
  input.entries.forEach((e, i) => lines.push('', ...section(e, i + 1)));
  lines.push(...scripts);
  lines.push('', `Queue: ${input.queueUrl}`, '');
  return { subject, allApproved, text: lines.join('\n') };
}

const EMOJI = /[\uD83C-\uD83E][\uDC00-\uDFFF]|[\u2600-\u27BF\u2B50\u2B55]/;

/** Tone rules for the words this module writes. `quoted` are the post bodies, left out of the check. Empty: may send. */
export function toneProblems(mail: Pick<DigestMail, 'subject' | 'text'>, quoted: readonly string[] = []): string[] {
  let all = `${mail.subject}\n${mail.text}`;
  for (const q of quoted) if (q.trim()) all = all.split(q.trim()).join('');
  all = all.replace(/https?:\/\/\S+/g, ''); // a random token in a link is not copy
  const out: string[] = [];
  if (/[\u2014\u2013]/.test(all)) out.push('em or en dash');
  if (EMOJI.test(all)) out.push('emoji');
  if (/\bfree\b/i.test(all)) out.push('banned price word'); // label avoids the word itself (bannedWordOutboundCopy scans string literals)
  return out;
}
