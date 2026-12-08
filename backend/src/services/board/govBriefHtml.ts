/**
 * renderGovBriefHtml (GV3.1): a Brief model (govBriefs.ts) as ONE static page: no script, no external asset, inline CSS,
 * every text escaped. Server-side, so GV3.3's registerGovBriefRenderer can later print a phase Brief to PDF from it (this
 * file adds no PDF dependency). SYNAPSE draws the same model in VS Code through extension/govbriefpage.js.
 * Session CC-20261205-sch1. Pure: model in, HTML out.
 */
import type { AliBrief, ContractBrief, GovBriefModel, InternBrief, SharathBrief, WhoseTurn } from './govBriefs';

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (v: unknown): string => String(v ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

const COLOR = { blue: '#1f5fbf', amber: '#d97706', red: '#dc2626', green: '#16a34a', violet: '#7c3aed', slate: '#64748b', teal: '#0f766e' };
const TURN_COLOR: Record<WhoseTurn['who'], string> = { intern: COLOR.blue, sharath: COLOR.violet, ali: COLOR.amber, nobody: COLOR.green, unknown: COLOR.slate };

const CSS = `*{box-sizing:border-box}body{margin:0;background:#f4f6fa;color:#14243a;font:14px/1.45 -apple-system,Segoe UI,Roboto,Arial,sans-serif}
.w{max-width:980px;margin:0 auto;padding:24px}.k{font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:#64748b}
h1{font-size:26px;margin:4px 0 2px}.sub{color:#475569;margin-bottom:14px}
.hero{border:2px solid;border-radius:14px;padding:14px 18px;margin:10px 0 14px;background:#fff}.hero .lab{font-size:12px;color:#64748b;text-transform:uppercase}
.hero .big{font-size:20px;font-weight:700}.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin-bottom:14px}
.kpi{background:#fff;border-radius:10px;border-top:4px solid;padding:10px 12px}.kpi .l{font-size:12px;color:#64748b}.kpi .v{font-size:24px;font-weight:700}
.c{background:#fff;border-radius:12px;padding:12px 16px;margin-bottom:12px}h2{font-size:16px;margin:0 0 8px}
table{width:100%;border-collapse:collapse}td,th{text-align:left;padding:5px 6px;border-bottom:1px solid #e2e8f0;vertical-align:top;font-size:13px}
th{color:#64748b;font-weight:600}.pill{display:inline-block;padding:1px 8px;border-radius:999px;color:#fff;font-size:12px;font-weight:600}
.bar{height:18px;border-radius:4px;background:#1f5fbf}.none{color:#64748b}.warn{color:#b45309}.ft{color:#64748b;font-size:12px;margin-top:8px}
@media print{body{background:#fff}.w{padding:0}}`;

const pill = (text: string, color: string) => `<span class="pill" style="background:${color}">${esc(text)}</span>`;
const kpi = (label: string, value: string | number, color: string) => `<div class="kpi" style="border-top-color:${color}"><div class="l">${esc(label)}</div><div class="v" style="color:${color}">${esc(value)}</div></div>`;
const hero = (label: string, big: string, color: string) => `<div class="hero" style="border-color:${color}"><div class="lab">${esc(label)}</div><div class="big" style="color:${color}">${esc(big)}</div></div>`;
const daysColor = (d: number | null) => (d != null && d <= 5 ? COLOR.red : COLOR.blue);

function table(title: string, count: number, head: string[], rows: string[][], none: string): string {
  const more = count > rows.length ? `<div class="ft">and ${count - rows.length} more</div>` : '';
  const body = rows.length
    ? `<table><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr>${rows.map((r) => `<tr>${r.map((x) => `<td>${x}</td>`).join('')}</tr>`).join('')}</table>${more}`
    : `<div class="none">${esc(none)}</div>`;
  return `<div class="c"><h2>${esc(title)} (${count})</h2>${body}</div>`;
}

function intern(m: InternBrief): string {
  return [hero('The one thing to do next', m.nextThing ?? 'Nothing is waiting on you right now.', m.nextThing ? COLOR.blue : COLOR.green),
    `<div class="kpis">${kpi('My contracts', m.counts.contracts, COLOR.blue)}${kpi('My turn', m.counts.yourTurn, COLOR.amber)}${kpi('Due within 5 days', m.counts.priority, COLOR.red)}</div>`,
    table('My contracts', m.counts.contracts, ['Contract', 'Stage', 'Time left', 'Open needs', 'Whose turn', 'Next'], m.contracts.map((c) => [
      `<b>${esc(c.title)}</b><br><span class="none">${esc(c.agency ?? '')}</span>`, esc(c.stageLabel), `<span style="color:${daysColor(c.daysLeft)}">${esc(c.timeLeft)}</span>`,
      esc(c.openNeeds ?? '?'), pill(c.whoseTurn.label, TURN_COLOR[c.whoseTurn.who]), esc(c.next)]), 'No contracts are assigned to you right now.')].join('');
}

function sharath(m: SharathBrief): string {
  return [hero('The one thing to do next', m.nextThing ?? 'Nothing is waiting on you right now.', m.nextThing ? COLOR.violet : COLOR.green),
    `<div class="kpis">${kpi('Needs waiting', m.counts.needs, COLOR.amber)}${kpi('Packages to review', m.counts.packages, COLOR.violet)}${kpi('Filings this week', m.counts.filings, COLOR.red)}${kpi('Results to record', m.counts.results, COLOR.teal)}</div>`,
    ...m.problems.map((p) => `<div class="warn">${esc(p)}</div>`),
    table('Needs waiting on you, oldest first', m.counts.needs, ['Contract', 'Ask', 'Waiting since'], m.needs.map((n) => [esc(n.contract),
      esc(n.ask) + (n.fatal ? ` ${pill('blocks the package', COLOR.red)}` : ''), esc(n.waitingSinceCt ?? 'unknown')]), 'No needs are waiting on you.'),
    table('Packages to review', m.counts.packages, ['Contract', 'Documents', 'Ready since', 'Closes'], m.packages.map((p) => [esc(p.contract), esc(p.documents), esc(p.readySinceCt ?? ''), esc(p.closeDateCt ?? 'no date')]), 'No package has reached review.'),
    table('Filings due this week', m.counts.filings, ['Contract', 'Due', 'Status'], m.filings.map((f) => [esc(f.contract), esc(f.closeDateCt), esc(f.status.replace(/_/g, ' '))]), 'Nothing is due this week.'),
    table('Results to record', m.counts.results, ['Contract', 'Filed', 'Reference'], m.results.map((r) => [esc(r.contract), esc(r.submittedAtCt ?? ''), esc(r.externalRef ?? '')]), 'No filed contract is waiting on a result.'),
  ].join('');
}

const DECISION_LABEL: Record<AliBrief['decisions'][number]['kind'], string> = { bid_or_not: 'Bid or not', gold_gate: 'Gold gate', approval: 'Approval' };

function ali(m: AliBrief): string {
  const max = Math.max(1, ...m.pipeline.map((p) => p.count));
  const pipe = `<div class="c"><h2>Pipeline by stage (${m.counts.contracts})</h2><table>${m.pipeline.map((p) => `<tr><td style="width:160px">${esc(p.label)}</td>`
    + `<td><div class="bar" style="width:${Math.round((p.count / max) * 100)}%;min-width:${p.count ? 4 : 0}px"></div></td><td style="width:40px"><b>${p.count}</b></td></tr>`).join('')}</table></div>`;
  return [hero('The one thing to do next', m.nextThing ?? 'Nothing is waiting on you right now.', m.nextThing ? COLOR.amber : COLOR.green),
    `<div class="kpis">${kpi('Decisions waiting', m.counts.decisions, COLOR.amber)}${kpi('Recommended bids', m.counts.bids, COLOR.green)}${kpi('Live contracts', m.counts.contracts, COLOR.blue)}${kpi('Stuck over 3 days', m.counts.stuck, COLOR.red)}</div>`,
    table('Decisions waiting on you', m.counts.decisions, ['Kind', 'Contract', 'What', 'Time left'], m.decisions.map((d) => [pill(DECISION_LABEL[d.kind], COLOR.amber), esc(d.contract), esc(d.detail),
      d.daysLeft == null ? 'no date' : esc(d.daysLeft)]), 'No decision is waiting on you.'),
    table("Today's recommended bids", m.counts.bids, ['Bid', 'Band', 'Why', 'Time left'], m.bids.map((b) => [`<b>${esc(b.title)}</b><br><span class="none">${esc(b.agency ?? '')}</span>`,
      pill(b.label, b.band === 'recommended' ? COLOR.green : COLOR.slate), esc(b.reasons[0] ?? ''), esc(b.timeLeft)]), 'No vetted bid is waiting today.'),
    pipe,
    table('Stuck over 3 days', m.counts.stuck, ['Contract', 'Stage', 'Days without a move', 'Last move'], m.stuck.map((s) => [esc(s.contract), esc(s.stageLabel), `<b style="color:${COLOR.red}">${s.daysStuck}</b>`, esc(s.lastMoveCt)]), 'Nothing is stuck.'),
  ].join('');
}

function contract(m: ContractBrief): string {
  const col = TURN_COLOR[m.waitsOn.who];
  const tabs = m.tabs.length ? `<div class="c"><h2>Work tabs</h2>${m.tabs.map((t) => pill(`${t.label}: ${t.state}`, t.state === 'done' ? COLOR.green : t.state === 'open' ? COLOR.blue : COLOR.slate)).join(' ')}</div>` : '';
  return [hero(`Waiting on ${m.waitsOn.label}`, m.nextStep, col),
    `<div class="kpis">${kpi('Where it is', m.where, COLOR.violet)}${kpi('Time left', m.timeLeft, m.priority ? COLOR.red : COLOR.blue)}${kpi('Open needs', m.openNeeds ?? '?', COLOR.amber)}${kpi('Readiness', m.readiness ? `${m.readiness.pct}%` : '?', COLOR.teal)}</div>`,
    tabs, `<div class="c"><h2>Next steps</h2>${m.brief.nextSteps.length ? `<ol>${m.brief.nextSteps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>` : '<div class="none">None worked out right now.</div>'}</div>`,
  ].join('');
}

const TITLE: Record<GovBriefModel['kind'], string> = { intern: 'My gov contracts', sharath: "Sharath's gov Brief", ali: "Ali's gov Brief", contract: 'Gov contract Brief' };

/** The model as one static page (a complete HTML document). */
export function renderGovBriefHtml(model: GovBriefModel): string {
  const heading = model.kind === 'contract' ? model.title : model.kind === 'intern' ? `${model.person}: my gov contracts` : TITLE[model.kind];
  const kicker = model.kind === 'contract' ? `Gov contract · ${model.agency ?? 'agency unknown'}` : `Gov Brief · ${model.kind}`;
  const body = model.kind === 'intern' ? intern(model) : model.kind === 'sharath' ? sharath(model) : model.kind === 'ali' ? ali(model) : contract(model);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(heading)}</title><style>${CSS}</style></head><body><div class="w">`
    + `<div class="k">${esc(kicker)}</div><h1>${esc(heading)}</h1><div class="sub">Built ${esc(model.generatedAtCt)} from live data.</div>${body}`
    + `<div class="ft">Brief buttons build this page fresh on every press. Pricing and approval details never appear on an intern's page.</div></div></body></html>`;
}
