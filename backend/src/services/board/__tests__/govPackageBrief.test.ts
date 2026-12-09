/**
 * GP5.3 (CC-20261205-sch1): the Package Brief. Order (blueprint → requirements → documents), done vs greyed, the gaps that
 * block an item, the empty and all-missing cases, the unavailable record (a readable 200 page, never a 500), and Post Brief
 * pressed twice posting once (the existing claim).
 */
import { packageBriefPage, packageModel, packageOrder, progressLines, splitSectionOrder, unavailablePage, RECORD_UNAVAILABLE, type PackageOrderHints } from '../govPackageBrief';
import { loadPackageBrief, requirementOrderOf, sectionOrderRule, type PackageDeps } from '../govPackageBriefLoad';
import { postBriefWith, govPackageSubject, type BriefDeps } from '../boardBriefTicket';
import type { GovProjectRecord } from '../govProjectRecord';

const PID = 'dddddddd-0000-4000-8000-000000000001';
const NOW = new Date('2026-12-08T15:00:00Z');
const PORTAL = `https://enterprise.colaberry.ai/portal/gov-projects/${PID}`;

type Doc = GovProjectRecord['documents'][number];
const doc = (key: string, title: string, status: string, version: number | null): Doc => ({
  key, title, status, gate: null,
  latestVersion: version == null ? null : { version, createdAt: '2026-12-05T10:00:00.000Z', passes: true, pageCount: 3 },
});
function record(documents: Doc[], over: Partial<GovProjectRecord> = {}): GovProjectRecord {
  return {
    projectId: PID, title: 'County LMS', decision: 'bid', dueOn: '2026-12-20', includesPricing: false, requirements: null,
    bundle: { files: [{ name: 'solicitation.zip', size: 2048, kind: 'zip' }] }, extraction: { data: null, truncated: false, bytes: 0 },
    documents, interns: [], submission: null, outcome: null,
    gaps: { open: [{ question: 'Who signs the affidavit?', section: 's1', docKey: 'affidavit', answer: null, resolvedAt: null }], answered: [] },
    basecamp: { items: [{ kind: 'comment', who: 'Ama', at: '2026-12-07T12:00:00.000Z', text: 'Draft uploaded' }], stale: false, staleSince: null, unavailable: false, noTicket: false } as unknown as GovProjectRecord['basecamp'],
    ...over,
  };
}
const NO_HINTS: PackageOrderHints = { sectionOrder: null, requirementOrder: [], docRequirements: new Map() };
const DOCS = [doc('technical', 'Technical Proposal', 'accepted', 2), doc('cover', 'Cover Letter', 'drafted', 1), doc('affidavit', 'Signed Affidavit', 'not_started', null)];

describe('order', () => {
  it('blueprint section_order first: named sections in that order, unnamed documents after, a named section with no document greyed', () => {
    const hints = { ...NO_HINTS, sectionOrder: splitSectionOrder('1. Cover Letter, 2. Technical Proposal, 3. References') };
    const m = packageModel(record(DOCS), hints, PORTAL);
    expect(m.orderSource).toBe('blueprint');
    expect(m.items.map((i) => i.title)).toEqual(['Cover Letter', 'Technical Proposal', 'References', 'Signed Affidavit']);
    expect(m.items[2]).toMatchObject({ created: false, done: false, status: 'not_created' });
  });

  it('else the requirements order (documents by their first requirement), documents with none after', () => {
    const hints: PackageOrderHints = { sectionOrder: [], requirementOrder: ['R1', 'R2', 'R3'],
      docRequirements: new Map([['technical', ['R3']], ['affidavit', ['R1']]]) };
    const { order, source } = packageOrder(DOCS, hints);
    expect(source).toBe('requirements');
    expect(order.map((d) => ('key' in d ? d.key : '?'))).toEqual(['affidavit', 'technical', 'cover']);
  });

  it('else the Package step document list (the record order)', () => {
    const { order, source } = packageOrder(DOCS, NO_HINTS);
    expect(source).toBe('documents');
    expect(order.map((d) => ('key' in d ? d.key : '?'))).toEqual(['technical', 'cover', 'affidavit']);
  });

  it('splitSectionOrder reads commas, semicolons, arrows and numbering', () => {
    expect(splitSectionOrder('Cover Letter; Technical Proposal -> Pricing')).toEqual(['Cover Letter', 'Technical Proposal', 'Pricing']);
    expect(splitSectionOrder('(1) Tab A (2) Tab B')).toEqual(['Tab A', 'Tab B']);
    expect(splitSectionOrder('')).toEqual([]);
  });

  it('requirementOrderOf and sectionOrderRule read the stored shapes', () => {
    expect(requirementOrderOf({ requirements: [{ canonical_req_id: 'A' }, { canonicalReqId: 'B' }, { id: 'C' }, {}] })).toEqual(['A', 'B', 'C']);
    expect(requirementOrderOf(null)).toEqual([]);
    expect(sectionOrderRule([{ key: 'page_limit', value: '10' }, { key: 'section_order', value: 'A, B' }])).toBe('A, B');
    expect(sectionOrderRule([{ key: 'section_order', value: '  ' }])).toBeNull();
    expect(sectionOrderRule(null)).toBeNull();
  });
});

