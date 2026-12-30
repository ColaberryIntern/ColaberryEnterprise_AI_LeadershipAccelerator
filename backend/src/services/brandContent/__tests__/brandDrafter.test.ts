import profile from '../seedData/brand_profile.json';
import weeklySlots from '../seedData/weekly_slots.json';
import { checkContent, type BrandGovernanceRules } from '../../content/brandGovernance';
import { buildSeedPlan } from '../brandContentSeedPlan';
import { CIRCUIT_AFTER, runBrandDrafter, type Completer, type DrafterDeps } from '../drafter';
import { checkSources, specificsOf } from '../sourceCheck';
import { dropUnusableHashtags, parseDraft } from '../draftPrompt';
import type { DraftableSlot, DrafterStore, NewDraft } from '../drafterStore';
import type { UsageStore } from '../aiUsage';
import type { ProgramView } from '../programStore';
import { findLinks, linkPlacementRefusal } from '../linkPlacement';

/** BE3.4 (BCE-16, NF-6): the drafter on fakes; the guarded save itself is proven on Postgres in brandDrafter.integration. */

const BRAND = 'b0000000-0000-4000-8000-000000000001';
const LINK = 'https://enterprise.colaberry.ai/r/ABCD2345';
const NOW = new Date('2026-12-19T11:30:00Z'); // Saturday 5:30 AM Central
const IDEA_TEXT = 'Last Monday we rebuilt the intake review.\nThe review used to take 5 days.\nThe agent drafts, a person approves.';

function program(over: Record<string, unknown> = {}): ProgramView {
  return {
    id: 'p', tenant_id: 't-1', brand_id: BRAND, updated_at: NOW.toISOString(),
    fields: {
      enabled: true, daily_ai_cap_usd: 5, approver_admin_id: null, pillars: profile.pillars,
      voice: { summary: 'A builder showing his work.', do: ['Short sentences'], do_not: ['Hype'] },
      slot_grid: { slot_times_local: weeklySlots.slot_times_local, slots: weeklySlots.slots },
      ctas: { learner: { text: 'Join the Monday build session.', destination: 'https://example.com/monday' }, business: { text: 'Start with our AI interview.', destination: 'https://example.com/split' } },
      ...over,
    },
  };
}

const slot = (id: string, over: Partial<DraftableSlot> = {}): DraftableSlot => ({
  id, local_date: '2026-12-22', slot_key: 'am', scheduled_for: new Date('2026-12-22T13:45:00Z'), pillar: 'build', format: 'text',
  fallback_format: null, cta_audience: 'business', idea_item_id: `idea-${id}`, state: 'planned', reason: null, ...over,
});

const good = (body = 'We rebuilt the intake review. The review used to take 5 days. Now the agent drafts and a person approves.') => JSON.stringify({
  title: 'Intake review rebuild', body, hashtags: ['AIagents', '#Operations'],
  sources: [{ sentence: 'The review used to take 5 days.', source_line: 'The review used to take 5 days.' }], media_plan: '',
});

