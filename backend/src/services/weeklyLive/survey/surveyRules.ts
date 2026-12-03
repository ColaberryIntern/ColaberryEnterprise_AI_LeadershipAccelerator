/**
 * Live class survey rules (WL5.6). Pure: no I/O, so every rule is unit tested on its own.
 *
 * The whole class answers one open question in 5 words or less. Answers are grouped by a lowercase
 * key so "Email Triage" and "email triage!" count as one, shown as a live word chart with no names,
 * and the top answers become a prompt Ali runs on screen. Nothing here ever carries who answered.
 */

export const SURVEY_LIMITS = { words: 5, chars: 60, shown: 12 } as const;

export type CleanResult = { ok: true; text: string; norm: string } | { ok: false; message: string };

const EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]+/;
const PHONE = /(?:\+?\d[\s().-]*){7,}/;
const LINK = /\bhttps?:\/\/|\bwww\.|\b[a-z0-9-]+\.(?:com|net|org|io|ai|co|us)\b/i;
/** A short classroom list, matched as whole words on the grouping key. Not exhaustive; Ali can lock the survey. */
const BLOCKED = ['fuck', 'fucking', 'shit', 'bitch', 'asshole', 'bastard', 'dick', 'cunt', 'piss', 'slut', 'whore', 'nigger', 'nigga', 'fag', 'faggot', 'retard'];

/** The grouping key: lowercase, punctuation dropped (inner apostrophes and hyphens kept), single spaces. */
export function normalize(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}'\-\s]/gu, ' ').replace(/(^|\s)['-]+|['-]+(\s|$)/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Validate one typed answer. The messages are shown to the attendee as written. */
export function cleanAnswer(raw: unknown): CleanResult {
  const text = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (!text) return { ok: false, message: 'Type a few words first.' };
  if (EMAIL.test(text) || PHONE.test(text) || LINK.test(text)) return { ok: false, message: 'Leave out emails, phone numbers and links.' };
  const norm = normalize(text);
  if (!norm) return { ok: false, message: 'Type a few words first.' };
  if (text.length > SURVEY_LIMITS.chars || norm.split(' ').length > SURVEY_LIMITS.words) return { ok: false, message: 'Keep it to 5 words or less.' };
  if (norm.split(' ').some((w) => BLOCKED.includes(w.replace(/['-]/g, '')))) return { ok: false, message: 'Please keep it classroom friendly.' };
  return { ok: true, text, norm };
}

export interface AnswerRow { norm: string; first_at: Date | string; updated_at: Date | string; changes: number }
export interface SurveyWord { text: string; count: number; order: number }
export interface SurveyKpis {
  answered: number; checkedIn: number; responseRate: number | null; perMinute: number | null;
  distinct: number; topShare: number | null; medianSeconds: number | null; changed: number;
}

const ms = (d: Date | string) => new Date(d).getTime();

/** Count per grouping key, biggest first; ties go to the answer seen first. `order` is first-seen rank (0 = first). */
export function groupAnswers(rows: AnswerRow[]): SurveyWord[] {
  const by = new Map<string, { count: number; first: number }>();
  for (const r of rows) {
    const g = by.get(r.norm);
    const t = ms(r.updated_at);
    if (g) { g.count += 1; g.first = Math.min(g.first, t); } else by.set(r.norm, { count: 1, first: t });
  }
  const firstSeen = [...by.entries()].sort((a, b) => a[1].first - b[1].first || a[0].localeCompare(b[0])).map(([k]) => k);
  return [...by.entries()]
    .map(([text, g]) => ({ text, count: g.count, order: firstSeen.indexOf(text) }))
    .sort((a, b) => b.count - a.count || a.order - b.order);
}

function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
const round1 = (n: number) => Math.round(n * 10) / 10;

/** The KPI strip. `openedAt` is when the survey first went on screen (null: unknown, so time-based KPIs are null). */
export function surveyKpis(rows: AnswerRow[], checkedIn: number, openedAt: Date | string | null, now: Date): SurveyKpis {
  const words = groupAnswers(rows);
  const answered = rows.length;
  const open = openedAt == null ? null : ms(openedAt);
  const minutes = open == null ? null : Math.max(1 / 60, (now.getTime() - open) / 60000);
  return {
    answered,
    checkedIn,
    responseRate: checkedIn > 0 ? round1(Math.min(100, (answered / checkedIn) * 100)) : null,
    perMinute: minutes == null ? null : round1(answered / minutes),
    distinct: words.length,
    topShare: answered ? round1((words[0].count / answered) * 100) : null,
    medianSeconds: open == null ? null : (() => { const m = median(rows.map((r) => Math.max(0, (ms(r.first_at) - open) / 1000))); return m == null ? null : Math.round(m); })(),
    changed: rows.filter((r) => r.changes > 0).length,
  };
}

/** The prompt Ali runs live. Built ONLY from the words passed in, which are exactly the ones on screen. */
export function buildPrompt(question: string, words: SurveyWord[], ask: string): string {
  if (!words.length) return '';
  const list = words.map((w) => `- ${w.text} (${w.count})`).join('\n');
  const task = ask.trim() || 'Group them into 3 themes, say which theme most people share, and suggest one small thing we could build together tonight with Claude to help with it.';
  return `Our live class was just asked: "${question.trim()}"\nHere are the answers on screen, with how many people gave each:\n${list}\n\nUsing only these answers: ${task} Keep it under 150 words and use plain language.`;
}
