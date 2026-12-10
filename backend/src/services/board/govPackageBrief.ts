import { briefDocument, esc, type BriefRender } from './boardBriefHtml';
import type { BcFeed } from './govBcFeed';
import type { GovProjectRecord } from './govProjectRecord';
import { centralTime } from './govWorkTabs';

/**
 * govPackageBrief (GP5.3, CC-20261205-sch1; Ali: "Ali brief should be something that includes all of the files and the final
 * submission package. We can gray out the pieces that hadn't been created yet"). PURE: one contract's PACKAGE BRIEF from
 * GP2's govProjectRecord (the one aggregation), as ONE self-contained page. The same page is what the card's Brief opens
 * and what Post Brief puts on the contract's Basecamp to-do, so it is always built from the TEAM view of the record
 * (includePricing false: no price document, no pricing gap, no dollar amount), because interns read that to-do.
 *
 * Rows = the final submission package in submission order. The order comes from, first match wins:
 *   1. the blueprint's `section_order` rule (gov_proposal_blueprints, latest version): its named sections in that order,
 *      each matched to a document by title or key; a named section with no document is a greyed "Not created yet" row;
 *      documents the blueprint does not name follow in their own order;
 *   2. the requirements order: documents by the first position of their requirement ids in the qualification's
 *      requirements list (documents with none follow, in their own order);
 *   3. the Package step's document list (gov_proposal_documents.order_index, the record's own order).
 * A done item (status 'accepted') is full color and links to the contract's portal page; an item with no version yet is
 * greyed (opacity .45, "Not created yet") and lists the open gaps blocking it.
 */
export interface PackageOrderHints {
  /** The blueprint's section_order, split into names (null or empty: no blueprint order). */
  sectionOrder: string[] | null;
  /** Requirement ids in the qualification's own order. */
  requirementOrder: string[];
  /** Each document's requirement ids (doc key → ids). */
  docRequirements: Map<string, string[]>;
}
export type OrderSource = 'blueprint' | 'requirements' | 'documents';
export interface PackageItem {
  key: string; title: string; status: string; done: boolean; created: boolean;
  version: number | null; versionAt: string | null; link: string | null; blockingGaps: string[];
}
export interface PackageModel {
  projectId: string; title: string; dueOn: string | null; ready: number; total: number; orderSource: OrderSource;
  items: PackageItem[]; files: Array<{ name: string; size: number; kind: string }>; basecamp: BcFeed;
  /** GP4: the record's progress flags (absent = unknown). */
  progress?: { noUpdateSince: string | null; updatesPaused: boolean };
}

const norm = (s: string): string => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** A blueprint section_order value as names: split on commas, semicolons, new lines, "then" and list numbering. */
export function splitSectionOrder(value: string | null | undefined): string[] {
  if (!value) return [];
  return String(value).split(/(?:[,;\n→]|-*>)+|\bthen\b|(?:^|\s)\(?\d{1,2}[.)]\s+/i)
    .map((s) => s.replace(/^\s*(?:and|&)\s+/i, '').replace(/\(?\d{1,2}[.)]\s*$/, '').trim()).filter((s) => norm(s).length > 1);
}

type Doc = GovProjectRecord['documents'][number];

/** The documents (and blueprint-named sections with no document) in submission order, and where that order came from. */
export function packageOrder(docs: readonly Doc[], hints: PackageOrderHints): { order: Array<Doc | { missing: string }>; source: OrderSource } {
  const names = (hints.sectionOrder ?? []).filter((n) => norm(n));
  if (names.length) {
    const used = new Set<string>();
    const out: Array<Doc | { missing: string }> = [];
    for (const name of names) {
      const n = norm(name);
      const d = docs.find((x) => !used.has(x.key) && (norm(x.title) === n || norm(x.key) === n))
        ?? docs.find((x) => !used.has(x.key) && (norm(x.title).includes(n) || n.includes(norm(x.title)) || norm(x.key).includes(n)));
      if (d) { used.add(d.key); out.push(d); } else out.push({ missing: name });
    }
    for (const d of docs) if (!used.has(d.key)) out.push(d);
    return { order: out, source: 'blueprint' };
  }
  const pos = new Map(hints.requirementOrder.map((id, i) => [id, i] as const));
  const first = (d: Doc): number => Math.min(...(hints.docRequirements.get(d.key) ?? []).map((id) => pos.get(id) ?? Infinity), Infinity);
  if (pos.size && docs.some((d) => Number.isFinite(first(d)))) {
    const idx = new Map(docs.map((d, i) => [d.key, i] as const));
    return { order: [...docs].sort((a, b) => (first(a) - first(b)) || ((idx.get(a.key) ?? 0) - (idx.get(b.key) ?? 0))), source: 'requirements' };
  }
  return { order: [...docs], source: 'documents' };
}

/** PURE: the Package Brief model. `link` is the contract's portal page (where a done document is opened). */
export function packageModel(record: GovProjectRecord, hints: PackageOrderHints, portalUrl: string): PackageModel {
  const { order, source } = packageOrder(record.documents, hints);
  const gapsFor = (key: string | null, title: string): string[] => record.gaps.open
    .filter((g) => (key ? g.docKey === key : norm(g.docKey) === norm(title))).map((g) => g.question);
  const items: PackageItem[] = order.map((o) => {
    if ('missing' in o) {
      return { key: '', title: o.missing, status: 'not_created', done: false, created: false, version: null, versionAt: null, link: null,
        blockingGaps: gapsFor(null, o.missing) };
    }
    const created = !!o.latestVersion;
    const done = o.status === 'accepted' && created;
    return { key: o.key, title: o.title, status: o.status, done, created, version: o.latestVersion?.version ?? null,
      versionAt: o.latestVersion?.createdAt ?? null, link: done ? portalUrl : null, blockingGaps: created ? [] : gapsFor(o.key, o.title) };
  });
  return { ...(record.progress ? { progress: record.progress } : {}), projectId: record.projectId, title: record.title, dueOn: record.dueOn, ready: items.filter((i) => i.done).length,
    total: items.length, orderSource: source, items, files: record.bundle.files, basecamp: record.basecamp };
}