function world(slots: DraftableSlot[], replies: Array<string | Error>) {
  const saved: NewDraft[] = [];
  const finished: string[] = [];
  const minted: Array<{ itemId: string; destination: string }> = [];
  const retired: string[] = [];
  const tied: Array<string | null | undefined> = [];
  const drafted = new Set<string>();
  const sends: string[] = [];
  const ledger = new Set<string>();
  let spent = 0;
  const calls: Array<Array<{ role: string; content: string }>> = [];
  const store: DrafterStore = {
    draftable: async () => slots.filter((s) => !drafted.has(s.id)),
    idea: async (_b, id) => (id.startsWith('idea-') ? { title: 'Intake review', body: IDEA_TEXT } : null),
    save: async (d) => { if (drafted.has(d.slot_id)) return { saved: false, reason: 'slot_taken' }; drafted.add(d.slot_id); saved.push(d); return { saved: true, item_id: `item-${d.slot_id}` }; },
    finish: async (id, link) => { finished.push(id); tied.push(link); return { ok: true }; },
  };
  const usage: UsageStore = { spentOn: async () => spent, add: async (_b, _d, _k, c) => { spent += c; } };
  const complete: Completer = async (messages) => {
    calls.push(messages);
    const r = replies.length > 1 ? replies.shift() : replies[0];
    if (r instanceof Error) throw r;
    return { text: r as string, model: 'gpt-4o-mini', promptTokens: 2000, completionTokens: 500 };
  };
  const deps = (programs = [program()]): DrafterDeps => ({
    links: {
      mint: async (p) => { minted.push(p); return { id: 'link-1', url: LINK, destination: p.destination, clicks: 0, reused: false }; },
      retire: async (id) => { retired.push(id); },
    },
    programs: async () => programs, store, usage, complete, now: () => NOW, correlationId: () => 'run-1',
    notify: {
      killSwitch: async () => false,
      recipientFor: async () => 'approver@example.com',
      sendMail: async (o) => { sends.push(o.subject as string); return { messageId: 'm' }; },
      sendOnce: async (id, send) => {
        if (ledger.has(id.businessEventId)) return { outcome: 'skipped', reason: 'duplicate', idempotencyKey: id.businessEventId } as never;
        ledger.add(id.businessEventId);
        await send();
        return { outcome: 'sent', ledgerId: 'l', idempotencyKey: id.businessEventId } as never;
      },
    },
  });
  return { minted, retired, tied, saved, finished, sends, calls, deps, setSpent: (n: number) => { spent = n; }, spent: () => spent };
}

