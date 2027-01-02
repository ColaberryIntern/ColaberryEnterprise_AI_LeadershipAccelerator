/**
 * Date Night Picks - the HTML: the Monday email (table-based, inline styles, so it renders in Gmail and
 * Outlook) and the small page a vote link opens. Pure functions, no I/O.
 *
 * The vote link opens a CONFIRM page and only its button records the vote (a POST). Mail scanners and link
 * previewers fetch every link in a message with GET; if GET voted, a scanner would cast all three votes on
 * every option before anyone opened the email.
 */
import type { DateOption, Vote } from './datePicksLogic';
import type { WeekPicks } from './datePicksService';
import { prettyDay, prettyTime } from './sparkLogic';

export const esc = (s: unknown): string => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

const ICON: Record<string, string> = { movie: '🎬', massage: '💆', treat: '🍦', dinner: '🍽️', outdoor: '🌙', event: '🎶', other: '✨' };
export const VOTE_LABEL: Record<Vote, string> = { love: '❤ Love it', sure: '👍 Sure', no: '✕ Not this week' };
const FONT = "-apple-system,Segoe UI,Helvetica,Arial,sans-serif";

const money = (n: number): string => (n === 0 ? 'no cost' : `about $${n}`);

function optionRow(o: DateOption, link: (option: string, vote: Vote) => string): string {
  const btn = (v: Vote, bg: string, border: string) =>
    `<a href="${esc(link(o.id, v))}" style="display:inline-block;margin:0 6px 6px 0;padding:8px 14px;border-radius:18px;border:1px solid ${border};background:${bg};color:#1f2a37;font-size:14px;text-decoration:none">${VOTE_LABEL[v]}</a>`;
  return `<tr><td style="padding:0 0 12px 0">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid #e3e7ec;border-radius:10px;border-collapse:separate">
    <tr><td style="padding:14px 16px;font-family:${FONT}">
      <div style="font-size:16px;font-weight:700;color:#1f2a37">${ICON[o.kind] || '✨'} ${esc(prettyDay(o.date))}, ${esc(prettyTime(o.start))} · ${esc(o.title)}</div>
      <div style="font-size:13px;color:#5b6675;margin:4px 0 2px">${esc(o.venue)} · ${esc(money(o.costUsd))} for two · <a href="${esc(o.url)}" style="color:#8a4b5c">details</a></div>
      <div style="font-size:14px;color:#1f2a37;margin:6px 0 10px">${esc(o.why)}</div>
      ${btn('love', '#f6ecef', '#e2c6ce')}${btn('sure', '#fafafa', '#e3e7ec')}${btn('no', '#fafafa', '#e3e7ec')}
    </td></tr>
  </table>
</td></tr>`;
}

/** Subject and body of one person's Monday email. `link` builds that person's signed vote links. */
export function renderPicksEmail(p: WeekPicks, link: (option: string, vote: Vote) => string): { subject: string; html: string } {
  const subject = `Date Night Picks: week of ${prettyDay(p.week)}`;
  const html = `<!DOCTYPE html><html><body style="margin:0;padding:0;background:#fbfaf8">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#fbfaf8"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;width:100%">
  <tr><td style="background:#8a4b5c;border-radius:10px 10px 0 0;padding:16px 20px;font-family:${FONT};color:#ffffff">
    <div style="font-size:20px;font-weight:800">💘 Date Night Picks</div>
    <div style="font-size:14px;opacity:.9;margin-top:4px">Week of ${esc(prettyDay(p.week))} · ${p.options.length} real options, one tap each</div>
  </td></tr>
  <tr><td style="background:#ffffff;padding:18px 20px 8px;border:1px solid #e3e7ec;border-top:0;border-radius:0 0 10px 10px">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
      ${p.options.map((o) => optionRow(o, link)).join('\n')}
      <tr><td style="padding:4px 0 12px;font-family:${FONT};font-size:12.5px;color:#5b6675">
        Trial run: only you are getting these for now, and nothing goes on the calendar. Showtimes and hours come from each place's own page; tap "details" to check before you go.
      </td></tr>
    </table>
  </td></tr>
</table>
</td></tr></table></body></html>`;
  return { subject, html };
}

function page(title: string, body: string): string {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title></head>
<body style="margin:0;background:#fbfaf8;font-family:${FONT};color:#1f2a37"><div style="max-width:460px;margin:48px auto;padding:24px;background:#fff;border:1px solid #e3e7ec;border-radius:12px;text-align:center">${body}</div></body></html>`;
}

/** The page a vote link opens: what is being voted on, and one button that records it. */
export function renderConfirmPage(o: DateOption, vote: Vote, token: string): string {
  return page('Confirm your vote', `<div style="font-size:15px;color:#5b6675">${esc(prettyDay(o.date))}, ${esc(prettyTime(o.start))}</div>
<div style="font-size:20px;font-weight:700;margin:6px 0 18px">${esc(o.title)}</div>
<form method="post" action="/api/spark/date-vote?t=${encodeURIComponent(token)}">
<button type="submit" style="font-size:17px;padding:12px 22px;border-radius:22px;border:1px solid #e2c6ce;background:#f6ecef;cursor:pointer">${VOTE_LABEL[vote]}</button>
</form>`);
}

export function renderDonePage(o: DateOption, vote: Vote): string {
  return page('Vote saved', `<div style="font-size:34px">${vote === 'no' ? '👌' : '💘'}</div>
<div style="font-size:18px;font-weight:700;margin:8px 0">Saved: ${VOTE_LABEL[vote]}</div>
<div style="font-size:15px;color:#5b6675">${esc(o.title)}, ${esc(prettyDay(o.date))}. Changed your mind? Tap a different button in the email.</div>`);
}

export function renderErrorPage(message: string): string {
  return page('Link not valid', `<div style="font-size:18px;font-weight:700;margin-bottom:8px">That link does not work</div><div style="font-size:15px;color:#5b6675">${esc(message)}</div>`);
}
