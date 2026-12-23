/** Release 5, W1: a post's tags. The lists, the refusals, and that two saves never undo each other. */
import { WorkflowError } from '../../content/contentWorkflowService';
import { POST_KINDS, postKindLabel, tagChoices } from '../postKinds';
import { invalidTag, saveTags, type PostTagStore, type PostTags, type TagPatch } from '../postTagStore';
import type { ProgramView } from '../programStore';

const BRAND = '280162e1-3e36-434a-a23c-342545777e1b';
const OTHER = '9a1f0000-0000-4000-8000-000000000002';
const LIVE = '8f3a2c11-0000-4000-8000-0000000000a1';
const DRAFT = '8f3a2c11-0000-4000-8000-0000000000a2';
const FIELDS = {
  pillars: [{ key: 'build', label: 'Build in public' }, { key: 'proof_offer' }, { label: 'no key' }, 'junk'],
  slot_grid: { slots: [{ format: 'text' }, { format: 'document', fallback_format: 'text' }, { format: '  ' }, {}] },
};
const program = (fields: Record<string, unknown> = FIELDS, brand_id = BRAND) => ({ id: 'p', tenant_id: 't', brand_id, updated_at: '', fields }) as ProgramView;

/** The same rule as the SQL upsert: a key is written only when it was sent. Keyed by post, like the table's primary key. */
function memoryStore(livePosts: Array<[string, string]> = [[BRAND, LIVE]]): PostTagStore & { rows: Map<string, PostTags>; writes: number } {
  const rows = new Map<string, PostTags>();
  const store = {
    rows, writes: 0,
    async isLivePost(brandId: string, id: string) { return livePosts.some(([b, i]) => b === brandId && i === id); },
    async upsert(_b: string, id: string, patch: TagPatch) {
      store.writes += 1;
      const was = rows.get(id) ?? { post_kind: null, pillar: null, format: null };
      const next = { ...was, ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) } as PostTags;
      rows.set(id, next);
      return next;
    },
  };
  return store;
}

describe('tagChoices', () => {
  it('offers every fixed kind, the program\'s own pillars and the formats its grid uses, sorted and unique', () => {
    const c = tagChoices(program());
    expect(c.post_kinds.map((k) => k.key)).toEqual(POST_KINDS.map((k) => k.key));
    expect(c.pillars).toEqual([{ key: 'build', label: 'Build in public' }, { key: 'proof_offer', label: 'Proof offer' }]);
    expect(c.formats).toEqual([{ key: 'document', label: 'Document' }, { key: 'text', label: 'Text' }]);
  });

  it('a program with no pillars or grid gives empty lists rather than guesses', () => {
    expect(tagChoices(program({}))).toMatchObject({ pillars: [], formats: [] });
    expect(tagChoices(program({ pillars: 'x', slot_grid: null }))).toMatchObject({ pillars: [], formats: [] });
  });

  it('names a kind by its label, and nothing for an unknown one', () => {
    expect(postKindLabel('teardown')).toBe('Workflow teardown');
    expect(postKindLabel('nope')).toBeNull();
    expect(postKindLabel(null)).toBeNull();
  });
});

describe('invalidTag', () => {
  it.each<[TagPatch, string | null]>([
    [{ post_kind: 'role_shift', pillar: 'build', format: 'document' }, null],
    [{ post_kind: null, pillar: null, format: null }, null],
    [{ post_kind: 'series' }, '"series" is not a kind of post this brand uses.'],
    [{ pillar: 'Build' }, '"Build" is not a pillar this brand uses.'],
    [{ format: 'video' }, '"video" is not a format this brand uses.'],
  ])('%j -> %s', (patch, expected) => expect(invalidTag(program(), patch)).toBe(expected));
});

describe('saveTags', () => {
  it('a valid save writes the sent keys and returns the row', async () => {
    const store = memoryStore();
    expect(await saveTags(program(), LIVE, { post_kind: 'role_shift' }, 'a1', store)).toEqual({ post_kind: 'role_shift', pillar: null, format: null });
  });

  it.each<[string, TagPatch]>([['an empty body', {}], ['an unknown kind', { post_kind: 'series' }], ['an unknown pillar', { pillar: 'nope' }], ['a format the grid lacks', { format: 'video' }]])(
    '%s is a 400 and nothing is written', async (_name, patch) => {
      const store = memoryStore();
      const err = await saveTags(program(), LIVE, patch, 'a1', store).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(WorkflowError);
      expect(err).toMatchObject({ status: 400, errorClass: 'ValidationError' });
      expect(store.writes).toBe(0);
    },
  );

  it('the same body twice leaves one row in the same state', async () => {
    const store = memoryStore();
    const first = await saveTags(program(), LIVE, { post_kind: 'teardown', format: 'text' }, 'a1', store);
    const second = await saveTags(program(), LIVE, { post_kind: 'teardown', format: 'text' }, 'a1', store);
    expect(second).toEqual(first);
    expect(store.rows.size).toBe(1);
  });

  it('setting the kind and then the format keeps both, and a null clears only its own key', async () => {
    const store = memoryStore();
    await saveTags(program(), LIVE, { post_kind: 'road_notes' }, 'a1', store);
    expect(await saveTags(program(), LIVE, { format: 'document' }, 'a1', store)).toEqual({ post_kind: 'road_notes', pillar: null, format: 'document' });
    expect(await saveTags(program(), LIVE, { post_kind: null }, 'a1', store)).toEqual({ post_kind: null, pillar: null, format: 'document' });
  });

  it.each([['an unpublished post', program(), DRAFT], ['another brand\'s live post', program(FIELDS, OTHER), LIVE]])('%s is a 404 and nothing is written', async (_n, p, id) => {
    const store = memoryStore([[BRAND, LIVE]]);
    await expect(saveTags(p, id, { post_kind: 'other' }, 'a1', store)).rejects.toMatchObject({ status: 404, errorClass: 'NotFound' });
    expect(store.writes).toBe(0);
  });
});
