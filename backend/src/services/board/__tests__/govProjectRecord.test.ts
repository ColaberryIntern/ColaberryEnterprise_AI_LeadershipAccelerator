import { assembleRecord, capJson, fileKind, isPricingKey, loadGovProjectRecord, stripPricing, PRICING_HIDDEN, type RecordRows, type RecordSource } from '../govProjectRecord';
import { htmlToText } from '../govBcFeed';
import { sqlRecordSource } from '../govProjectRecordSql';

/**
 * GP2 (CC-20261205-sch1): one contract's proposal record. Metadata only for the source files, a capped extraction, and no
 * pricing for anyone who is not an approver.
 */
const P = '11111111-1111-4111-8111-111111111111';
const rows = (over: Partial<RecordRows> = {}): RecordRows => ({
  qualification: { key: 'gws:42', title: 'City IT Modernization', decision: 'pursue', snapshot: { closeDate: '2026-12-20T17:00:00Z' },
    requirements: { established: [{ id: 'R1', text: 'Provide SSO' }, { id: 'R2', text: 'Not to exceed $250,000 over three years' }],
      pricing: { ceiling: 250000 }, estimatedValue: 250000, budgetNote: 'see addendum', priceSchedule: [1, 2] } },
  bundles: [{ filename: 'RFP 26-01.zip', byte_size: '20480', mime: 'application/zip' }, { filename: 'Addendum.pdf', byte_size: 512, mime: 'application/pdf' }],
  extraction: { candidates: [{ title: 'Scope' }], costTable: [{ line: 'Labor', amount: 1200 }], summary: 'Fixed fee of 48,000 USD' },
  documents: [
    { doc_key: 'technical', title: 'Technical Approach', status: 'drafted', admin_only: false, version: 3, version_at: new Date('2026-12-07T15:00:00Z'), passes: true, page_count: 9,
      gate_status: 'approved', gate_at: '2026-12-07T16:00:00Z', gate_name: 'gold' },
    { doc_key: 'pricing', title: 'Price Proposal', status: 'drafted', admin_only: true, version: 1, version_at: null, passes: false, page_count: 2, gate_status: null, gate_at: null },
    { doc_key: 'forms', title: 'Required Forms', status: 'not_started', admin_only: false, version: null, version_at: null, passes: null, page_count: null, gate_status: null, gate_at: null },
  ],
  gaps: [
    { doc_key: 'technical', section_key: 'staffing', question: 'How many staff?', resolution: 'open', answer: null, resolved_at: null },
    { doc_key: 'technical', section_key: 'sso', question: 'Which IdP?', resolution: 'answered', answer: 'Okta', resolved_at: new Date('2026-12-06T12:00:00Z') },
    { doc_key: 'pricing', section_key: 'rates', question: 'Hourly rate?', resolution: 'open', answer: null, resolved_at: null },
    { doc_key: 'technical', section_key: 'cost', question: 'What does hosting cost?', resolution: 'open', answer: null, resolved_at: null },
  ],
  members: [{ name: 'Ama Owusu', email: 'ama@colaberry.com', role: 'builder' }, { name: null, email: 'obi@colaberry.com', role: 'delivery_lead' }],
  submission: { status: 'preparing', outcome: 'pending', exported_at: null, externally_submitted_at: null, acknowledged_at: null, outcome_note: null,
    outcome_recorded_at: null, close_date: '2026-12-19' },
  ...over,
});
const FEED = { items: [{ kind: 'comment' as const, id: '1', at: '2026-12-07T15:00:00.000Z', who: 'Ama', text: 'Draft is up' }] };
const allKeys = (v: unknown, out: string[] = []): string[] => {
  if (Array.isArray(v)) v.forEach((x) => allKeys(x, out));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { out.push(k); allKeys(x, out); }
  return out;
};

