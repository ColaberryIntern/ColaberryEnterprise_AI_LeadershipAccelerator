/**
 * BE6.1 video briefs: the series cadence, the M0 Q3 capacity cap (4 Shorts, no long-form), the brief builder, the job
 * run twice, avatar script approval, and edit-after-approval invalidation. No DB: the memory store keeps the SQL
 * store's guards and the table's CHECK (videoBriefs.integration.test.ts proves them on Postgres).
 */
import { renderDigest, toneProblems } from '../approvalDigestMail';
import {
  ALTERNATION_ANCHOR, PRODUCER_CAPACITY, parseSeries, planWeekVideos, runsThisWeek, seriesDates, seriesForSlot, weekIndex,
  type SeriesDef, type VideoSlotIn,
} from '../series';
import { blockedTopicsIn, buildBrief, scriptHash, type BriefContext } from '../videoBriefBuild';
import { approveScript, briefWeeks, editScript, listBriefs, runVideoBriefs, videoSlotsOf, type BriefJobDeps } from '../videoBriefs';
import { BRAND, SHORT_C, clipSource, memoryBriefStore, seedProgram, slotKeyOf, type MemoryBriefStore } from './fixtures/briefFakes';

const FRIDAY_3PM = new Date('2026-12-11T21:00:00Z'); // Friday 3:00 PM Central
const NEXT_MONDAY = '2026-12-14'; // week index 49 (odd): Still Doing It By Hand? runs on Saturday
const { series: SERIES } = parseSeries(seedProgram().fields.series);
const ALI = { adminId: '44444444-4444-4444-8444-444444444444', email: 'ali@example.test' };

function deps(store: MemoryBriefStore, over: Partial<BriefJobDeps> = {}): BriefJobDeps & { lines: string[] } {
  const lines: string[] = [];
  return { now: () => FRIDAY_3PM, programs: async () => [seedProgram()], store, log: (l) => lines.push(l), correlationId: () => 'cid-1', lines, ...over };
}

