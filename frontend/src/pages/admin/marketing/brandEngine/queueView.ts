import type { QueueSlot } from '../../../../services/brandEngineApi';

/**
 * Pure display rules for the Brand engine approval page (BE2.2). No React, no network: unit tested in
 * __tests__/queueView.test.ts. Every time on the page is shown and entered in Central Time, the
 * program's zone (America/Chicago), whatever the phone's own zone is.
 */

export const ZONE = 'America/Chicago';

const PILL: Record<string, { text: string; tone: string }> = {
  open: { text: 'Open', tone: 'warn' },
  planned: { text: 'Planned', tone: 'muted' },
  drafted: { text: 'Needs approval', tone: 'info' },
  needs_media: { text: 'Needs media', tone: 'warn' },
  ready_for_review: { text: 'Needs approval', tone: 'info' },
  approved: { text: 'Approved', tone: 'ok' },
  scheduled: { text: 'Approved and queued', tone: 'ok' },
  published: { text: 'Published', tone: 'ok' },
  skipped: { text: 'Skipped', tone: 'muted' },
  missed: { text: 'Missed', tone: 'bad' },
};

/** The status pill. A post sent back by an edit or a move says so, so nobody assumes it is still approved. */
export function pillFor(slot: QueueSlot, sentBack: boolean): { text: string; tone: string } {
  if (sentBack && (slot.state === 'drafted' || slot.state === 'ready_for_review')) return { text: 'Needs approval again', tone: 'warn' };
  return PILL[slot.state] ?? { text: slot.state, tone: 'muted' };
}

const ACTIVE = new Set(['drafted', 'ready_for_review', 'approved', 'scheduled', 'needs_media']);

export interface Allowed { approve: boolean; edit: boolean; move: boolean; skip: boolean }
/** Which buttons work for this slot. The server is the real gate; this only avoids offering a dead button. */
export function allowedFor(slot: QueueSlot): Allowed {
  const hasPost = slot.item !== null;
  const live = ACTIVE.has(slot.state);
  return {
    approve: hasPost && live && slot.state !== 'scheduled',
    edit: hasPost && live,
    move: live || slot.state === 'open' || slot.state === 'planned',
    skip: slot.state !== 'skipped' && slot.state !== 'published',
  };
}

const label = (s: string) => s.replace(/_/g, ' ').replace(/\bai\b/gi, 'AI').replace(/^\w/, (c) => c.toUpperCase());
export const pillarLabel = label;
export const formatLabel = label;

/** "Thu 7:45 AM CT" */
export function centralWhen(iso: string): string {
  const d = new Date(iso);
  const day = new Intl.DateTimeFormat('en-US', { timeZone: ZONE, weekday: 'short' }).format(d);
  const time = new Intl.DateTimeFormat('en-US', { timeZone: ZONE, hour: 'numeric', minute: '2-digit' }).format(d);
  return `${day} ${time} CT`;
}

/** "Mon 14" for a YYYY-MM-DD local date (a calendar date, so no zone math). */
export function dayLabel(localDate: string): string {
  const [y, m, d] = localDate.split('-').map(Number);
  const wd = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short' }).format(new Date(Date.UTC(y, m - 1, d)));
  return `${wd} ${d}`;
}

/** The Central wall-clock date and time of an instant, for pre-filling the Move inputs. */
export function centralParts(iso: string): { date: string; time: string } {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date(iso));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return { date: `${get('year')}-${get('month')}-${get('day')}`, time: `${get('hour')}:${get('minute')}` };
}

/**
 * A Central wall-clock date and time as an ISO instant with its offset, or null when that wall-clock
 * time does not exist (the spring-forward hour). Tries CDT (-5) then CST (-6) and keeps the one whose
 * Central reading matches what was typed.
 */
export function centralToIso(date: string, time: string): string | null {
  const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const tm = /^(\d{2}):(\d{2})$/.exec(time);
  if (!dm || !tm) return null;
  const [y, mo, d, h, mi] = [Number(dm[1]), Number(dm[2]), Number(dm[3]), Number(tm[1]), Number(tm[2])];
  for (const offset of [5, 6]) {
    const at = new Date(Date.UTC(y, mo - 1, d, h + offset, mi));
    const back = centralParts(at.toISOString());
    if (back.date === date && back.time === time) return `${date}T${time}:00-0${offset}:00`;
  }
  return null;
}

/** The server's refusal text, or a plain fallback. Never the raw error object. */
export function errorText(err: unknown, fallback: string): string {
  const data = (err as { response?: { data?: { error?: unknown } } })?.response?.data;
  return typeof data?.error === 'string' && data.error ? data.error : fallback;
}

export function errorClass(err: unknown): string | null {
  const data = (err as { response?: { status?: number; data?: { error_class?: unknown } } })?.response;
  return typeof data?.data?.error_class === 'string' ? data.data.error_class : null;
}

export function statusOf(err: unknown): number | null {
  const s = (err as { response?: { status?: unknown } })?.response?.status;
  return typeof s === 'number' ? s : null;
}

/** Monday-start YYYY-MM-DD shifted by whole weeks. */
export function shiftWeek(weekStart: string, weeks: number): string {
  const [y, m, d] = weekStart.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + 7 * weeks)).toISOString().slice(0, 10);
}
