/**
 * The research and pilot options as readable text, for the customer file SYNAPSE's E-Intake tab reads
 * (Ali, 2026-12-22: "make sure all this data is also passed into the Synapse E-intake").
 *
 * Before this, the file wrote research as a generic key/value dump, so the dossier arrived as nested
 * "sections: profile: - text: source:" lines. Now it reads like the admin page's Research tab: summary,
 * at a glance, each dossier section with numbered sources, what to ask in the meeting, the source list,
 * and each pilot option with its hours. Any research key this does not know is still written out, so
 * nothing on the record is dropped. Pure; used only by enterpriseClientFileText.
 */

type Fact = { text?: unknown; source?: unknown };
type Dossier = {
  industry?: unknown; location?: unknown; generated_at?: unknown; dropped?: unknown; cost_usd?: unknown;
  sources?: unknown; sections?: Record<string, unknown>;
};
type Option = {
  title?: unknown; service?: unknown; what_it_does?: unknown; why_this_fits?: unknown; success_measure?: unknown; first_step?: unknown;
  roi?: { hours_low?: unknown; hours_high?: unknown; share_low?: unknown; share_high?: unknown } | null;
};

/** Same order and labels as the admin Research tab (ClientDossier.tsx) and the backend SECTIONS. */
export const SECTION_LABELS: Array<[string, string]> = [
  ['profile', 'Company profile'],
  ['customers_and_work', 'Customers and work'],
  ['how_they_work', 'How they work today'],
  ['industry_problem', 'The industry problem'],
  ['ai_in_industry', 'AI in their industry'],
  ['competitors', 'Peers and competitors'],
];

/** Keys rendered by name here; any other research key falls through to "Other research". */
const KNOWN = new Set(['summary', 'industry', 'size_signals', 'systems', 'open_questions', 'dossier', 'dossier_status']);

const s = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function sourceTag(source: unknown, index: Map<string, number>): string {
  const src = s(source);
  if (src === 'interview') return '[interview]';
  const n = index.get(src);
  return n ? `[${n}]` : src ? `[source: ${src}]` : '[no source]';
}

function factLines(facts: unknown, index: Map<string, number>): string {
  return list(facts).map((f) => {
    const fact = (f && typeof f === 'object' ? f : { text: f }) as Fact;
    return `- ${s(fact.text)} ${sourceTag(fact.source, index)}`;
  }).filter((l) => l.trim() !== '-').join('\n');
}

function dossierText(d: Dossier, when: (v: unknown) => string): string[] {
  const sources = list(d.sources).map(s).filter(Boolean);
  const index = new Map<string, number>();
  sources.forEach((u) => { if (!index.has(u)) index.set(u, index.size + 1); });
  const sections = d.sections || {};
  const total = Object.values(sections).reduce((n: number, f) => n + list(f).length, 0);
  const cost = num(d.cost_usd);
  const out: string[] = [
    `Public research: ${total} facts from ${sources.length} sources, researched ${when(d.generated_at) || 'at an unknown time'}` +
      `${num(d.dropped) ? `, ${d.dropped} dropped as unsourced` : ''}${cost !== null ? `, cost $${cost.toFixed(2)}` : ''}.`,
    'Each fact ends with [n] (the numbered source below) or [interview] (the client said it).',
  ];
  for (const [key, label] of SECTION_LABELS) {
    const lines = factLines(sections[key], index);
    if (lines) out.push(`\n### ${label}\n${lines}`);
  }
  return out;
}

function sourcesText(d: Dossier | null): string {
  const sources = d ? list(d.sources).map(s).filter(Boolean) : [];
  return [...new Set(sources)].map((u, n) => `${n + 1}. ${u}`).join('\n');
}