describe('items', () => {
  const m = packageModel(record(DOCS), NO_HINTS, PORTAL);
  it('done = accepted with a version: full colour, links to the portal; drafted: created, not done, no link', () => {
    expect(m.items[0]).toMatchObject({ done: true, created: true, link: PORTAL, version: 2 });
    expect(m.items[1]).toMatchObject({ done: false, created: true, link: null, version: 1 });
  });
  it('not created: greyed, lists the open gaps blocking it', () => {
    expect(m.items[2]).toMatchObject({ created: false, blockingGaps: ['Who signs the affidavit?'] });
    const html = packageBriefPage(m, 'Dec 8, 9:00 AM').html;
    expect(html).toMatch(/data-created="false" style="[^"]*opacity:\.45/);
    expect(html).toContain('Not created yet');
    expect(html).toContain('Blocked by: Who signs the affidavit?');
    expect(html).toMatch(new RegExp(`<a href="${PORTAL.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}">Technical Proposal</a>`));
  });
  it('the page: readiness "n of N ready", due date, ZIP list, Latest from Basecamp; no script', () => {
    const r = packageBriefPage(m, 'Dec 8');
    expect(m.ready).toBe(1);
    expect(r.html).toContain('1 of 3 ready');
    expect(r.html).toContain('due 2026-12-20');
    expect(r.html).toContain('solicitation.zip');
    expect(r.html).toContain('Latest from Basecamp');
    expect(r.html).toContain('Draft uploaded');
    expect(r.html).not.toMatch(/<script|\son[a-z]+=/i);
    expect(r.headline).toBe('1 of 3 package items ready.');
  });
  it('0 items → "No package items are defined yet", 0 of 0', () => {
    const r = packageBriefPage(packageModel(record([]), NO_HINTS, PORTAL), 'x');
    expect(r.html).toContain('No package items are defined yet');
    expect(r.html).toContain('0 of 0 ready');
  });
  it('every item missing → 0 of N and every row greyed', () => {
    const none = [doc('a', 'A', 'not_started', null), doc('b', 'B', 'not_started', null)];
    const mm = packageModel(record(none), NO_HINTS, PORTAL);
    const html = packageBriefPage(mm, 'x').html;
    expect(html).toContain('0 of 2 ready');
    expect((html.match(/opacity:\.45/g) || []).length).toBe(2);
  });
  it('escapes titles and Basecamp text', () => {
    const r = record([doc('x', '<img src=x onerror=alert(1)>', 'accepted', 1)],
      { basecamp: { items: [{ kind: 'comment', who: 'a', at: null, text: '<script>alert(1)</script>' }], stale: false, unavailable: false, noTicket: false } as unknown as GovProjectRecord['basecamp'] });
    const html = packageBriefPage(packageModel(r, NO_HINTS, PORTAL), 'x').html;
    expect(html).not.toMatch(/<script|<img/i);
  });
});

describe('loadPackageBrief', () => {
  const deps = (over: Partial<PackageDeps> = {}): PackageDeps => ({
    record: async () => record(DOCS), retired: async () => false, hints: async () => NO_HINTS, portalUrl: () => PORTAL, now: () => NOW, warn: jest.fn(), ...over,
  });
  it('GP5b: a retired contract → status retired, and its record is never read', async () => {
    const rec = jest.fn(async () => record(DOCS));
    const out = await loadPackageBrief(PID, deps({ retired: async (id) => id === PID, record: rec }));
    expect(out.status).toBe('retired');
    expect(rec).not.toHaveBeenCalled();
  });
  it('record unavailable → a readable page (status unavailable), one warn, never a throw', async () => {
    const d = deps({ record: async () => { throw Object.assign(new Error('timeout'), { name: 'TimeoutError' }); } });
    const out = await loadPackageBrief(PID, d);
    expect(out.status).toBe('unavailable');
    expect('render' in out && out.render.html).toContain(RECORD_UNAVAILABLE);
    expect(d.warn).toHaveBeenCalledWith('gov_package_brief_record_failed', expect.any(Error));
  });
  it('no record → not_found', async () => {
    expect((await loadPackageBrief(PID, deps({ record: async () => null }))).status).toBe('not_found');
  });
  it('the order read failing falls back to the document order + one warn', async () => {
    const d = deps({ hints: async () => { throw new Error('db'); } });
    const out = await loadPackageBrief(PID, d);
    expect(out.status).toBe('ok');
    expect(d.warn).toHaveBeenCalledWith('gov_package_order_failed', expect.any(Error));
  });
  it('unavailablePage is a whole document', () => {
    expect(unavailablePage('x').html).toMatch(/^<!doctype html>/i);
  });
});