let logSpy: jest.SpyInstance;
let errSpy: jest.SpyInstance;
beforeEach(() => {
  logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
  errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => { logSpy.mockRestore(); errSpy.mockRestore(); });
const lines = () => [...logSpy.mock.calls, ...errSpy.mock.calls].map((c) => JSON.parse(c[0]));

describe('drafting a planned slot', () => {
  it('writes a draft in the slot format with the CTA appended, hashtags capped, provenance recorded, then the LinkedIn variant and validation', async () => {
    const w = world([slot('s1')], [good()]);
    const res = await runBrandDrafter(w.deps());
    expect(res.reports[0]).toMatchObject({ drafted: 1, failed: [], stopped: null });
    const d = w.saved[0];
    expect(d.body).toBe('We rebuilt the intake review. The review used to take 5 days. Now the agent drafts and a person approves.\n\n#AIagents #Operations\n\nStart with our AI interview.');
    expect(d).toMatchObject({ content_type: 'text', destination_url: 'https://example.com/split', idea_id: 'idea-s1', slot_id: 's1' });
    expect(d.metadata).toMatchObject({ hasOffer: false, draft: { model: 'gpt-4o-mini', prompt_version: 'brand-draft-v1', idea_id: 'idea-s1', placeholders: [], source_check: { ok: true } } });
    expect(w.finished).toEqual(['item-s1']);
    expect(w.spent()).toBeGreaterThan(0);
    const sys = w.calls[0][0].content;
    expect(sys).toMatch(/A builder showing his work/);
    expect(w.calls[0][1].content).toMatch(/The review used to take 5 days/);
  });

  it('an offer post ends with its own tracked link, made for the item id it is saved under (BE7.1)', async () => {
    const w = world([slot('s1', { pillar: 'proof_offer' })], [good()]);
    await runBrandDrafter(w.deps());
    const d = w.saved[0];
    expect(d.body.endsWith(`Start with our AI interview.\n\n${LINK}`)).toBe(true);
    expect(d.metadata).toMatchObject({ hasOffer: true, draft: { link: { tracked_link_id: 'link-1', url: LINK } } });
    expect(w.minted).toEqual([expect.objectContaining({ itemId: d.id, destination: 'https://example.com/split' })]);
    expect(w.tied).toEqual(['link-1']);
    expect(linkPlacementRefusal(d.body, d.metadata)).toBeNull();
  });

  it('every other post gets no link at all', async () => {
    const w = world(['teardown', 'build', 'pov', 'conversation', 'news'].map((pillar, i) => slot(`s${i}`, { pillar })), [good()]);
    await runBrandDrafter(w.deps());
    expect(w.saved).toHaveLength(5);
    expect(w.minted).toEqual([]);
    expect(w.saved.every((d) => findLinks(d.body).length === 0 && !('link' in (d.metadata.draft as object)))).toBe(true);
    expect(w.tied).toEqual([null, null, null, null, null]);
  });

  it('an offer link that cannot be made leaves the slot planned, and the other slots are still drafted', async () => {
    const w = world([slot('s1', { pillar: 'proof_offer' }), slot('s2')], [good()]);
    const d = w.deps();
    d.links.mint = async () => { throw new Error('No tracked link could be made'); };
    const res = await runBrandDrafter(d);
    expect(res.reports[0]).toMatchObject({ drafted: 1, stopped: null, failed: [{ slot_id: 's1', error_class: 'TrackedLinkError' }] });
    expect(w.saved.map((x) => x.slot_id)).toEqual(['s2']);
  });

  it('an offer draft that loses the slot archives the link it made', async () => {
    const w = world([slot('s1', { pillar: 'proof_offer' })], [good()]);
    const d = w.deps();
    d.store = { ...d.store, save: async () => ({ saved: false, reason: 'slot_taken' }) };
    await runBrandDrafter(d);
    expect(w.retired).toEqual(['link-1']);
  });

  it('a link that cannot be archived does not stop the other slots', async () => {
    const w = world([slot('s1', { pillar: 'proof_offer' }), slot('s2')], [good()]);
    const d = w.deps();
    const { save } = d.store;
    d.store = { ...d.store, save: async (x) => (x.slot_id === 's1' ? { saved: false, reason: 'slot_taken' } : save(x)) };
    d.links.retire = async () => { throw new Error('database down'); };
    const res = await runBrandDrafter(d);
    expect(res.failed).toEqual([]);
    expect(res.reports[0]).toMatchObject({ skipped: 1, drafted: 1 });
  });

  it('an offer draft whose save throws archives the link too, and the save\'s own error is what is reported', async () => {
    const w = world([slot('s1', { pillar: 'proof_offer' })], [good()]);
    const d = w.deps();
    d.store = { ...d.store, save: async () => { throw new RangeError('connection lost'); } };
    expect((await runBrandDrafter(d)).failed).toEqual([expect.objectContaining({ error_class: 'RangeError' })]);
    expect(w.retired).toEqual(['link-1']);
    d.links.retire = async () => { throw new Error('also down'); };
    expect((await runBrandDrafter(d)).failed).toEqual([expect.objectContaining({ error_class: 'RangeError' })]);
  });

  it('a number not in the source is caught: it becomes a [check: ...] placeholder and the check records why', async () => {
    const body = 'We rebuilt the intake review. The review used to take 5 days and now takes 2 days. Now the agent drafts and a person approves.';
    const reply = JSON.stringify({ title: 't', body, hashtags: [], sources: [{ sentence: 'The review used to take 5 days and now takes 2 days.', source_line: 'The review used to take 5 days.' }] });
    const w = world([slot('s1')], [reply]);
    await runBrandDrafter(w.deps());
    const meta = w.saved[0].metadata.draft as { placeholders: string[]; source_check: { ok: boolean; problems: Array<{ why: string; tokens: string[] }> } };
    expect(w.saved[0].body).toContain('now takes [check: 2] days');
    expect(meta.source_check.ok).toBe(false);
    expect(meta.source_check.problems).toEqual([expect.objectContaining({ why: 'not_in_line', tokens: ['2'] })]);
    expect(meta.placeholders).toEqual(['[check: 2]']);
  });

  it('a draft with a [placeholder] cannot be approved: the brand rule set blocks it until it is resolved', () => {
    const plan = buildSeedPlan();
    const rules: BrandGovernanceRules = { ...plan.rules, version: 2 };
    const review = (body: string) => checkContent({ body, disclosure: '', links: [], isPaid: false, aiGenerated: false, hasOffer: false, kinds: [] }, rules);
    expect(review('The review now takes [check: 2] days.').violations).toEqual(expect.arrayContaining([expect.objectContaining({ ruleId: 'bce-no-placeholder', severity: 'block' })]));
    expect(review('The review now takes [check: 2] days.').ok).toBe(false);
    expect(review('The review now takes 2 days.').ok).toBe(true);
  });

  it('a video slot posting without its clip is drafted as a standalone post in its fallback format, with business framing and one next step (BE5.4)', async () => {
    const body = 'Our team re-keys every intake form by hand.\nOperations leads at 20 to 200 person companies lose days to it.\nIn Monday\'s build we rebuilt the intake review.\nThe agent does: reads the form and drafts the review.\nA person keeps: the approval.';
    const reply = JSON.stringify({ ...JSON.parse(good(body)), framing: { business_problem: 'Our team re-keys every intake form by hand.', who_has_it: 'Operations leads at 20 to 200 person companies', agent_does: 'reads the form and drafts the review', person_keeps: 'the approval' } });
    const w = world([slot('s1', { format: 'image', fallback_format: 'image', state: 'needs_media', cta_audience: 'none' })], [reply]);
    await runBrandDrafter(w.deps());
    expect(w.saved[0]).toMatchObject({ content_type: 'image', destination_url: 'https://example.com/monday' });
    expect(w.saved[0].body.endsWith('Join the Monday build session.')).toBe(true); // cta none on a build video slot: the learner step
    expect(w.calls[0][0].content).toMatch(/VIDEO POST/);
    expect(w.calls[0][1].content).toMatch(/The video is not ready yet/);
    expect(w.saved[0].metadata.draft).toMatchObject({ needs_media: true, video: true, prompt_version: 'brand-video-draft-v1', cta_key: 'learner', framing: { check: { ok: true, missing: [], next_steps: 1 } } });
  });
});

describe('a video reply without the framing (BE5.4)', () => {
  it('is sent back once to add it; the fixed reply is saved with its framing', async () => {
    const body = 'Our team re-keys every intake form by hand.\nOperations leads lose days to it.\nThe agent does: reads the form.\nA person keeps: the approval.';
    const framing = { business_problem: 'Our team re-keys every intake form by hand.', who_has_it: 'Operations leads', agent_does: 'reads the form', person_keeps: 'the approval' };
    const w = world([slot('s1', { format: 'image', fallback_format: 'image', state: 'needs_media', cta_audience: 'business' })], [good(body), JSON.stringify({ ...JSON.parse(good(body)), framing })]);
    await runBrandDrafter(w.deps());
    expect(w.calls).toHaveLength(2);
    expect(w.calls[1][w.calls[1].length - 1].content).toMatch(/framing: required for a video post/);
    expect(w.saved[0].metadata.draft).toMatchObject({ video: true, framing: { fields: framing, check: { ok: true } } });
  });
});

describe('an invented name at the start of a sentence', () => {
  it('is wrapped as a placeholder in the saved draft', async () => {
    const body = 'Microsoft approved our method. The review used to take 5 days. Now the agent drafts and a person approves.';
    const reply = JSON.stringify({ title: 't', body, hashtags: [], sources: [{ sentence: 'The review used to take 5 days.', source_line: 'The review used to take 5 days.' }] });
    const w = world([slot('s1')], [reply]);
    await runBrandDrafter(w.deps());
    expect(w.saved[0].body.startsWith('[check: Microsoft] approved our method.')).toBe(true);
    expect((w.saved[0].metadata.draft as { source_check: { ok: boolean } }).source_check.ok).toBe(false);
  });
});

describe('failures leave the slot planned', () => {
  it('malformed output is repaired once; still malformed is logged with its error class and nothing is saved', async () => {
    const w = world([slot('s1')], ['not json at all', '{"title": "x"}']);
    const res = await runBrandDrafter(w.deps());
    expect(w.calls).toHaveLength(2);
    expect(w.calls[1].at(-1)?.content).toMatch(/Fix these problems/);
    expect(w.saved).toEqual([]);
    expect(res.reports[0].failed).toEqual([{ slot_id: 's1', error_class: 'MalformedDraft' }]);
    expect(lines().find((l) => l.event === 'brand_draft_failed')).toMatchObject({ outcome: 'failure', error_class: 'MalformedDraft', correlation_id: 'run-1' });
  });

  it('malformed then valid on the repair pass is drafted', async () => {
    const w = world([slot('s1')], ['{"body": 3}', good()]);
    const res = await runBrandDrafter(w.deps());
    expect(res.reports[0].drafted).toBe(1);
  });

  it('a timeout is classified, and two upstream failures in a row stop the brand for this run (circuit)', async () => {
    const timeout = Object.assign(new Error('Request timed out.'), { name: 'APIConnectionTimeoutError' });
    const w = world([slot('s1'), slot('s2'), slot('s3')], [timeout]);
    const res = await runBrandDrafter(w.deps());
    expect(CIRCUIT_AFTER).toBe(2);
    expect(res.reports[0]).toMatchObject({ stopped: 'circuit', failed: [{ slot_id: 's1', error_class: 'TimeoutError' }, { slot_id: 's2', error_class: 'TimeoutError' }] });
    expect(w.calls).toHaveLength(2);
    expect(w.saved).toEqual([]);
  });

  it('a rate limit is a RateLimitError, not a generic failure', async () => {
    const w = world([slot('s1')], [Object.assign(new Error('slow down'), { status: 429 })]);
    const res = await runBrandDrafter(w.deps());
    expect(res.reports[0].failed).toEqual([{ slot_id: 's1', error_class: 'RateLimitError' }]);
  });
});

describe('the daily cap', () => {
  it('stops the next draft and sends ONE email; a second run the same day sends none', async () => {
    const w = world([slot('s1'), slot('s2'), slot('s3')], [good()]);
    const tight = program({ daily_ai_cap_usd: 0.0005 }); // the first draft costs more than this
    const first = await runBrandDrafter(w.deps([tight]));
    expect(first.reports[0]).toMatchObject({ drafted: 1, stopped: 'cap', cap_email: 'sent' });
    expect(w.calls).toHaveLength(1);
    expect(w.sends).toEqual(['Brand drafting paused for today: daily AI limit reached']);
    const second = await runBrandDrafter(w.deps([tight]));
    expect(second.reports[0]).toMatchObject({ drafted: 0, stopped: 'cap', cap_email: 'skipped' });
    expect(w.sends).toHaveLength(1);
    expect(w.calls).toHaveLength(1);
  });
});

describe('stop guard R5: the cap email', () => {
  it.each(['blocked_by_kill_switch_unreadable', 'blocked_by_kill_switch'])('%s stub: the send callback reports ok:false (AutomatedSendBlocked), so the ledger never records it as sent', async (response) => {
    const w = world([slot('s1'), slot('s2')], [good()]);
    const results: Array<{ ok: boolean; errorClass?: string }> = [];
    const base = w.deps([program({ daily_ai_cap_usd: 0.0005 })]);
    const deps: DrafterDeps = {
      ...base,
      notify: {
        ...base.notify,
        sendMail: async () => ({ response }) as never,
        sendOnce: async (id, send) => {
          const r = (await send()) as { ok: boolean; errorClass?: string };
          results.push(r);
          return (r.ok
            ? { outcome: 'sent', ledgerId: 'l', idempotencyKey: id.businessEventId }
            : { outcome: 'failed', ledgerId: 'l', idempotencyKey: id.businessEventId, errorClass: r.errorClass ?? 'X', error: '' }) as never;
        },
      },
    };
    const res = await runBrandDrafter(deps);
    expect(results).toEqual([expect.objectContaining({ ok: false, errorClass: 'AutomatedSendBlocked' })]);
    expect(res.reports[0]).toMatchObject({ stopped: 'cap', cap_email: 'failed' });
  });
});

describe('idempotency and scope', () => {
  it('running twice drafts each slot once', async () => {
    const w = world([slot('s1'), slot('s2')], [good()]);
    await runBrandDrafter(w.deps());
    const second = await runBrandDrafter(w.deps());
    expect(w.saved.map((s) => s.slot_id)).toEqual(['s1', 's2']);
    expect(second.reports[0].drafted).toBe(0);
    expect(w.calls).toHaveLength(2);
  });

  it('a failure building the variant is logged with its class and the next slot is still drafted', async () => {
    const w = world([slot('s1'), slot('s2')], [good()]);
    const d = w.deps();
    let first = true;
    d.store = { ...d.store, finish: async () => { if (first) { first = false; throw Object.assign(new Error('db down'), { name: 'SequelizeConnectionError' }); } return { ok: true }; } };
    const res = await runBrandDrafter(d);
    expect(res.reports[0]).toMatchObject({ drafted: 2, failed: [] });
    expect(lines().find((l) => l.event === 'brand_draft_finish_failed')).toMatchObject({ error_class: 'SequelizeConnectionError', context: { item_id: 'item-s1' } });
  });

  it('a save that loses its guard is skipped and never finished', async () => {
    const w = world([slot('s1')], [good()]);
    const d = w.deps();
    d.store = { ...d.store, save: async () => ({ saved: false, reason: 'idea_changed' }) };
    const res = await runBrandDrafter(d);
    expect(res.reports[0]).toMatchObject({ drafted: 0, skipped: 1 });
    expect(w.finished).toEqual([]);
  });

  it('a disabled program is not drafted; a missing idea is skipped without a model call', async () => {
    const w = world([slot('s1', { idea_item_id: 'gone' })], [good()]);
    const res = await runBrandDrafter(w.deps([program({ enabled: false }), program()]));
    expect(res.reports).toHaveLength(1);
    expect(res.reports[0]).toMatchObject({ skipped: 1, drafted: 0 });
    expect(w.calls).toHaveLength(0);
  });
});

describe('source-line check (pure)', () => {
  const SRC = 'Acme cut its review from 20 days to 4.\nWe met on Tuesday.';
  it('a factual sentence with no source line, or citing a line not in the source, fails', () => {
    expect(checkSources('Acme cut its review to 4 days.', [], SRC).problems[0]).toMatchObject({ why: 'no_source_line' });
    expect(checkSources('Acme cut its review to 4 days.', [{ sentence: 'Acme cut its review to 4 days.', source_line: 'Acme cut its review to 4 days.' }], SRC).problems[0])
      .toMatchObject({ why: 'line_not_in_source' });
    expect(checkSources('Acme cut its review to 4 days.', [{ sentence: 'Acme cut its review to 4 days.', source_line: 'Acme cut its review from 20 days to 4.' }], SRC).ok).toBe(true);
  });
  it('digits are bounded: 20 is not supported by 2026, and an invented percentage is caught by the second reader', () => {
    expect(checkSources('It took 20 minutes.', [{ sentence: 'It took 20 minutes.', source_line: 'Built in 2026.' }], 'Built in 2026.').problems[0]).toMatchObject({ why: 'not_in_line', tokens: ['20'] });
    const r = checkSources('Most teams waste time.\nThat is 40% of the week.', [{ sentence: 'That is 40% of the week.', source_line: 'We met on Tuesday.' }], SRC);
    expect(r.ok).toBe(false);
    expect(r.body).toContain('[check: 40]%');
  });
  it('a name needs a source wherever it stands, including the start of a sentence', () => {
    for (const body of ['Microsoft approved our method.', 'Dana told me the agent works.']) {
      const r = checkSources(body, [], SRC);
      expect(r.ok).toBe(false);
      expect(r.problems[0]).toMatchObject({ why: 'no_source_line' });
    }
    expect(specificsOf('Acme Corp saw it on Tuesday.')).toEqual(expect.arrayContaining(['Acme', 'Corp', 'Tuesday']));
    expect(checkSources('Acme cut its review to 4 days.', [{ sentence: 'Acme cut its review to 4 days.', source_line: 'Acme cut its review from 20 days to 4.' }], SRC).ok).toBe(true);
    expect(specificsOf('Imagine the review took no time.')).toEqual([]);
  });
  it('names and date words need a source; ordinary openers, the brand and existing placeholders do not', () => {
    expect(specificsOf('We met Dana from Initech on Tuesday.')).toEqual(['Tuesday', 'Dana', 'Initech']);
    expect(specificsOf('Colaberry uses AI on LinkedIn.')).toEqual([]);
    expect(specificsOf('It took [number of] days.')).toEqual([]);
    const r = checkSources('It took [check: 4] days.', [], SRC);
    expect(r.ok).toBe(true);
    expect(r.body).toBe('It took [check: 4] days.');
  });
  it('parseDraft rejects extra keys, a fourth hashtag and non-JSON with named problems', () => {
    expect(parseDraft('nope')).toEqual({ ok: false, problems: ['The reply was not valid JSON.'] });
    const four = parseDraft(JSON.stringify({ title: 't', body: 'x'.repeat(30), hashtags: ['a1', 'b1', 'c1', 'd1'], sources: [] }));
    expect(four.ok).toBe(false);
    const extra = parseDraft(JSON.stringify({ title: 't', body: 'x'.repeat(30), hashtags: [], sources: [], cta: 'Buy now' }));
    expect(extra.ok).toBe(false);
  });
  it('parseDraft drops a hashtag that starts with a digit instead of failing the draft', () => {
    const r = parseDraft(JSON.stringify({ title: 't', body: 'x'.repeat(30), hashtags: ['#2027Goals', '#AI', 'SplitTheWork'], sources: [] }));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.draft.hashtags).toEqual(['#AI', 'SplitTheWork']);
    const none = parseDraft(JSON.stringify({ title: 't', body: 'x'.repeat(30), hashtags: ['#1', 42, ''], sources: [] }));
    expect(none.ok && none.draft.hashtags).toEqual([]);
    // Four usable hashtags are still over the cap: dropping is only for unusable ones.
    const four = parseDraft(JSON.stringify({ title: 't', body: 'x'.repeat(30), hashtags: ['#2027', 'a1', 'b1', 'c1', 'd1'], sources: [] }));
    expect(four.ok).toBe(false);
  });
  it('dropUnusableHashtags leaves a clean reply and non-objects untouched', () => {
    const clean = { hashtags: ['#AI'] };
    expect(dropUnusableHashtags(clean)).toBe(clean);
    expect(dropUnusableHashtags('x')).toBe('x');
    expect(dropUnusableHashtags(null)).toBe(null);
    expect(dropUnusableHashtags({ title: 't' })).toEqual({ title: 't' });
  });
});