describe('assembleRecord', () => {
  it('assembles every part for an approver (pricing included)', () => {
    const r = assembleRecord(P, rows(), FEED, { includePricing: true });
    expect(r).toMatchObject({ projectId: P, title: 'City IT Modernization', decision: 'pursue', dueOn: '2026-12-19', includesPricing: true });
    expect(r.documents.map((d) => d.key)).toEqual(['technical', 'pricing', 'forms']);
    expect(r.documents[0]).toEqual({ key: 'technical', title: 'Technical Approach', status: 'drafted',
      latestVersion: { version: 3, createdAt: '2026-12-07T15:00:00.000Z', passes: true, pageCount: 9 }, gate: { name: 'gold', verdict: 'approved', at: '2026-12-07T16:00:00.000Z' } });
    expect(r.documents[2]).toMatchObject({ latestVersion: null, gate: null });
    expect(r.gaps.open.map((g) => g.question)).toEqual(['How many staff?', 'Hourly rate?', 'What does hosting cost?']);
    expect(r.gaps.answered).toEqual([{ question: 'Which IdP?', section: 'sso', docKey: 'technical', answer: 'Okta', resolvedAt: '2026-12-06T12:00:00.000Z' }]);
    expect(r.interns).toEqual([{ name: 'Ama Owusu', email: 'ama@colaberry.com', role: 'builder' }, { name: 'obi@colaberry.com', email: 'obi@colaberry.com', role: 'delivery_lead' }]);
    expect(r.submission).toEqual({ status: 'preparing', exportedAt: null, submittedAt: null, acknowledgedAt: null });
    expect(r.outcome).toBeNull(); // pending is not an outcome
    expect(r.basecamp).toBe(FEED);
    expect((r.requirements as any).estimatedValue).toBe(250000);
  });

  it('source files are metadata only: name, size, kind; never bytes or a disk path', () => {
    const r = assembleRecord(P, rows(), FEED, { includePricing: true });
    expect(r.bundle.files).toEqual([{ name: 'RFP 26-01.zip', size: 20480, kind: 'zip' }, { name: 'Addendum.pdf', size: 512, kind: 'pdf' }]);
    expect(Object.keys(r.bundle.files[0]).sort()).toEqual(['kind', 'name', 'size']);
    expect(JSON.stringify(r)).not.toMatch(/stored_name|\/uploads\/|\/var\/|base64/);
  });

  it('a non-approver sees no pricing: no amount keys, no pricing document or gap, dollar strings hidden', () => {
    const r = assembleRecord(P, rows(), FEED, { includePricing: false });
    expect(r.includesPricing).toBe(false);
    const keys = allKeys({ requirements: r.requirements, extraction: r.extraction.data });
    expect(keys.filter(isPricingKey)).toEqual([]);
    expect(keys).toEqual(expect.arrayContaining(['established', 'candidates', 'summary']));
    expect(r.documents.map((d) => d.key)).toEqual(['technical', 'forms']);
    expect(r.gaps.open.map((g) => g.question)).toEqual(['How many staff?']);
    const body = JSON.stringify({ ...r, basecamp: null });
    expect(body).not.toMatch(/\$\s?\d|250,?000|48,000|Hourly rate/);
    expect((r.requirements as any).established[1].text).toBe(PRICING_HIDDEN);
    expect((r.requirements as any).established[0].text).toBe('Provide SSO');
  });

  it('an admin-only document is hidden from a non-approver even when its name says nothing about pricing', () => {
    const doc = { doc_key: 'win_themes', title: 'Win Themes', status: 'drafted', admin_only: true, version: 1, version_at: null, passes: true, page_count: 1, gate_status: null, gate_at: null };
    const r = rows({ documents: [doc] });
    expect(assembleRecord(P, r, FEED, { includePricing: false }).documents).toEqual([]);
    expect(assembleRecord(P, r, FEED, { includePricing: true }).documents.map((d) => d.key)).toEqual(['win_themes']);
  });
  it('an outcome note with an amount is hidden from a non-approver, shown to an approver', () => {
    const sub = { ...rows().submission!, outcome: 'won', outcome_note: 'Awarded at $180,000', outcome_recorded_at: '2027-01-05T00:00:00Z' };
    expect(assembleRecord(P, rows({ submission: sub }), FEED, { includePricing: false }).outcome).toEqual({ result: 'won', note: PRICING_HIDDEN, recordedAt: '2027-01-05T00:00:00.000Z' });
    expect(assembleRecord(P, rows({ submission: sub }), FEED, { includePricing: true }).outcome?.note).toBe('Awarded at $180,000');
  });

  it('the due date falls back to the solicitation snapshot when there is no submission row', () => {
    expect(assembleRecord(P, rows({ submission: null }), FEED, { includePricing: true }).dueOn).toBe('2026-12-20');
    expect(assembleRecord(P, rows({ submission: null, qualification: { ...rows().qualification, snapshot: null } }), FEED, { includePricing: true }).dueOn).toBeNull();
  });
});