const ORDER_NOTE: Record<OrderSource, string> = {
  blueprint: 'Order: the solicitation blueprint’s section order.',
  requirements: 'Order: the solicitation’s requirements order.',
  documents: 'Order: the Package step’s document list.',
};
const kb = (n: number): string => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const when = (iso: string | null): string => (iso ? iso.slice(0, 10) : '');

function itemRow(i: PackageItem): string {
  const status = i.created ? esc(i.status.replace(/_/g, ' ')) : 'Not created yet';
  const version = i.version != null ? ` · v${i.version}${i.versionAt ? ` (${esc(when(i.versionAt))})` : ''}` : '';
  const title = i.done && i.link ? `<a href="${esc(i.link)}">${esc(i.title)}</a>` : esc(i.title);
  const mark = i.done ? '✅' : i.created ? '◐' : '○';
  const gaps = i.blockingGaps.length
    ? `<ul style="margin:4px 0 0 18px;color:#8a5a00">${i.blockingGaps.map((g) => `<li>Blocked by: ${esc(g)}</li>`).join('')}</ul>` : '';
  const style = i.created ? 'border-top:1px solid #eef2f6;padding:8px 0' : 'border-top:1px solid #eef2f6;padding:8px 0;opacity:.45';
  return `<div class="pkg" data-done="${i.done}" data-created="${i.created}" style="${style}">${mark} <b>${title}</b>`
    + `<div class="who">${status}${version}</div>${gaps}</div>`;
}

function basecampBlock(b: BcFeed): string {
  if (b.noTicket) return '<p class="who">This contract has no Basecamp list yet.</p>';
  if (b.unavailable) return '<p class="who">Basecamp could not be read just now.</p>';
  const stale = b.stale ? `<p class="who">Basecamp could not be reached; stale since ${esc(when(b.staleSince ?? null))}.</p>` : '';
  if (!b.items.length) return `${stale}<p class="who">Nothing on the Basecamp to-do in the last 14 days.</p>`;
  return stale + b.items.slice(0, 8).map((i) => `<div class="msg"><div class="who">${esc([i.who, when(i.at), i.kind === 'completed' ? 'completed a to-do' : ''].filter(Boolean).join(' · '))}</div>${esc(i.text)}</div>`).join('');
}

/** GP4: the stale and paused lines under the title (nothing when the flags are unknown or clear). */
export function progressLines(m: Pick<PackageModel, 'progress'>): string {
  const p = m.progress;
  if (!p) return '';
  const out: string[] = [];
  if (p.noUpdateSince) out.push(`<p style="color:#b42318;margin:4px 0"><b>No update in 2 working days</b> · last activity ${esc(centralTime(p.noUpdateSince))}</p>`);
  if (p.updatesPaused) out.push('<p style="color:#b42318;margin:4px 0"><b>Basecamp updates paused</b> · the automatic progress notes could not post; they resume on their own</p>');
  return out.join('');
}

/** PURE: the page. */
export function packageBriefPage(m: PackageModel, asOf: string): BriefRender {
  const pct = m.total ? Math.round((m.ready / m.total) * 100) : 0;
  const head = `<h1>${esc(m.title)}</h1><p class="sub">Package Brief${m.dueOn ? ` · due ${esc(m.dueOn)}` : ''}</p>`
    + progressLines(m);
  const bar = `<div class="kpis"><div class="kpi"><b>${m.ready} of ${m.total} ready</b><span>submission package</span></div>`
    + `<div class="kpi"><b>${esc(m.dueOn ?? 'No date')}</b><span>due</span></div></div><div class="bar"><i style="width:${pct}%"></i></div>`;
  const rows = m.items.length ? `<p class="who">${ORDER_NOTE[m.orderSource]}</p>${m.items.map(itemRow).join('')}`
    : '<p class="who">No package items are defined yet.</p>';
  const files = m.files.length ? `<ul>${m.files.map((f) => `<li>${esc(f.name)} <span class="who">(${esc(f.kind)}, ${kb(f.size)})</span></li>`).join('')}</ul>`
    : '<p class="who">No source ZIP is stored for this contract.</p>';
  const body = `${head}${bar}<h2>Submission package</h2>${rows}<h2>Source files</h2>${files}<h2>Latest from Basecamp</h2>${basecampBlock(m.basecamp)}`;
  return { title: m.title, html: briefDocument(`${m.title}: Package Brief`, body, asOf), headline: `${m.ready} of ${m.total} package items ready.` };
}

export const RECORD_UNAVAILABLE = 'This contract’s record could not be read just now';
/** The readable page when the record could not be read (the route still answers 200 with it, never a 500). */
export function unavailablePage(asOf: string): BriefRender {
  return { title: 'Package Brief', headline: `${RECORD_UNAVAILABLE}.`,
    html: briefDocument('Package Brief', `<h1>Package Brief</h1><p class="now">${RECORD_UNAVAILABLE}. Press Brief again in a minute.</p>`, asOf) };
}
