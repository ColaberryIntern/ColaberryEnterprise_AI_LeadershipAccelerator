import { z } from 'zod';
import { customKey } from './capabilityProposals';

/**
 * Research fills the capability list (AB1.5, CC-20261205-sch1). Ali, 2026-12-08: "make sure the research being done is what's
 * being used to fill the capability list". Before this, 0 of 7 finished RESEARCH-5 deliverables matched a capability list
 * (SYNAPSE_AGENT_BUILDER_BEFORE_AFTER.html), because the deliverable was free prose nothing read.
 *
 * RESEARCH-5 now ends with one fenced block the intern's Claude writes (see agentDomainResearchPrompts.ts):
 *
 *   ```capabilities
 *   [{"capability_id": "marketing.social_signal_discovery", "why": "..."},
 *    {"title": "A capability the catalog does not have yet", "summary": "...", "why": "..."}]
 *   ```
 *
 * Each entry names a catalog capability of THIS domain, or describes a new one. Parsing is all-or-nothing: a block that is
 * missing, not JSON or has a bad entry changes nothing and returns what to fix, so a half-read file never fills half a list.
 * Pure: the catalog is passed in.
 */
export const RESEARCH_BLOCK = 'capabilities';
const Entry = z.union([
  z.object({ capability_id: z.string().trim().min(3).max(200), why: z.string().trim().max(2000).optional() }).strict(),
  z.object({ title: z.string().trim().min(3).max(200), summary: z.string().trim().min(10).max(4000), why: z.string().trim().max(2000).optional() }).strict(),
]);
const Block = z.array(Entry).min(1).max(5);

export interface CatalogEntry { capability_id: string; name: string; business_outcome: string }
export interface ResearchCapability { capabilityKey: string; title: string; summary: string; fromCatalog: boolean }
export type ResearchParse = { ok: true; items: ResearchCapability[] } | { ok: false; problems: string[] };

const FENCE = /```[ \t]*capabilities[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*```/g;

export function parseResearchCapabilities(markdown: string, domainKey: string, catalog: readonly CatalogEntry[]): ResearchParse {
  const blocks = [...String(markdown || '').matchAll(FENCE)];
  if (blocks.length === 0) return { ok: false, problems: ['No ```capabilities block was found at the end of 05-three-proposed-tasks.md.'] };
  if (blocks.length > 1) return { ok: false, problems: ['There is more than one ```capabilities block; keep exactly one.'] };
  let raw: unknown;
  try { raw = JSON.parse(blocks[0][1]); } catch { return { ok: false, problems: ['The ```capabilities block is not valid JSON.'] }; }
  const parsed = Block.safeParse(raw);
  if (!parsed.success) return { ok: false, problems: parsed.error.issues.slice(0, 5).map((i) => `Entry ${i.path.join('.') || '(list)'}: ${i.message}`) };
  const byId = new Map(catalog.map((c) => [c.capability_id, c]));
  const items: ResearchCapability[] = [];
  const problems: string[] = [];
  for (const [n, e] of parsed.data.entries()) {
    if ('capability_id' in e) {
      const c = byId.get(e.capability_id);
      if (!c) { problems.push(`Entry ${n + 1}: ${e.capability_id} is not in the ${domainKey} capability list.`); continue; }
      items.push({ capabilityKey: c.capability_id, title: c.name.slice(0, 200), summary: [e.why, c.business_outcome].filter(Boolean).join('\n\n').slice(0, 4000), fromCatalog: true });
    } else {
      items.push({ capabilityKey: customKey(domainKey, e.title), title: e.title, summary: [e.summary, e.why].filter(Boolean).join('\n\n').slice(0, 4000), fromCatalog: false });
    }
  }
  if (problems.length) return { ok: false, problems };
  const keys = new Set(items.map((i) => i.capabilityKey));
  if (keys.size !== items.length) return { ok: false, problems: ['The same capability is listed twice.'] };
  return { ok: true, items };
}