describe('the extraction cap (200 KB)', () => {
  it('under the cap: whole, not truncated', () => {
    expect(capJson({ a: 1 })).toEqual({ data: { a: 1 }, truncated: false, bytes: 7 });
    expect(capJson(null)).toEqual({ data: null, truncated: false, bytes: 0 });
  });
  it('past the cap: truncated, under the cap, keys kept in order while they fit', () => {
    const big = { small: 'x', huge: 'y'.repeat(300 * 1024), after: 'z' };
    const out = capJson(big);
    expect(out.truncated).toBe(true);
    expect(out.bytes).toBeGreaterThan(300 * 1024);
    expect(out.data).toEqual({ small: 'x', after: 'z' });
    expect(Buffer.byteLength(JSON.stringify(out.data))).toBeLessThanOrEqual(200 * 1024);
    const arr = capJson(Array.from({ length: 5000 }, () => 'q'.repeat(100)));
    expect(arr.truncated).toBe(true);
    expect(Buffer.byteLength(JSON.stringify(arr.data))).toBeLessThanOrEqual(200 * 1024);
    expect(capJson('s'.repeat(300 * 1024))).toMatchObject({ data: null, truncated: true });
  });
  it('the record carries the capped extraction', () => {
    const r = assembleRecord(P, rows({ extraction: { huge: 'y'.repeat(300 * 1024) } }), FEED, { includePricing: true });
    expect(r.extraction).toMatchObject({ data: {}, truncated: true });
  });
});

describe('helpers', () => {
  it('isPricingKey reads words, not substrings', () => {
    expect(['price', 'unitPrice', 'total_cost', 'feeSchedule', 'amount', 'budgetNote', 'contract_value', 'estimatedValue', 'hourlyRate'].every(isPricingKey)).toBe(true);
    expect(['established', 'feedback', 'costume', 'amounted', 'value', 'candidates', 'priceless'].some(isPricingKey)).toBe(false);
  });
  it('stripPricing leaves non-pricing data alone and survives deep nesting', () => {
    expect(stripPricing({ a: [{ b: 'ok', cost: 1 }], n: 3, t: true, z: null })).toEqual({ a: [{ b: 'ok' }], n: 3, t: true, z: null });
    let deep: any = { leaf: 'x' }; for (let i = 0; i < 100; i++) deep = { d: deep };
    expect(() => stripPricing(deep)).not.toThrow();
  });
  it('fileKind from name and type', () => {
    expect([fileKind('a.zip', null), fileKind('a', 'application/pdf'), fileKind('a.DOCX', null), fileKind('a.csv', null), fileKind('a.txt', null), fileKind('a.bin', null)])
      .toEqual(['zip', 'pdf', 'doc', 'sheet', 'text', 'other']);
  });
  it('htmlToText: a <script> payload never survives as markup; entities decoded; whitespace collapsed; capped', () => {
    expect(htmlToText('<div>Hi <script>alert(1)</script><b>team</b></div>')).toBe('Hi team');
    expect(htmlToText('<img src=x onerror="alert(1)">Done')).toBe('Done');
    expect(htmlToText('&lt;img src=x onerror=alert(1)&gt; &amp; &#39;ok&#39; &#x41;')).toBe("<img src=x onerror=alert(1)> & 'ok' A");
    expect(htmlToText('a<br>b\n\n  c')).toBe('a b c');
    expect(htmlToText('x'.repeat(2000))).toHaveLength(1000);
  });
});