describe('one approval process: each new draft goes into the shared queue (Ali, 2026-12-29)', () => {
  const reviewed = (w: ReturnType<typeof world>, review: DrafterDeps['review']) => ({ ...w.deps(), review });

  it('sends the saved draft for approval after its variant, and logs that it is in review', async () => {
    const w = world([slot('s1')], [good()]);
    const sent: string[] = [];
    const res = await runBrandDrafter(reviewed(w, async (id) => { sent.push(id); return { outcome: 'sent' }; }));
    expect(res.reports[0]).toMatchObject({ drafted: 1, failed: [] });
    expect(sent).toEqual(['item-s1']);
    expect(lines().find((l) => l.event === 'brand_draft_created')?.context).toMatchObject({ item_id: 'item-s1', review: 'sent' });
  });

  it('a refused send leaves the draft drafted and logs the refusal with its error class', async () => {
    const w = world([slot('s1')], [good()]);
    const res = await runBrandDrafter(reviewed(w, async () => ({ outcome: 'refused', refusal: { error_class: 'ValidationFailed', message: 'Validation failed: 1 blocking problem', at: NOW.toISOString(), revision: 2 } })));
    expect(res.reports[0]).toMatchObject({ drafted: 1, failed: [] });
    const refused = lines().find((l) => l.event === 'brand_draft_review_refused');
    expect(refused).toMatchObject({ error_class: 'ValidationFailed', context: { item_id: 'item-s1', message: 'Validation failed: 1 blocking problem' } });
    expect(lines().find((l) => l.event === 'brand_draft_created')?.context.review).toBe('refused');
  });

  it('an unexpected send error is logged with its class and the brand run goes on to the next slot', async () => {
    const w = world([slot('s1'), slot('s2', { slot_key: 'pm' })], [good()]);
    let first = true;
    const res = await runBrandDrafter(reviewed(w, async () => {
      if (first) { first = false; throw Object.assign(new Error('db down'), { name: 'SequelizeConnectionError' }); }
      return { outcome: 'sent' };
    }));
    expect(res.reports[0]).toMatchObject({ drafted: 2, failed: [] });
    expect(lines().find((l) => l.event === 'brand_draft_review_send_failed')).toMatchObject({ error_class: 'SequelizeConnectionError', context: { item_id: 'item-s1' } });
  });

  it('a draft whose variant step failed is not sent (the composer gate would refuse it)', async () => {
    const w = world([slot('s1')], [good()]);
    const d = reviewed(w, jest.fn(async () => ({ outcome: 'sent' as const })));
    d.store = { ...d.store, finish: async () => { throw Object.assign(new Error('db down'), { name: 'SequelizeConnectionError' }); } };
    await runBrandDrafter(d);
    expect(d.review).not.toHaveBeenCalled();
  });
});
