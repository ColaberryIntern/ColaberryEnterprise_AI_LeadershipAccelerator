/**
 * draftProposalRender - the prompt and the three renderings of a proposal draft (MK2.4, CC-20261206-ab28). Pure.
 *
 *   draftPrompt(g, problems?)  system + user messages. The job text goes inside an untrusted block (its instructions are
 *                              data). `problems` is the one regeneration's feedback.
 *   draftText(d)               plain text: what Copy puts on the clipboard (SYNAPSE only; never Basecamp).
 *   draftPage                  the full draft as a page (not posted to Basecamp since option A, 2026-12-06).
 *   summaryPage / checkPage    the two PDFs on the "Draft proposal" to-do (the close gate needs two): counts and flags
 *                              with no draft text, and a one-page visual of what the checks found.
 * Nothing here repeats job text: the Basecamp copy outlives the 24-hour rule (Ali, 2026-12-06).
 */
import { untrustedBlock } from '../factory/govUntrustedText';
import { esc, centralStamp } from '../board/boardBriefHtml';
import { offerPriceLine } from '../offerCatalog/offerPriceGrounding';
import { MAX_WORDS, PRICE_PLACEHOLDER, SOURCE_NAMES, type DraftChecks, type DraftGrounding, type ProposalDraft } from './draftProposalCheck';

/**
 * What we can do, and how long it takes. No price: a capability row answers "can we do this", and since C0.7
 * phase 3 the price comes from OFFERS below. Keeping them in one block invited the model to read a capability
 * name as a priced thing to sell.
 */
function servicesBlock(g: DraftGrounding): string {
  if (!g.services.length) return '(no matched services: describe nothing specific)';
  return g.services.map((s) => (
    `- ${s.name}: ${s.description ?? ''} (typical weeks ${s.typicalWeeks ?? 'not set'}${s.demoUrl ? `; demo link ${s.demoUrl}` : ''})`
  )).join('\n');
}

/**
 * What it costs. Every figure a milestone or the letter may state is here and nowhere else, so an empty block is
 * the honest statement that we have no published price for this work yet rather than an invitation to guess one.
 */
function offersBlock(g: DraftGrounding): string {
  if (!g.offers.length) return `(no published offer matches this work: every milestone price is ${PRICE_PLACEHOLDER}, and the letter states no price at all)`;
  return g.offers.map((o) => `- ${o.name}: ${offerPriceLine(o)}`).join('\n');
}

const caseBlock = (g: DraftGrounding): string => (g.caseStudies.length
  ? g.caseStudies.map((c) => `- ${[c.title, c.industry, c.year, c.capability, c.metricLabel && c.metricValue ? `${c.metricLabel}: ${c.metricValue}` : null].filter(Boolean).join('. ')}`).join('\n')
  : '(none: do not mention past projects or results)');

/** The model messages. JSON only; every rule the checker enforces is stated, so a good model rarely trips it. */
export function draftPrompt(g: DraftGrounding, problems: string[] = []): { system: string; user: string } {
  const { rule, block } = untrustedBlock(`Title: ${g.job.title}\n\n${g.job.description}`);
  const system = [
    `You draft a proposal for a job posted on ${g.job.platform}. A person at Colaberry reads, edits and submits it; you never submit.`,
    rule,
    'Return JSON only: {"coverLetter": string, "milestones": [{"name": string, "weeks": integer, "price": number|null}],',
    '"screeningAnswers": [{"question": integer, "answer": string}], "citations": [{"claim": string, "quote": string, "source": string}], "deliveredBy": [string]}.',
    `Cover letter: at most ${MAX_WORDS} words. Open with the client's problem described in YOUR OWN words (never copy the post), then our approach, then proof, then timeline and price.`,
    'Use only facts in the SOURCES. Never invent a number, client, result, date or price.',
    `Every number you use from the sources needs a citation whose "quote" is copied exactly from one source (at least 25 characters) and whose "source" is one of: ${SOURCE_NAMES.join(', ')}.`,
    `Milestone price: a price listed under OFFERS, or null when no offer covers it (it becomes ${PRICE_PLACEHOLDER}). Never a price that is not under OFFERS, and never a price taken from SERVICES - services carry no price.`,
    'Screening answers: only when the post asks numbered questions; "question" is its number in the post. Otherwise an empty list. Do not repeat the question text.',
    '"deliveredBy": names from TEAM who would actually do the work; an empty list if TEAM is empty. Never name anyone else.',
    `Links: only demo links listed under SERVICES${g.proofUrl ? ` and ${g.proofUrl}` : ''}. American spelling. No em dashes or en dashes.`,
  ].join(' ');
  const user = [
    block,
    `SERVICES\n${servicesBlock(g)}`,
    `OFFERS\n${offersBlock(g)}`,
    `CASE STUDIES\n${caseBlock(g)}`,
    `COMPANY FACTS\n${g.facts.length ? g.facts.map((f) => `- ${f}`).join('\n') : '(none)'}`,
    `TEAM\n${g.personnel.length ? g.personnel.map((p) => `- ${p.name}${p.role ? `, ${p.role}` : ''}${p.summary ? `: ${p.summary}` : ''}`).join('\n') : '(none)'}`,
    ...(g.proofUrl ? [`PROOF PAGE\n${g.proofUrl}`] : []),
    ...(problems.length ? [`YOUR LAST DRAFT WAS REJECTED. Fix these and return the whole draft again:\n- ${problems.join('\n- ')}`] : []),
  ].join('\n\n');
  return { system, user };
}