/** Why there is no dossier, and whether the sweep will try again (dossierBackfill). */
function missingDossierText(r: Record<string, unknown>): string {
  const st = (r.dossier_status && typeof r.dossier_status === 'object' ? r.dossier_status : null) as { reason?: unknown; message?: unknown; attempts?: unknown } | null;
  if (!st) return r.dossier === null ? 'Public research: the web search could not be done for this run.' : 'Public research: researched before the dossier existed.';
  const why = `${s(st.reason)}${s(st.message) ? `: ${s(st.message)}` : ''}`;
  if (st.reason === 'off') return `Public research: not done, the dossier is switched off (${why}).`;
  const tries = num(st.attempts) ?? 0;
  return tries >= 3 ? `Public research: GAVE UP after ${tries} tries (${why}).` : `Public research: not done yet (${why}); the sweep tries again (${tries} of 3 tries used).`;
}

/** "Research" section body: summary, at a glance, the dossier, then any other research key, in full. */
export function researchText(research: unknown, when: (v: unknown) => string, asText: (v: unknown) => string): string {
  if (!research || typeof research !== 'object') return s(research) || 'none';
  const r = research as Record<string, unknown>;
  const d = (r.dossier && typeof r.dossier === 'object' ? r.dossier : null) as Dossier | null;
  const glance = [
    ['Industry', s(d?.industry) || s(r.industry)], ['Location', s(d?.location)], ['Size', s(r.size_signals)],
    ['Systems they use', list(r.systems).map(s).filter(Boolean).join(', ')],
  ].filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`);
  const out: string[] = [s(r.summary) || '(no summary)'];
  if (glance.length) out.push('', ...glance);
  if (d) out.push('', ...dossierText(d, when));
  else out.push('', missingDossierText(r));
  const other = Object.fromEntries(Object.entries(r).filter(([k, v]) => !KNOWN.has(k) && v !== null && v !== undefined && !(Array.isArray(v) && !v.length)));
  if (Object.keys(other).length) out.push('\n### Other research', asText(other));
  return out.join('\n');
}

/** "Ask in the meeting": what the research could not confirm, plus the interview's open questions. */
export function askText(research: unknown): string {
  if (!research || typeof research !== 'object') return '';
  const r = research as Record<string, unknown>;
  const d = (r.dossier && typeof r.dossier === 'object' ? r.dossier : null) as Dossier | null;
  const index = new Map<string, number>();
  if (d) list(d.sources).map(s).filter(Boolean).forEach((u) => { if (!index.has(u)) index.set(u, index.size + 1); });
  const unknowns = d ? factLines(d.sections?.unknowns, index) : '';
  const open = list(r.open_questions).map(s).filter(Boolean).map((q) => `- ${q} [interview]`).join('\n');
  return [unknowns, open].filter(Boolean).join('\n');
}

export function researchSourcesText(research: unknown): string {
  if (!research || typeof research !== 'object') return '';
  const d = (research as Record<string, unknown>).dossier;
  return sourcesText(d && typeof d === 'object' ? (d as Dossier) : null);
}

/** Each pilot option written out: service, what it does, why it fits, success, first step, hours back. */
export function optionsText(options: unknown, hoursPerYear: number | null): string {
  const opts = list(options) as Option[];
  if (!opts.length) return 'none';
  return opts.map((o, n) => {
    const roi = o.roi || null;
    const lo = num(roi?.hours_low);
    const hi = num(roi?.hours_high);
    const hours = roi
      ? `${lo !== null && hi !== null ? `${lo.toLocaleString('en-US')} to ${hi.toLocaleString('en-US')} hours back a year` : 'no hours given'}` +
        `${num(roi.share_low) !== null ? `, ${roi.share_low} to ${roi.share_high}%${hoursPerYear ? ` of the ${hoursPerYear.toLocaleString('en-US')} hours spent today` : ''}` : ''}`
      : '';
    return [
      `### ${n + 1}. ${s(o.title) || '(untitled)'} [${s(o.service) || 'no service'}]${n === 0 ? ' (recommended)' : ''}`,
      `What it does: ${s(o.what_it_does) || 'not given'}`,
      `Why it fits: ${s(o.why_this_fits) || 'not given'}`,
      `Success looks like: ${s(o.success_measure) || 'not given'}`,
      `First step: ${s(o.first_step) || 'not given'}`,
      ...(hours ? [`Hours (internal): ${hours}`] : []),
    ].join('\n');
  }).join('\n\n');
}