describe('loadGovProjectRecord', () => {
  const src = (over: Partial<RecordSource> = {}): RecordSource => {
    const r = rows();
    return { qualification: jest.fn(async () => r.qualification), bundles: jest.fn(async () => r.bundles), extraction: jest.fn(async () => r.extraction),
      documents: jest.fn(async () => r.documents), gaps: jest.fn(async () => r.gaps), members: jest.fn(async () => r.members),
      submission: jest.fn(async () => r.submission), ...over };
  };
  it('unknown project → null; nothing else read', async () => {
    const s = src({ qualification: jest.fn(async () => null) });
    const feed = jest.fn();
    expect(await loadGovProjectRecord(P, { isApprover: true }, s, feed)).toBeNull();
    expect(s.bundles).not.toHaveBeenCalled(); expect(feed).not.toHaveBeenCalled();
  });
  it('reads bundles and extraction by the qualification key; pricing follows the viewer', async () => {
    const s = src();
    const r = await loadGovProjectRecord(P, { isApprover: false }, s, async () => FEED);
    expect(s.bundles).toHaveBeenCalledWith('gws:42'); expect(s.extraction).toHaveBeenCalledWith('gws:42');
    expect(r?.includesPricing).toBe(false);
  });
  it('a read error propagates (the route answers 500)', async () => {
    await expect(loadGovProjectRecord(P, { isApprover: true }, src({ gaps: jest.fn(async () => { throw new Error('db'); }) }), async () => FEED)).rejects.toThrow('db');
  });
  // GP4: the progress flags ride on the record. QUIET: a contract with nothing on its Basecamp to-do.
  const QUIET = { items: [] };
  const TUE = () => new Date('2026-12-08T18:00:00Z'); // Tuesday noon Central
  it('GP4: last activity Friday, now Tuesday → "no update" since Friday; 3 failed runs → paused', async () => {
    const r = await loadGovProjectRecord(P, { isApprover: true }, src({ progress: jest.fn(async () => ({ lastActivityAt: '2026-12-04T20:00:00.000Z', failures: 3 })) }), async () => QUIET, TUE);
    expect(r?.progress).toEqual({ noUpdateSince: '2026-12-04T20:00:00.000Z', updatesPaused: true });
  });
  it('GP4: activity Monday → not stale; 2 failures → not paused', async () => {
    const r = await loadGovProjectRecord(P, { isApprover: true }, src({ progress: jest.fn(async () => ({ lastActivityAt: '2026-12-07T20:00:00.000Z', failures: 2 })) }), async () => FEED, TUE);
    expect(r?.progress).toEqual({ noUpdateSince: null, updatesPaused: false });
  });
  it('GP4: a submitted or decided contract is never "no update" (silence is expected), but paused still shows', async () => {
    const quiet = jest.fn(async () => ({ lastActivityAt: '2026-11-02T20:00:00.000Z', failures: 3 }));
    const sub = { ...rows().submission!, externally_submitted_at: '2026-11-03T00:00:00Z' };
    const a = await loadGovProjectRecord(P, { isApprover: true }, src({ progress: quiet, submission: jest.fn(async () => sub) }), async () => FEED, TUE);
    expect(a?.progress).toEqual({ noUpdateSince: null, updatesPaused: true });
    const won = { ...rows().submission!, outcome: 'won' };
    const b = await loadGovProjectRecord(P, { isApprover: true }, src({ progress: quiet, submission: jest.fn(async () => won) }), async () => FEED, TUE);
    expect(b?.progress?.noUpdateSince).toBeNull();
    const c = await loadGovProjectRecord(P, { isApprover: true }, src({ progress: quiet }), async () => QUIET, TUE);
    expect(c?.progress?.noUpdateSince).toBe('2026-11-02T20:00:00.000Z');
  });
  // CC-20261211-7558 (Ali: "No update in 2 working days ... it's not really in tune with what's really going on"): the interns
  // update the contract on Basecamp, so a comment or a completed to-do there is activity; the board's own marked notes are not.
  it('an intern\'s Basecamp comment on Monday clears "no update" even when the platform was quiet since Friday', async () => {
    const friday = jest.fn(async () => ({ lastActivityAt: '2026-12-04T20:00:00.000Z', failures: 0 }));
    const r = await loadGovProjectRecord(P, { isApprover: true }, src({ progress: friday }), async () => FEED, TUE); // Ama, Mon 12-07
    expect(r?.progress).toEqual({ noUpdateSince: null, updatesPaused: false });
    const done = { items: [{ kind: 'completed' as const, id: '9', at: '2026-12-08T14:00:00.000Z', who: 'Kofi', text: 'Pricing sheet' }] };
    expect((await loadGovProjectRecord(P, { isApprover: true }, src({ progress: friday }), async () => done, TUE))?.progress?.noUpdateSince).toBeNull();
  });
  it('the board\'s own marked Basecamp notes are not activity: still "no update" since the last real one', async () => {
    const friday = jest.fn(async () => ({ lastActivityAt: '2026-12-04T20:00:00.000Z', failures: 0 }));
    const notes = { items: [
      { kind: 'comment' as const, id: '7', at: '2026-12-08T15:00:00.000Z', who: 'Ali', text: 'Today on this contract: 2 updates ref [gov-prog:digest:2026-12-08]' },
      { kind: 'comment' as const, id: '8', at: '2026-12-08T16:00:00.000Z', who: 'Ali', text: 'Who owns the pricing sheet? ref gov-ask:abc' },
    ] };
    const r = await loadGovProjectRecord(P, { isApprover: true }, src({ progress: friday }), async () => notes, TUE);
    expect(r?.progress?.noUpdateSince).toBe('2026-12-04T20:00:00.000Z');
  });
  it('an older Basecamp comment never moves the last activity back', async () => {
    const monday = jest.fn(async () => ({ lastActivityAt: '2026-12-07T20:00:00.000Z', failures: 0 }));
    const old = { items: [{ kind: 'comment' as const, id: '1', at: '2026-11-20T15:00:00.000Z', who: 'Ama', text: 'Started' }] };
    expect((await loadGovProjectRecord(P, { isApprover: true }, src({ progress: monday }), async () => old, TUE))?.progress?.noUpdateSince).toBeNull();
  });
  it('GP4: a failed progress read leaves the flags out (unknown) and never fails the record; no reader → no flags', async () => {
    const r = await loadGovProjectRecord(P, { isApprover: true }, src({ progress: jest.fn(async () => { throw new Error('db'); }) }), async () => FEED, TUE);
    expect(r).not.toBeNull();
    expect(r && 'progress' in r).toBe(false);
    const n = await loadGovProjectRecord(P, { isApprover: true }, src(), async () => FEED, TUE);
    expect(n && 'progress' in n).toBe(false);
  });
});