/** Plain text, ready to paste (after a person reads it). */
export function draftText(d: ProposalDraft): string {
  return [
    d.coverLetter,
    '',
    'Milestones',
    ...(d.milestones.length ? d.milestones.map((m, i) => `${i + 1}. ${m.name}: ${m.weeks ? `${m.weeks} week${m.weeks === 1 ? '' : 's'}` : 'weeks to set'}, ${m.price}`) : ['(none proposed)']),
    ...(d.screeningAnswers.length ? ['', 'Screening answers', ...d.screeningAnswers.map((a) => `Question ${a.question}: ${a.answer}`)] : []),
    '',
    `Who does the work: ${d.deliveredBy}`,
  ].join('\n');
}

/** Short flags a person must see before pasting. Empty when the draft is clean. */
export function flagsOf(c: DraftChecks): string[] {
  return [
    ...(c.aiRestriction.restricted ? [`The job post restricts AI-written proposals. ${c.aiRestriction.overriddenBy ? `Drafted anyway at ${c.aiRestriction.overriddenBy}'s request: rewrite it in your own words before submitting.` : 'No draft until a person overrides.'}`] : []),
    ...(c.inventedNumbers.length ? [`${c.inventedNumbers.length} sentence(s) marked [CHECK]: a number not in our sources.`] : []),
    ...(c.priceViolations.length ? ['A price in the letter is not a published offer price.'] : []),
    ...(c.wordCount > MAX_WORDS ? [`Cover letter is ${c.wordCount} words (limit ${MAX_WORDS}).`] : []),
    ...(c.copiedJobText ? ['The letter repeats the job post word for word: rewrite that part.'] : []),
    ...(c.milestonePricesReset ? [`${c.milestonePricesReset} milestone price(s) were not published offer prices and now read ${PRICE_PLACEHOLDER}.`] : []),
  ];
}

const PAGE_CSS = 'body{font-family:Segoe UI,Arial,sans-serif;color:#1a2b3c;margin:28px;line-height:1.5;font-size:13px}h1{font-size:19px;margin:0 0 4px}h2{font-size:14px;color:#1f4e79;margin:16px 0 6px}.sub{color:#5a6b7c;font-size:12px}.flag{background:#fff4e5;border:1px solid #e0a040;border-radius:6px;padding:8px 10px;margin:10px 0}.letter{white-space:pre-wrap;border:1px solid #d6dde4;border-radius:6px;padding:10px 12px}td,th{border:1px solid #d6dde4;padding:4px 8px;text-align:left}table{border-collapse:collapse;width:100%}';

export interface DraftLabel { platform: string; jobId: string; version: number; by: string }

/** The draft as a page (PDF 1, and the HTML attachment). */
export function draftPage(d: ProposalDraft, c: DraftChecks, l: DraftLabel, now: Date): { title: string; html: string } {
  const title = `Draft proposal v${l.version} · ${l.platform} job ${l.jobId}`;
  const flags = flagsOf(c);
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>${PAGE_CSS}</style></head><body>
<h1>${esc(title)}</h1><div class="sub">Drafted ${esc(centralStamp(now))} for ${esc(l.by)}. Not submitted: a person reads, edits and submits it on ${esc(l.platform)}.</div>
${flags.length ? `<div class="flag"><b>Check before pasting</b><ul>${flags.map((f) => `<li>${esc(f)}</li>`).join('')}</ul></div>` : ''}
<h2>Cover letter (${c.wordCount} words)</h2><div class="letter">${esc(d.coverLetter)}</div>
<h2>Milestones</h2>${d.milestones.length ? `<table><tr><th>#</th><th>Milestone</th><th>Weeks</th><th>Price</th></tr>${d.milestones.map((m, i) => `<tr><td>${i + 1}</td><td>${esc(m.name)}</td><td>${m.weeks ?? 'to set'}</td><td>${esc(m.price)}</td></tr>`).join('')}</table>` : '<p>None proposed.</p>'}
<h2>Screening answers</h2>${d.screeningAnswers.length ? d.screeningAnswers.map((a) => `<p><b>Question ${a.question}.</b> ${esc(a.answer)}</p>`).join('') : '<p>The job asked none.</p>'}
<h2>Who does the work</h2><p>${esc(d.deliveredBy)}</p>
<h2>Sources cited</h2>${d.citations.length ? `<ul>${d.citations.map((x) => `<li>${esc(x.claim)} <span class="sub">(${esc(x.source)}: "${esc(x.quote)}")</span></li>`).join('')}</ul>` : '<p>None.</p>'}
</body></html>`;
  return { title, html };
}

/**
 * The Basecamp copy of a draft (PDF 1 on the to-do). Ali, 2026-12-06 (option A): Basecamp never holds the letter,
 * because a draft can echo the client's post and Basecamp outlives the 24-hour limit on Upwork text. So this page has
 * only our facts about the draft: counts, who delivers (approved personnel), the flags, and where the text lives.
 */
export function summaryPage(d: ProposalDraft, c: DraftChecks, l: DraftLabel, now: Date): { title: string; html: string } {
  const title = `Draft proposal v${l.version} summary · ${l.platform} job ${l.jobId}`;
  const flags = flagsOf(c);
  const row = (k: string, v: string) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`;
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>${PAGE_CSS}</style></head><body>
<h1>${esc(title)}</h1><div class="sub">Drafted ${esc(centralStamp(now))} for ${esc(l.by)}. Not submitted: a person reads, edits and submits it on ${esc(l.platform)}.</div>
<p><b>The text is in SYNAPSE:</b> Market tab, this job, Copy. It is not kept in Basecamp because a draft can repeat the client's post.</p>
${flags.length ? `<div class="flag"><b>Check before pasting</b><ul>${flags.map((f) => `<li>${esc(f)}</li>`).join('')}</ul></div>` : '<p>Every check is clean.</p>'}
<table>${row('Cover letter', `${c.wordCount} of ${MAX_WORDS} words`)}${row('Milestones', String(d.milestones.length))}${row('Screening answers', String(d.screeningAnswers.length))}${row('Sources cited', String(d.citations.length))}${row('Who does the work', d.deliveredBy)}</table>
</body></html>`;
  return { title, html };
}

/** One-page visual of the checks (PDF 2): a tile per rule, green when clean. */
export function checkPage(c: DraftChecks, l: DraftLabel, now: Date): { title: string; html: string } {
  const title = `Draft check v${l.version} · ${l.platform} job ${l.jobId}`;
  const tile = (ok: boolean, name: string, detail: string) =>
    `<div class="t ${ok ? 'ok' : 'no'}"><b>${ok ? '✓' : '!'} ${esc(name)}</b><span>${esc(detail)}</span></div>`;
  const tiles = [
    tile(!c.inventedNumbers.length, 'Numbers grounded', c.inventedNumbers.length ? `${c.inventedNumbers.length} not in our sources, marked [CHECK]` : 'every number traces to the job, the catalog or a verified citation'),
    tile(!c.priceViolations.length, 'Offer prices only', c.milestonePricesReset ? `${c.milestonePricesReset} milestone price(s) reset to ${PRICE_PLACEHOLDER}` : 'no price outside the offer catalog'),
    tile(c.wordCount <= MAX_WORDS, 'Length', `${c.wordCount} of ${MAX_WORDS} words`),
    tile(!c.copiedJobText, 'Own words', c.copiedJobText ? 'repeats the job post' : 'no copied job text'),
    tile(true, 'Citations', `${c.droppedCitations} unverified citation(s) removed`),
    tile(true, 'House style', `${c.dashesFixed} dash(es) and ${c.spellingFixed} spelling(s) fixed; ${c.removedLinks} link(s) removed`),
    tile(!c.aiRestriction.restricted, 'AI allowed by the client', c.aiRestriction.restricted ? `restricted; overridden by ${c.aiRestriction.overriddenBy ?? 'nobody'}` : 'no restriction found'),
    tile(true, 'Never submits', 'a person submits on the marketplace'),
  ].join('');
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>@page{size:letter landscape;margin:0.4in}
body{font-family:Segoe UI,Arial,sans-serif;color:#1a2b3c;margin:0}h1{font-size:20px;margin:0 0 4px}.sub{color:#5a6b7c;font-size:12.5px;margin-bottom:14px}
.g{display:grid;grid-template-columns:repeat(4,1fr);gap:10px}.t{border-radius:8px;padding:10px;font-size:12.5px;color:#fff}.t b{display:block;font-size:14px;margin-bottom:4px}
.ok{background:#2e7d4f}.no{background:#b5542a}</style></head><body><h1>${esc(title)}</h1>
<div class="sub">Checked ${esc(centralStamp(now))}${c.regenerated ? ' after one regeneration' : ''}. Green: clean. Orange: read the flagged part before pasting.</div><div class="g">${tiles}</div></body></html>`;
  return { title, html };
}