function plannedWeek(store: MemoryBriefStore, monday = NEXT_MONDAY): void {
  const d = (n: number) => new Date(Date.parse(`${monday}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
  store.sources.set(slotKeyOf(d(1), 'pm'), clipSource('slot-tue', 'Invoices pile up before month end'));
  store.sources.set(slotKeyOf(d(2), 'pm'), clipSource('slot-wed', 'Who signs off on a flagged invoice'));
  store.sources.set(slotKeyOf(d(4), 'pm'), clipSource('slot-fri', 'Closing the books two days sooner'));
  store.sources.set(slotKeyOf(d(3), 'pm'), { slot_id: 'slot-thu', idea: null, framing: null });
  store.shortCRef = { ...SHORT_C, session_date: monday };
}

beforeEach(() => { jest.spyOn(console, 'log').mockImplementation(() => undefined); });
afterEach(() => jest.restoreAllMocks());

describe('series registry and cadence', () => {
  it('reads the six seeded series, with This Week in AI marked as reusing the Shorts plan', () => {
    const { series, problems } = parseSeries(seedProgram().fields.series);
    expect(problems).toEqual([]);
    expect(series.map((s) => s.key)).toEqual(['monday_build', 'build_clips', 'this_week_in_ai', 'the_split', 'still_by_hand', 'on_the_road']);
    expect(series.find((s) => s.key === 'monday_build')).toMatchObject({ format: 'long_form', seconds: [480, 900] });
    expect(series.find((s) => s.key === 'this_week_in_ai')).toMatchObject({ host: 'avatar', existing_plan: expect.stringContaining('weeklyLive') });
    expect(series.find((s) => s.key === 'the_split')).toMatchObject({ host: 'avatar', host_flexible: true });
  });

  it('failure path: a series it cannot read is reported and left out, never guessed', () => {
    const out = parseSeries([{ key: 'x', cadence: 'sometimes', host: 'real' }, { cadence: 'weekly' }, { key: 'y', cadence: 'weekly', host: 'robot' }, 'nope']);
    expect(out.series).toEqual([]);
    expect(out.problems).toEqual(['x: unknown cadence "sometimes"', 'series 2: no key', 'y: unknown host "robot"', 'series 4: no key']);
    expect(parseSeries(null)).toEqual({ series: [], problems: [] });
    expect(parseSeries({}).problems).toEqual(['series is not a list']);
  });

  it('every other week: The Split and Still Doing It By Hand? take turns on Saturday, one per week', () => {
    const split = SERIES.find((s) => s.key === 'the_split') as SeriesDef;
    const still = SERIES.find((s) => s.key === 'still_by_hand') as SeriesDef;
    expect(weekIndex(ALTERNATION_ANCHOR)).toBe(0);
    for (const monday of ['2026-12-07', '2026-12-14', '2026-12-21', '2026-12-28', '2027-01-04']) {
      expect(runsThisWeek(split, SERIES, monday)).not.toBe(runsThisWeek(still, SERIES, monday));
    }
    expect(runsThisWeek(split, SERIES, '2026-12-21')).toBe(true); // week 50, even
    expect(runsThisWeek(still, SERIES, NEXT_MONDAY)).toBe(true); // week 49, odd
    expect(seriesDates(still, SERIES, NEXT_MONDAY)).toEqual(['2026-12-19']);
    expect(seriesDates(split, SERIES, NEXT_MONDAY)).toEqual([]);
  });

  it('weekly, three a week and around events', () => {
    const by = (k: string) => SERIES.find((s) => s.key === k) as SeriesDef;
    expect(seriesDates(by('this_week_in_ai'), SERIES, NEXT_MONDAY)).toEqual(['2026-12-17']);
    expect(seriesDates(by('build_clips'), SERIES, NEXT_MONDAY)).toEqual(['2026-12-14', '2026-12-15', '2026-12-18']);
    expect(seriesDates(by('on_the_road'), SERIES, NEXT_MONDAY)).toEqual([]);
    expect(() => weekIndex('2026-12-15')).toThrow(RangeError);
  });

  it('maps grid slots to series: a pipe alternates, a Monday-session clip is a build clip, anything else is none', () => {
    const slot = (source: string | null): VideoSlotIn => ({ local_date: '2026-12-19', slot_key: 'pm', day: 'sat', source, label: null, cta_audience: null });
    expect(seriesForSlot(slot('series.the_split|series.still_by_hand'), SERIES, NEXT_MONDAY)?.key).toBe('still_by_hand');
    expect(seriesForSlot(slot('series.the_split|series.still_by_hand'), SERIES, '2026-12-21')?.key).toBe('the_split');
    expect(seriesForSlot(slot('monday_session.clip_hook'), SERIES, NEXT_MONDAY)?.key).toBe('build_clips');
    expect(seriesForSlot(slot('shipped_work'), SERIES, NEXT_MONDAY)).toBeNull();
    expect(seriesForSlot(slot(null), SERIES, NEXT_MONDAY)).toBeNull();
  });
});

describe('capacity (M0 Q3: 4 Shorts a week, no long-form)', () => {
  const slots = videoSlotsOf(seedProgram(), NEXT_MONDAY);

  it('the seeded grid has six video slots; the plan briefs four and the other two keep their fallback, with why', () => {
    expect(slots.map((s) => s.day)).toEqual(['mon', 'tue', 'wed', 'thu', 'fri', 'sat']);
    const plan = planWeekVideos(slots, SERIES, NEXT_MONDAY);
    expect(PRODUCER_CAPACITY).toEqual({ shorts: 4, long_form: 0 });
    expect(plan.picks.map((p) => `${p.day}:${p.series.key}`)).toEqual(['thu:this_week_in_ai', 'tue:build_clips', 'wed:build_clips', 'fri:build_clips']);
    expect(plan.drops.map((d) => `${d.day}:${d.series_key}`)).toEqual(['sat:still_by_hand', 'mon:build_clips']);
    for (const d of plan.drops) expect(d.why).toMatch(/over the 4 Shorts a week/);
  });

  it('never more than capacity, whatever it is; long-form is never briefed at zero capacity', () => {
    for (const shorts of [0, 1, 2, 3, 4, 5, 6, 9]) {
      const plan = planWeekVideos(slots, SERIES, NEXT_MONDAY, { shorts, long_form: 0 });
      expect(plan.picks).toHaveLength(Math.min(shorts, 6));
      expect(plan.picks.length + plan.drops.length).toBe(6);
    }
    const longSlot: VideoSlotIn = { local_date: '2026-12-16', slot_key: 'yt', day: 'wed', source: 'series.monday_build', label: null, cta_audience: null };
    const plan = planWeekVideos([longSlot], SERIES, NEXT_MONDAY);
    expect(plan.picks).toEqual([]);
    expect(plan.drops[0].why).toBe('no long-form capacity yet (M0 Q3)');
    expect(planWeekVideos([longSlot], SERIES, NEXT_MONDAY, { shorts: 4, long_form: 1 }).picks).toHaveLength(1);
  });

  it('keeps the avatar share at or under half and keeps a place for a real-host video', () => {
    const avatarOnly: VideoSlotIn[] = ['2026-12-17', '2026-12-19'].map((d, i) => ({ local_date: d, slot_key: 'pm', day: i ? 'sat' : 'thu', source: i ? 'series.still_by_hand' : 'series.this_week_in_ai', label: null, cta_audience: null }));
    const two = planWeekVideos(avatarOnly, SERIES, NEXT_MONDAY, { shorts: 2, long_form: 0 });
    expect(two.picks.map((p) => p.series.key)).toEqual(['this_week_in_ai']);
    expect(two.drops[0].why).toMatch(/avatar share would pass 50%/);
    // Two avatar series that both outrank the real clip, a share rule that would allow both, and 2 places: the second
    // avatar gives its place to the real-host video (min_real_host 1).
    const twiA = SERIES.find((s) => s.key === 'this_week_in_ai') as SeriesDef;
    const series = [...SERIES, { ...twiA, key: 'avatar_two', days: ['sat'] }];
    const slotsTwo: VideoSlotIn[] = [
      { local_date: '2026-12-17', slot_key: 'pm', day: 'thu', source: 'series.this_week_in_ai', label: null, cta_audience: null },
      { local_date: '2026-12-19', slot_key: 'pm', day: 'sat', source: 'series.avatar_two', label: null, cta_audience: null },
      { local_date: '2026-12-15', slot_key: 'pm', day: 'tue', source: 'monday_session.clip_hook', label: null, cta_audience: null },
    ];
    const kept = planWeekVideos(slotsTwo, series, NEXT_MONDAY, { shorts: 2, long_form: 0 }, { max_share: 1, min_real_host: 1 });
    expect(kept.picks.map((p) => p.series.key)).toEqual(['this_week_in_ai', 'build_clips']);
    expect(kept.drops).toEqual([expect.objectContaining({ series_key: 'avatar_two', why: 'the place is kept for a real-host video' })]);
    // With no real-host slot at all, nothing is held back.
    expect(planWeekVideos(slotsTwo.slice(0, 2), series, NEXT_MONDAY, { shorts: 2, long_form: 0 }, { max_share: 1, min_real_host: 1 }).picks).toHaveLength(2);
  });
});

describe('the brief', () => {
  const ctx = (over: Partial<BriefContext> = {}): BriefContext => ({
    ctas: { learner: { text: 'Join the Monday build.' }, business: { text: 'Book a working session.' } },
    disclosure_line: 'Presented by my AI avatar.', blocked_topics: ['health', 'legal', 'personal finance'], short_c: SHORT_C, ...over,
  });
  const plan = planWeekVideos(videoSlotsOf(seedProgram(), NEXT_MONDAY), SERIES, NEXT_MONDAY);
  const thu = plan.picks[0];
  const tue = plan.picks[1];

  it('This Week in AI is written from Short C, waits on Ali, carries the disclosure and the proof links', () => {
    const out = buildBrief(thu, { slot_id: 'slot-thu', idea: null, framing: null }, ctx());
    if (!out.brief) throw new Error(out.why);
    expect(out.brief).toMatchObject({
      series_key: 'this_week_in_ai', host: 'avatar', script_kind: 'script', status: 'waiting_on_ali', aspect_ratio: '9:16',
      length_s_min: 60, length_s_max: 90, due_date: '2026-12-16', next_step: 'Join the Monday build.', hook: SHORT_C.title,
      source_links: ['https://example.test/v1', 'https://example.test/v2'], disclosure_line: 'Presented by my AI avatar.', blocked_topics: [],
    });
    expect(out.brief.script).toContain('1. A model that plans a week of work (revolutionary)');
    expect(out.brief.script).toContain(`The turn: ${SHORT_C.ending}`);
    expect(out.brief.on_screen_text[out.brief.on_screen_text.length - 1]).toBe('Presented by my AI avatar.');
    expect(out.brief.script_hash).toBe(scriptHash(out.brief.script));
  });

  it('no second plan: without a Short C this week, This Week in AI gets no brief and says why', () => {
    const out = buildBrief(thu, { slot_id: 'slot-thu', idea: null, framing: null }, ctx({ short_c: null }));
    expect(out.brief).toBeNull();
    expect('why' in out && out.why).toMatch(/no Short C is planned for this week yet/);
  });

  it('a build clip is a real-host outline from the stored framing, released to producers at once', () => {
    const out = buildBrief(tue, clipSource('slot-tue', 'Invoices pile up before month end'), ctx());
    if (!out.brief) throw new Error(out.why);
    expect(out.brief).toMatchObject({ host: 'real', script_kind: 'outline', status: 'ready', disclosure_line: null, next_step: 'Book a working session.', due_date: '2026-12-14' });
    expect(out.brief.script.split('\n')).toEqual([
      'Problem: Invoices pile up before month end', 'Who has it: Operations leads', 'The agent does: Reads every invoice and flags the odd ones',
      'A person keeps: The call on what gets paid', 'Next step: Book a working session.',
    ]);
  });

  it('boundary: a slot with no idea and no framing gets no brief', () => {
    expect(buildBrief(tue, { slot_id: 'slot-tue', idea: null, framing: null }, ctx()).brief).toBeNull();
  });

  it('flags a blocked avatar topic by whole word, any case', () => {
    expect(blockedTopicsIn('Your Personal  Finance and health plan', ['health', 'personal finance', 'legal'])).toEqual(['health', 'personal finance']);
    expect(blockedTopicsIn('Healthy pipelines, paralegal work', ['health', 'legal'])).toEqual([]);
  });
});

describe('runVideoBriefs', () => {
  it('Friday writes next week\'s four briefs; a second run writes nothing and changes nothing', async () => {
    const store = memoryBriefStore();
    plannedWeek(store);
    const d = deps(store);
    const [first] = await runVideoBriefs('weekly', d);
    expect(first).toMatchObject({ weeks: [NEXT_MONDAY], written: 4, existing: 0 });
    expect(first.skipped.map((s) => s.local_date)).toEqual(['2026-12-19', '2026-12-14']);
    const snapshot = JSON.stringify([...store.rows.values()]);
    const [second] = await runVideoBriefs('weekly', d);
    expect(second).toMatchObject({ written: 0, existing: 4 });
    expect(JSON.stringify([...store.rows.values()])).toBe(snapshot);
    const briefs = await listBriefs(BRAND, NEXT_MONDAY, store);
    expect(briefs.map((b) => `${b.local_date}:${b.series_key}:${b.status}`)).toEqual([
      '2026-12-15:build_clips:ready', '2026-12-16:build_clips:ready', '2026-12-17:this_week_in_ai:waiting_on_ali', '2026-12-18:build_clips:ready',
    ]);
    expect(store.shortCCalls[0]).toEqual([NEXT_MONDAY, '2026-12-17']);
  });

  it('the daily run fills a brief Friday could not write, and leaves the rest alone', async () => {
    const store = memoryBriefStore();
    plannedWeek(store);
    store.shortCRef = null;
    const [fri] = await runVideoBriefs('weekly', deps(store));
    expect(fri.written).toBe(3);
    expect(fri.skipped.some((s) => /Short C/.test(s.why))).toBe(true);
    store.shortCRef = { ...SHORT_C, session_date: NEXT_MONDAY };
    const monday6am = new Date('2026-12-14T12:00:00Z');
    const [daily] = await runVideoBriefs('daily', deps(store, { now: () => monday6am }));
    expect(daily.weeks).toEqual([NEXT_MONDAY, '2026-12-21']);
    expect(daily).toMatchObject({ written: 1, existing: 3 });
  });

  it('boundary: slots dated today or earlier get no brief', async () => {
    const store = memoryBriefStore();
    plannedWeek(store);
    const thursday = new Date('2026-12-17T12:00:00Z');
    const [r] = await runVideoBriefs('daily', deps(store, { now: () => thursday }));
    expect([...store.rows.values()].map((b) => b.local_date)).toEqual(['2026-12-18']);
    expect(r.written).toBe(1);
  });

  it('skips a disabled program, and a store failure is logged with its class while the next brand still runs', async () => {
    const store = memoryBriefStore();
    plannedWeek(store);
    const other = { ...seedProgram(), brand_id: '55555555-5555-4555-8555-555555555555', fields: { ...seedProgram().fields, enabled: false } };
    const broken = memoryBriefStore();
    broken.slotSources = async () => { throw Object.assign(new Error('db down'), { name: 'SequelizeConnectionError' }); };
    const d = deps(store, { programs: async () => [other, seedProgram()] });
    expect(await runVideoBriefs('weekly', d)).toHaveLength(1);
    const failing = deps(broken, { programs: async () => [seedProgram()] });
    const [r] = await runVideoBriefs('weekly', failing);
    expect(r.error_class).toBe('SequelizeConnectionError');
    expect(failing.lines.some((l) => l.includes('brand_video_briefs_failed') && l.includes('"correlation_id":"cid-1"'))).toBe(true);
  });

  it('briefWeeks: Friday is next week; the daily run is this week and next', () => {
    expect(briefWeeks('weekly', '2026-12-11')).toEqual(['2026-12-14']);
    expect(briefWeeks('daily', '2026-12-13')).toEqual(['2026-12-07', '2026-12-14']);
  });
});

describe('script approval (BCE-41)', () => {
  async function written(): Promise<{ store: MemoryBriefStore; avatarId: string; realId: string }> {
    const store = memoryBriefStore();
    plannedWeek(store);
    await runVideoBriefs('weekly', deps(store));
    const all = await listBriefs(BRAND, NEXT_MONDAY, store);
    return { store, avatarId: all.find((b) => b.host === 'avatar')!.id, realId: all.find((b) => b.host === 'real')!.id };
  }

  it('approving the script Ali read releases the brief; approving it again is already-approved', async () => {
    const { store, avatarId } = await written();
    const before = (await store.get(BRAND, avatarId))!;
    const out = await approveScript(BRAND, avatarId, before.script_hash, ALI, store);
    expect(out.already).toBe(false);
    expect(out.brief).toMatchObject({ status: 'ready', script_approved: true });
    expect((await approveScript(BRAND, avatarId, before.script_hash, ALI, store)).already).toBe(true);
  });

  it('an approval for a script Ali did not read is refused (StaleScript), and nothing is released', async () => {
    const { store, avatarId } = await written();
    const write = jest.spyOn(store, 'approve');
    await expect(approveScript(BRAND, avatarId, scriptHash('some other words'), ALI, store)).rejects.toMatchObject({ status: 409, errorClass: 'StaleScript' });
    expect(write).not.toHaveBeenCalled(); // refused before any write, not only by the store's guard
    expect((await store.get(BRAND, avatarId))!.status).toBe('waiting_on_ali');
  });

  it('edit after approval invalidates: back to waiting on Ali, approval cleared; the new script can then be approved', async () => {
    const { store, avatarId } = await written();
    const b = (await store.get(BRAND, avatarId))!;
    await approveScript(BRAND, avatarId, b.script_hash, ALI, store);
    const edited = await editScript(BRAND, avatarId, b.script_hash, `${b.script}\nOne more line.`, store);
    expect(edited.invalidated).toBe(true);
    expect(edited.brief).toMatchObject({ status: 'waiting_on_ali', script_approved: false, script_approved_at: null });
    expect((await store.waitingScripts(BRAND, NEXT_MONDAY)).map((x) => x.id)).toEqual([avatarId]);
    await expect(approveScript(BRAND, avatarId, b.script_hash, ALI, store)).rejects.toMatchObject({ errorClass: 'StaleScript' });
    expect((await approveScript(BRAND, avatarId, edited.brief.script_hash, ALI, store)).brief.status).toBe('ready');
  });

  it('a script naming a blocked topic cannot be approved until it is changed', async () => {
    const { store, avatarId } = await written();
    const b = (await store.get(BRAND, avatarId))!;
    const bad = await editScript(BRAND, avatarId, b.script_hash, `${b.script}\nAnd what it means for your health.`, store);
    expect(bad.brief.blocked_topics).toEqual(['health']);
    await expect(approveScript(BRAND, avatarId, bad.brief.script_hash, ALI, store)).rejects.toMatchObject({ errorClass: 'AvatarBlockedTopic' });
    const fixed = await editScript(BRAND, avatarId, bad.brief.script_hash, b.script, store);
    expect(fixed.brief.blocked_topics).toEqual([]);
    expect((await approveScript(BRAND, avatarId, fixed.brief.script_hash, ALI, store)).brief.status).toBe('ready');
  });

  it('the store refuses a released avatar brief with no approval at all, as the table CHECK does (NULL-safe)', async () => {
    const store = memoryBriefStore();
    const plan = planWeekVideos(videoSlotsOf(seedProgram(), NEXT_MONDAY), SERIES, NEXT_MONDAY);
    const built = buildBrief(plan.picks[0], { slot_id: null, idea: null, framing: null }, { ctas: {}, disclosure_line: '', blocked_topics: [], short_c: SHORT_C });
    if (!built.brief) throw new Error(built.why);
    await expect(store.insert('t', BRAND, { ...built.brief, status: 'ready' })).rejects.toThrow(/ck_video_briefs_avatar_release/);
    expect(await store.insert('t', BRAND, built.brief)).toEqual(expect.any(String)); // waiting on Ali is allowed
  });

  it('real-host briefs: no script approval; an edit keeps them released; stale and missing are refused', async () => {
    const { store, realId, avatarId } = await written();
    const r = (await store.get(BRAND, realId))!;
    await expect(approveScript(BRAND, realId, r.script_hash, ALI, store)).rejects.toMatchObject({ errorClass: 'NotAvatar' });
    const e = await editScript(BRAND, realId, r.script_hash, 'Problem: a better outline', store);
    expect(e).toMatchObject({ invalidated: false, brief: { status: 'ready' } });
    await expect(editScript(BRAND, realId, r.script_hash, 'again', store)).rejects.toMatchObject({ errorClass: 'StaleScript' });
    await expect(approveScript(BRAND, '00000000-0000-4000-8000-999999999999', r.script_hash, ALI, store)).rejects.toMatchObject({ status: 404 });
    await expect(approveScript('66666666-6666-4666-8666-666666666666', avatarId, r.script_hash, ALI, store)).rejects.toMatchObject({ status: 404 });
    const same = (await store.get(BRAND, realId))!;
    expect((await editScript(BRAND, realId, same.script_hash, `  ${same.script}  `, store)).invalidated).toBe(false);
  });
});

describe('the evening email lists the scripts waiting on Ali', () => {
  const approvedEntry = { grid: { slot_key: 'am', local_time: '07:45', label: 'Workflow teardown', pillar: 'teardown', format: 'document' }, slot: { state: 'approved', item: { id: 'i', body: 'x' } }, links: {} } as never;
  const script = { local_date: '2026-12-17', series_name: 'This Week in AI', script: 'This Week in AI. Agents booked the meeting.', due_date: '2026-12-16', blocked_topics: [] };

  it('all posts approved but a script waits: no "Nothing to do", the script in full, the tab link', () => {
    const mail = renderDigest({ brandName: 'Split the Work', date: '2026-12-15', entries: [approvedEntry], queueUrl: 'https://example.test/q', scripts: [script] });
    expect(mail.text).not.toContain('Nothing to do');
    expect(mail.text).toContain('Video scripts waiting on you: 1.');
    expect(mail.text).toContain('Script 1. This Week in AI, Thursday, December 17. The producers need it by Wednesday, December 16.');
    expect(mail.text).toContain('This Week in AI. Agents booked the meeting.');
    expect(mail.text).toContain('Approve or edit scripts: https://example.test/q');
    expect(toneProblems(mail, [script.script])).toEqual([]);
  });

  it('no scripts: the mail is unchanged', () => {
    const mail = renderDigest({ brandName: 'Split the Work', date: '2026-12-15', entries: [approvedEntry], queueUrl: 'https://example.test/q' });
    expect(mail.text).toBe('All 1 posts for Tuesday, December 15 (7:45 AM Central) are approved. Nothing to do.\n\nQueue: https://example.test/q\n');
  });

  it('a script with a blocked topic says so', () => {
    const mail = renderDigest({ brandName: 'B', date: '2026-12-15', entries: [approvedEntry], queueUrl: 'q', scripts: [{ ...script, blocked_topics: ['health'] }] });
    expect(mail.text).toContain('It names a topic the avatar never covers (health). Change it before approving.');
  });
});
