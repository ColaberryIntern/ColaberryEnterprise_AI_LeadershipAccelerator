import type { SectionNeed } from '../factory/govSharathSection';
import { MONEY, PRICING_HIDDEN } from './govProjectRecord';

/**
 * govNeedsSummary (GP5.2, CC-20261205-sch1; Ali: "Sharath's brief will be about the 'Needs Me' summed up in a way that can be
 * sent in an email"). PURE: every open need on every live (not retired) gov contract, grouped by contract, as ONE email-ready
 * page plus its plain-text twin.
 *
 * Source: the gov section's needs list (govSharathSection: collectProjectNeeds per live contract → needsForViewer with
 * includePricing false and canApprove false, for EVERYONE, Ali included, because this page is meant to be emailed), with each
 * need's age. No second reader.
 *
 * Order: contracts with a blocking need first, then by their oldest need; inside a contract, blocking needs first, then
 * oldest first. Email-ready: a single column, inline styles only, no <script>, no event attributes, no external CSS, no
 * class names a mail client would drop. Belt and braces on pricing: any text holding a money amount reads "[pricing hidden]".
 *
 * GP5b: a contract whose needs could not be read is never silently dropped: it gets a "Could not be read: <contract>" line
 * (page and text), and an empty list then does not claim "Nothing is waiting on anyone".
 */
export interface SummaryGroup { projectId: string; contract: string; needs: SectionNeed[] }
export interface NeedsSummary { html: string; text: string; contracts: number; needs: number }

export const NOTHING_WAITING = 'Nothing is waiting on anyone.';
export const NOTHING_READ = 'No open needs on the contracts that could be read.';
export const COULD_NOT_READ = 'Could not be read:';

const at = (n: SectionNeed): number => (n.waitingSince ? Date.parse(n.waitingSince) : Infinity);
const isBlocking = (n: SectionNeed): boolean => n.blocking === 'fatal';

/** PURE: the groups in order. */
export function groupNeeds(needs: readonly SectionNeed[]): SummaryGroup[] {
  const by = new Map<string, SummaryGroup>();
  for (const n of needs) {
    const g = by.get(n.projectId) ?? { projectId: n.projectId, contract: n.contract, needs: [] };
    g.needs.push(n);
    by.set(n.projectId, g);
  }
  const groups = [...by.values()];
  for (const g of groups) {
    g.needs.sort((a, b) => (Number(isBlocking(b)) - Number(isBlocking(a))) || (at(a) - at(b)) || a.key.localeCompare(b.key));
  }
  const oldest = (g: SummaryGroup) => Math.min(...g.needs.map(at));
  return groups.sort((a, b) => (Number(b.needs.some(isBlocking)) - Number(a.needs.some(isBlocking)))
    || (oldest(a) - oldest(b)) || a.contract.localeCompare(b.contract));
}

/** "waiting 3 days" / "waiting 1 day" / "waiting since today" / "waiting (age unknown)". */
export function ageText(n: SectionNeed): string {
  if (n.daysWaiting == null) return 'waiting (age unknown)';
  if (n.daysWaiting <= 0) return 'waiting since today';
  return `waiting ${n.daysWaiting} day${n.daysWaiting === 1 ? '' : 's'}`;
}

const clean = (s: string): string => (MONEY.test(String(s ?? '')) ? PRICING_HIDDEN : String(s ?? ''));
const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

const FONT = 'font-family:Arial,Helvetica,sans-serif;color:#1a2433';

/** PURE: the page and its text. `asOf` is the Central stamp shown at the top; `unreadable` = contracts whose needs failed. */
export function needsSummary(needs: readonly SectionNeed[], asOf: string, unreadable: readonly string[] = []): NeedsSummary {
  const groups = groupNeeds(needs);
  const total = groups.reduce((s, g) => s + g.needs.length, 0);
  const blocking = groups.reduce((s, g) => s + g.needs.filter(isBlocking).length, 0);
  const lead = total
    ? `${total} open need${total === 1 ? '' : 's'} on ${groups.length} contract${groups.length === 1 ? '' : 's'}${blocking ? `, ${blocking} blocking` : ''}.`
    : unreadable.length ? NOTHING_READ : NOTHING_WAITING;
  const html: string[] = [`<div style="${FONT};font-size:14px;line-height:1.5;max-width:640px">`,
    `<h2 style="${FONT};font-size:18px;margin:0 0 4px">Gov contracts: needs summary</h2>`,
    `<p style="margin:0 0 12px;color:#5b6b7f">As of ${esc(asOf)} (Central). ${esc(lead)}</p>`];
  const text: string[] = ['Gov contracts: needs summary', `As of ${asOf} (Central). ${lead}`, ''];
  for (const c of unreadable) {
    html.push(`<p style="margin:0 0 8px;color:#b42318"><b>${COULD_NOT_READ}</b> ${esc(clean(c))}</p>`);
    text.push(`${COULD_NOT_READ} ${clean(c)}`);
  }
  if (unreadable.length) text.push('');
  for (const g of groups) {
    html.push(`<h3 style="${FONT};font-size:15px;margin:16px 0 6px;border-bottom:1px solid #d9e1ea;padding-bottom:3px">${esc(clean(g.contract))}</h3>`);
    text.push(clean(g.contract));
    for (const n of g.needs) {
      const tag = isBlocking(n) ? 'BLOCKING' : 'open';
      const why = n.why ? clean(n.why) : '';
      html.push(`<p style="margin:0 0 8px"><b style="color:${isBlocking(n) ? '#b42318' : '#1a2433'}">${tag}</b> ${esc(clean(n.ask))}`
        + `<br><span style="color:#5b6b7f;font-size:12px">${esc(ageText(n))}${why ? ` · ${esc(why)}` : ''}</span></p>`);
      text.push(`- [${tag}] ${clean(n.ask)} (${ageText(n)})${why ? ` - ${why}` : ''}`);
    }
    text.push('');
  }
  html.push('</div>');
  return { html: html.join(''), text: text.join('\n').trim() + '\n', contracts: groups.length, needs: total };
}
