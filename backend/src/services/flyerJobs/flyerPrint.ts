import { qrSvg } from '../synapseConnect/leadSourceService';
import { FLYER_PORTRAIT } from './flyerPortrait';
import type { CardRow } from './flyerJobTypes';

/**
 * The print file for a flyer job (FJ2): quarter-page flyers, four to a letter page with dashed cut lines, each with its
 * own QR to /ali?s=<code>. Same design and words as the round 1 file Ali approved and printed on 2026-12-30
 * (Colaberry-flyers-print-v3.pdf). Every card is printed once, then spares: about one for every three cards, starting
 * from card 1, rounded up to fill the last page (30 cards make 40 flyers on 10 pages, as in round 1).
 */
export const FLYERS_PER_PAGE = 4;

export function withSpares<T>(cards: readonly T[]): T[] {
  if (cards.length === 0) return [];
  const total = Math.ceil((cards.length + Math.floor(cards.length / 3)) / FLYERS_PER_PAGE) * FLYERS_PER_PAGE;
  return Array.from({ length: total }, (_v, i) => cards[i % cards.length]);
}

const escapeHtml = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
/** The small label in the corner: "J3F9A1C-07" from the source name, else the code. */
export const cornerLabel = (c: Pick<CardRow, 'source_name' | 'code'>): string => /^Flyer (\S+) - /.exec(c.source_name)?.[1] ?? c.code;

const CSS = `*{box-sizing:border-box}body{margin:0;font-family:"Segoe UI",Roboto,Arial,sans-serif;color:#1c2430}
.page{width:8.5in;height:11in;display:grid;grid-template-columns:1fr 1fr;grid-template-rows:1fr 1fr;position:relative;break-after:page;overflow:hidden}
.page:last-child{break-after:auto}
.page:before{content:"";position:absolute;left:0;right:0;top:50%;border-top:1px dashed #9aa5b4;z-index:2}
.page:after{content:"";position:absolute;top:0;bottom:0;left:50%;border-left:1px dashed #9aa5b4;z-index:2}
.card{display:flex;flex-direction:column;align-items:center;text-align:center;position:relative}
.band{width:100%;background:#0f2742;color:#fff;padding:.16in .2in .15in}
.band .k{font-size:8.5pt;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:#ffd166}
.band h2{margin:.05in 0 0;font-size:18pt;line-height:1.08}
.qr{width:2.35in;height:2.35in;margin:.13in 0 .06in}.qr svg{display:block;width:100%;height:100%}
.scan{font-size:10.5pt;font-weight:700;color:#0f2742;padding:0 .25in;line-height:1.25}
.price{margin-top:.07in;font-size:11.5pt;font-weight:800;color:#1a7f4b}
.who{margin-top:auto;display:flex;align-items:center;gap:.08in;padding:0 .2in .16in;width:100%;justify-content:center}
.av{width:.55in;height:.55in;border-radius:50%;object-fit:cover;flex:0 0 auto;border:2px solid #0f2742}
.who div{text-align:left;font-size:8pt;line-height:1.3;color:#5b6676}.who b{color:#1c2430;font-size:9pt}
.loc{position:absolute;right:.14in;bottom:.06in;font-size:6.5pt;color:#5b6676}`;

export async function flyerPrintHtml(cards: readonly CardRow[], baseUrl?: string): Promise<string> {
  const qr = new Map<string, string>();
  for (const c of cards) qr.set(c.code, await qrSvg(c.code, baseUrl));
  const card = (c: CardRow): string => `<div class="card" data-fit="${escapeHtml(cornerLabel(c))}">
<div class="band"><div class="k">For Dallas-area business owners</div><h2>What could AI do<br>for your business?</h2></div>
<div class="qr">${qr.get(c.code)}</div>
<div class="scan">Scan, tell me what you do,<br>and I'll show you what's possible.</div>
<div class="price">AI projects from $499/mo</div>
<div class="who"><img class="av" src="${FLYER_PORTRAIT}" alt="Ali Muwwakkil"><div><b>Ali Muwwakkil</b> · Colaberry Enterprise AI<br>Running in about 2 weeks · 3-month minimum<br>ali@colaberry.com · Serving the greater Dallas metroplex</div></div>
<div class="loc">${escapeHtml(cornerLabel(c))}</div></div>`;
  const all = withSpares(cards);
  const pages: string[] = [];
  for (let i = 0; i < all.length; i += FLYERS_PER_PAGE) pages.push(`<div class="page">${all.slice(i, i + FLYERS_PER_PAGE).map(card).join('')}</div>`);
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Flyers</title><style>${CSS}</style></head><body>${pages.join('\n')}</body></html>`;
}

/** 30 s limit, no network, and a refusal instead of cut-off text, all inside renderTicketPdf. */
export async function renderFlyerPdf(cards: readonly CardRow[], baseUrl?: string): Promise<Buffer> {
  const { renderTicketPdf } = await import('../ops/ticketPdf');
  return renderTicketPdf(await flyerPrintHtml(cards, baseUrl), {
    size: { width: '8.5in', height: '11in' }, refuseOverflow: '.card', maxPages: withSpares(cards).length / FLYERS_PER_PAGE,
  });
}