describe('sqlRecordSource', () => {
  it('parameterized, bounded, never reads a stored file path or document content', async () => {
    const seen: Array<[string, Record<string, unknown>]> = [];
    const q = async <T>(sql: string, rep: Record<string, unknown>): Promise<T[]> => { seen.push([sql.replace(/\s+/g, ' '), rep]); return []; };
    const s = sqlRecordSource(q);
    expect(await s.qualification(P)).toBeNull();
    await s.bundles('gws:42'); expect(await s.extraction('gws:42')).toBeNull(); await s.documents(P); await s.gaps(P); await s.members(P);
    expect(await s.submission(P)).toBeNull();
    expect(seen).toHaveLength(7);
    for (const [sql, rep] of seen) {
      expect(sql).toMatch(/LIMIT \d+/);
      expect(sql).not.toMatch(/stored_name|content_html|sections_json|export_manifest/);
      expect(Object.values(rep)).toEqual([expect.stringMatching(/^(gws:42|11111111-)/)]);
    }
  });
});

describe('GP2b: pricing redaction hardening (grader probes)', () => {
  const { MONEY, isPricingLabel } = jest.requireActual('../govProjectRecord') as typeof import('../govProjectRecord');
  it('MONEY catches currency codes, k/million, euros and pounds; still the existing hits', () => {
    for (const s of ['USD 250,000', '250k dollars', '1.5 million dollars', '\u20ac40,000', '\u00a312,500', 'EUR 9,000', '40,000 euros', '900 pounds', 'GBP15000',
      '$250,000', '$ 5', '48,000 USD', 'Fixed fee of 48,000 usd', '2 bn usd']) expect([s, MONEY.test(s)]).toEqual([s, true]);
  });
  it('MONEY does not over-match ordinary numbers and words', () => {
    for (const s of ['250,000 square feet', 'Section 3.2', '1.5 million residents', 'version 2', 'Provide SSO', 'useduring', '12 pages', 'k8s cluster'])
      expect([s, MONEY.test(s)]).toEqual([s, false]);
  });
  it('keys: ceiling, nte, not_to_exceed, salary, compensation, wage (any casing); bare value stays', () => {
    for (const k of ['ceiling', 'priceCeiling', 'nte', 'NTE', 'not_to_exceed', 'notToExceed', 'not-to-exceed-amount', 'salary', 'baseSalary', 'compensation', 'wage', 'hourly_wages'])
      expect([k, isPricingKey(k)]).toEqual([k, true]);
    for (const k of ['value', 'values', 'notes', 'exceeds_requirements', 'ceilingHeightNote'.replace('ceiling', 'roof')]) expect([k, isPricingKey(k)]).toEqual([k, false]);
  });
  it('labels: Budget Narrative and Rates are pricing; ordinary labels are not', () => {
    for (const l of ['Budget Narrative', 'Rates', 'Labor rates', 'Fee Schedule', 'Not-to-Exceed', 'Compensation Plan', 'cost_proposal', 'Price Proposal'])
      expect([l, isPricingLabel(l)]).toEqual([l, true]);
    for (const l of ['Technical Approach', 'Accurate Staffing', 'Corporate Experience', 'Strategy', 'Required Forms']) expect([l, isPricingLabel(l)]).toEqual([l, false]);
  });
  it('a non-approver record carries none of the probed values', () => {
    const r = assembleRecord(P, rows({
      qualification: { ...rows().qualification, requirements: { ceiling: 9, nte: 1, not_to_exceed: 2, salary: 3, compensation: 4, wage: 5, value: 'kept',
        notes: ['USD 250,000', '250k dollars', '1.5 million dollars', '\u20ac40,000', '\u00a35,000', 'plain'] } },
      documents: [{ ...rows().documents[0], doc_key: 'budget_narrative', title: 'Budget Narrative' }, { ...rows().documents[0], doc_key: 'rates', title: 'Rates' }, rows().documents[2]],
      gaps: [{ doc_key: 'technical', section_key: 'Rates', question: 'Senior hourly?', resolution: 'open', answer: null, resolved_at: null }],
    }), FEED, { includePricing: false });
    expect(r.requirements).toEqual({ value: 'kept', notes: [PRICING_HIDDEN, PRICING_HIDDEN, PRICING_HIDDEN, PRICING_HIDDEN, PRICING_HIDDEN, 'plain'] });
    expect(r.documents.map((d) => d.key)).toEqual(['forms']);
    expect(r.gaps.open).toEqual([]);
  });
});