describe('Post Brief posts the Package Brief, once', () => {
  const pkgDeps: PackageDeps = { record: async () => record(DOCS), retired: async () => false, hints: async () => NO_HINTS, portalUrl: () => PORTAL, now: () => NOW, warn: jest.fn() };
  function briefDeps(): BriefDeps & { comments: string[]; uploads: string[] } {
    const claimed = new Set<string>();
    const comments: string[] = [], uploads: string[] = [];
    return {
      comments, uploads,
      ticket: async () => ({ id: 't1', todoId: '99' }) as never,
      load: async (_type, id) => govPackageSubject(id, pkgDeps),
      claim: async (t, k) => { if (claimed.has(t + k)) return false; claimed.add(t + k); return true; },
      release: async () => undefined,
      pdf: async () => Buffer.from('%PDF'),
      upload: async (name, body) => { uploads.push(body.toString('utf8')); return 'sg' + uploads.length; },
      comment: async (_todo, html) => { comments.push(html); },
      now: () => NOW,
    };
  }
  it('the posted HTML is the Package Brief; pressing twice in the same minute posts once', async () => {
    const d = briefDeps();
    expect(await postBriefWith('gov', PID, 'manual', 'ali@colaberry.com', d)).toBe('posted');
    expect(await postBriefWith('gov', PID, 'manual', 'ali@colaberry.com', d)).toBe('already');
    expect(d.comments).toHaveLength(1);
    expect(d.uploads.find((u) => u.startsWith('<!doctype'))).toContain('1 of 3 ready');
  });
  it('GP5b: a retired contract is never posted (not_found, claim released, nothing uploaded)', async () => {
    const d = briefDeps();
    const release = jest.fn(async () => undefined);
    d.release = release;
    d.load = async (_t, id) => govPackageSubject(id, { ...pkgDeps, retired: async () => true });
    expect(await postBriefWith('gov', PID, 'manual', 'a', d)).toBe('not_found');
    expect(d.comments).toHaveLength(0);
    expect(d.uploads).toHaveLength(0);
    expect(release).toHaveBeenCalled();
  });
  it('an unreadable record is never posted as an error page: it throws (claim released, press again)', async () => {
    const d = briefDeps();
    d.load = async (_t, id) => govPackageSubject(id, { ...pkgDeps, record: async () => { throw new Error('down'); } });
    await expect(postBriefWith('gov', PID, 'manual', 'a', d)).rejects.toThrow('could not be read');
    expect(d.comments).toHaveLength(0);
  });
});

describe('GP4: progress lines on the Package Brief', () => {
  it('stale → "No update in 2 working days" with the last activity in Central; paused → "Basecamp updates paused"', () => {
    const m = packageModel(record(DOCS, { progress: { noUpdateSince: '2026-12-04T20:00:00.000Z', updatesPaused: true } }), NO_HINTS, PORTAL);
    expect(m.progress).toEqual({ noUpdateSince: '2026-12-04T20:00:00.000Z', updatesPaused: true });
    const html = packageBriefPage(m, 'x').html;
    expect(html).toContain('No update in 2 working days');
    expect(html).toContain('Basecamp updates paused');
    expect(html).toMatch(/last activity [^<]*2:00 PM/);
  });
  it('clear or unknown flags → nothing', () => {
    expect(progressLines({ progress: { noUpdateSince: null, updatesPaused: false } })).toBe('');
    expect(progressLines({})).toBe('');
    const m = packageModel(record(DOCS), NO_HINTS, PORTAL);
    expect('progress' in m).toBe(false);
    const html = packageBriefPage(m, 'x').html;
    expect(html).not.toContain('No update in');
    expect(html).not.toContain('updates paused');
  });
  it('only one line when only one flag is set', () => {
    expect(progressLines({ progress: { noUpdateSince: null, updatesPaused: true } })).not.toContain('No update');
    expect(progressLines({ progress: { noUpdateSince: '2026-12-04T20:00:00.000Z', updatesPaused: false } })).not.toContain('paused');
  });
});
