import { crossPostMaster, type CrossPostBrief, type CrossPostStore } from '../crossPost';
import type { YoutubePackage } from '../youtubePackage';
import { handoffChecklist } from '../youtubeHandoff';

const LINKS = { description: 'https://enterprise.colaberry.ai/r/DESC2345', pinned: 'https://enterprise.colaberry.ai/r/PNND2345' };
const linker = async () => LINKS;
const CTX = { brand_name: 'Split the Work', playlists: ['The Split'], disclosure_line: 'Presented by my AI avatar.' };

function store(over: Partial<CrossPostBrief> = {}) {
  const b: CrossPostBrief = {
    series_name: 'The Split', host: 'avatar', format: 'short', hook: 'Invoices get re-keyed by hand', on_screen_text: ['Re-keying'],
    next_step: 'Join the Monday session.', length_s_min: 30, disclosure_line: 'Presented by my AI avatar.', status: 'delivered',
    tenant_id: 't-1', local_date: '2027-01-19', series_key: 'the_split', master_asset_id: 'asset-1', master_kind: 'video', content_item_id: 'item-1', item_status: 'draft', ...over,
  };
  const saved: YoutubePackage[] = [];
  const marks: Array<[string, string, string]> = [];
  const attached = new Set<string>();
  const s: CrossPostStore = {
    brief: jest.fn(async () => b),
    savePackage: jest.fn(async (_b, _id, pkg) => { saved.push(pkg); return true; }),
    markDraft: jest.fn(async (item, host, line) => { marks.push([item, host, line]); return true; }),
    attach: jest.fn(async (item, asset) => { const k = `${item}:${asset}`; const already = attached.has(k); attached.add(k); return { alreadyAttached: already }; }),
  };
  return { s, saved, marks, attached };
}

describe('crossPostMaster (BE6.3)', () => {
  it('stores the package, marks the draft avatar with its disclosure, then attaches the master', async () => {
    const { s, saved, marks } = store();
    const out = await crossPostMaster('brand-1', 'brief-1', s, CTX, linker);
    expect(out).toMatchObject({ linkedin: 'attached', content_item_id: 'item-1', note: null, package_check: { ok: true } });
    expect(saved[0].altered_or_synthetic).toBe(true);
    expect(marks).toEqual([['item-1', 'avatar', 'Presented by my AI avatar.']]);
    expect(s.attach).toHaveBeenCalledWith('item-1', 'asset-1');
  });

  it('the description and the pinned comment each carry their own link after the next step (BE7.1)', async () => {
    const { s, saved } = store();
    const spy = jest.fn(linker);
    await crossPostMaster('brand-1', 'brief-1', s, CTX, spy);
    expect(spy).toHaveBeenCalledWith({ tenantId: 't-1', brandId: 'brand-1', briefId: 'brief-1', localDate: '2027-01-19', seriesKey: 'the_split' });
    expect(saved[0].description).toContain(`Join the Monday session.\n${LINKS.description}`);
    expect(saved[0]).toMatchObject({ tracked_link: LINKS.description, pinned_link: LINKS.pinned, pinned_comment: `Join the Monday session.\n${LINKS.pinned}` });
    expect(handoffChecklist(saved[0]).slice(-1)).toEqual([{ step: 'On the published video, add this comment and pin it', value: saved[0].pinned_comment }]);
  });

  it('links that cannot be made never hold up the video: packaged and attached, and the check says what is missing', async () => {
    const err = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const { s, saved } = store();
    const out = await crossPostMaster('brand-1', 'brief-1', s, CTX, async () => { throw new Error('no domain'); });
    expect(out).toMatchObject({ linkedin: 'attached', package_check: { ok: false, problems: [{ rule: 'missing_link' }] } });
    expect(saved[0]).toMatchObject({ tracked_link: null, pinned_comment: null });
    expect(saved[0].description).not.toMatch(/null|undefined|http/);
    expect(handoffChecklist(saved[0]).some((c) => /pin it/.test(c.step))).toBe(false);
    expect(JSON.parse(err.mock.calls[0][0])).toMatchObject({ event: 'video_links_failed' });
    err.mockRestore();
  });

  it('running it again changes nothing new: same package, already attached', async () => {
    const { s, saved } = store();
    await crossPostMaster('brand-1', 'brief-1', s, CTX, linker);
    const again = await crossPostMaster('brand-1', 'brief-1', s, CTX, linker);
    expect(again!.linkedin).toBe('already_attached');
    expect(saved[1]).toEqual(saved[0]);
  });

  it('an approved post is left as approved: packaged, not marked, not attached', async () => {
    const { s } = store({ item_status: 'approved' });
    const out = await crossPostMaster('brand-1', 'brief-1', s, CTX, linker);
    expect(out).toMatchObject({ linkedin: 'not_editable', note: expect.stringMatching(/approved/) });
    expect(s.savePackage).toHaveBeenCalled();
    expect(s.markDraft).not.toHaveBeenCalled();
    expect(s.attach).not.toHaveBeenCalled();
  });

  it('a link master is packaged but not attached, and asks for the MP4', async () => {
    const { s } = store({ master_kind: 'link' });
    expect(await crossPostMaster('brand-1', 'brief-1', s, CTX, linker)).toMatchObject({ linkedin: 'link_master', note: expect.stringMatching(/MP4/) });
    expect(s.attach).not.toHaveBeenCalled();
  });

  it('a slot with no post yet, or a draft that changed under it, attaches nothing', async () => {
    const none = store({ content_item_id: null });
    expect((await crossPostMaster('b', 'x', none.s, CTX, linker))!.linkedin).toBe('no_post');
    const moved = store();
    (moved.s.markDraft as jest.Mock).mockResolvedValueOnce(false);
    expect((await crossPostMaster('b', 'x', moved.s, CTX, linker))!.linkedin).toBe('not_editable');
    expect(moved.s.attach).not.toHaveBeenCalled();
  });

  it('a brief that is not delivered, or missing, is skipped (null)', async () => {
    expect(await crossPostMaster('b', 'x', store({ status: 'ready' }).s, CTX, linker)).toBeNull();
    const gone = store();
    (gone.s.brief as jest.Mock).mockResolvedValueOnce(null);
    expect(await crossPostMaster('b', 'x', gone.s, CTX, linker)).toBeNull();
  });

  it('a failing attach is thrown to the caller after the draft was marked', async () => {
    const { s, marks } = store();
    (s.attach as jest.Mock).mockRejectedValueOnce(Object.assign(new Error('db down'), { name: 'SequelizeConnectionError' }));
    await expect(crossPostMaster('b', 'x', s, CTX, linker)).rejects.toThrow('db down');
    expect(marks).toHaveLength(1);
  });
});
