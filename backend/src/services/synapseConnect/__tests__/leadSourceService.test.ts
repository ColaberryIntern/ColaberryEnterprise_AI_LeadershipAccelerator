import QRCode from 'qrcode';
import {
  CODE_ALPHABET,
  CODE_ATTEMPTS,
  Deps,
  LeadSourceError,
  QR_OPTIONS,
  activateSource,
  centralDate,
  connectUrl,
  createSource,
  deactivateAll,
  generateCode,
  getCurrentSource,
  listSources,
  qrSvg,
  resolveCode,
  slugify,
  startWalk,
  walkName,
} from '../leadSourceService';
import { FieldSourceRow, InsertResult, LeadSourceStore, NewFieldSource } from '../leadSourceStore';

/**
 * SC1.2: leadSourceService rules against an in-memory store that enforces the same unique keys as the DDL
 * (slug, code, one default, one active per created_by).
 */
const ALI = '11111111-1111-4111-8111-111111111111';
const RAM = '22222222-2222-4222-8222-222222222222';
const REGISTRY = '99999999-9999-4999-8999-999999999999';
const BASE = 'https://enterprise.colaberry.ai';

function memoryStore(seedDefault = true) {
  const rows: FieldSourceRow[] = [];
  let n = 0;
  const blank = { city: null, area: null, starts_on: null, ends_on: null, audience: null, primary_objective: null, secondary_objective: null, follow_up_preference: null, brand_event_id: null };
  if (seedDefault) rows.push({ ...blank, id: 'default', slug: 'printed-card', code: 'card', name: 'Printed business card', kind: 'standing', lead_source_id: REGISTRY, is_default: true, is_active: false, created_by: null, created_at: new Date(0) });
  const checkOneActive = (): void => {
    const by = rows.filter((r) => r.is_active).map((r) => r.created_by);
    if (new Set(by).size !== by.length) throw new Error('uq_field_lead_sources_one_active violated');
  };
  const store: LeadSourceStore & { rows: FieldSourceRow[]; inserts: number } = {
    rows,
    inserts: 0,
    async findBySlug(slug) { return rows.find((r) => r.slug === slug) || null; },
    async findByCode(code) { return rows.find((r) => r.code === code) || null; },
    async findById(id) { return rows.find((r) => r.id === id) || null; },
    async findDefault() { return rows.find((r) => r.is_default) || null; },
    async findActive(adminId) { return rows.find((r) => r.created_by === adminId && r.is_active) || null; },
    async list(limit) { return [...rows].sort((a, b) => Number(b.is_default) - Number(a.is_default) || +b.created_at - +a.created_at).slice(0, limit); },
    async insert(row: NewFieldSource): Promise<InsertResult> {
      store.inserts++;
      if (rows.some((r) => r.slug === row.slug)) return { conflict: 'slug' };
      if (rows.some((r) => r.code === row.code)) return { conflict: 'code' };
      const full: FieldSourceRow = { ...row, id: `s${++n}`, is_default: false, is_active: false, created_at: new Date(1000 + n) };
      rows.push(full);
      return { row: full };
    },
    async activate(adminId, id) {
      for (const r of rows) if (r.created_by === adminId && r.id !== id) r.is_active = false;
      const t = rows.find((r) => r.id === id && r.created_by === adminId);
      if (t) t.is_active = true;
      checkOneActive();
    },
    async deactivateAll(adminId) { for (const r of rows) if (r.created_by === adminId) r.is_active = false; },
  };
  return store;
}

const at = (iso: string) => new Date(iso);
function deps(store = memoryStore(), now = at('2026-12-28T18:00:00Z'), codes?: string[]): Deps {
  let i = 0;
  return { store, now: () => now, code: () => (codes ? codes[Math.min(i++, codes.length - 1)] : generateCode()) };
}

describe('create', () => {
  it('creates an event with its fields, linked to the registry source, owned by the admin', async () => {
    const d = deps();
    const { source, created } = await createSource({ name: 'Dallas AI Summit', kind: 'event', city: 'Dallas', starts_on: '2027-01-14', ends_on: '2027-01-15', primary_objective: 'leads' }, ALI, d);
    expect(created).toBe(true);
    expect(source).toMatchObject({ slug: 'dallas-ai-summit-2027-01-14', kind: 'event', city: 'Dallas', lead_source_id: REGISTRY, created_by: ALI, is_active: false, is_default: false });
    expect(source.code).toMatch(new RegExp(`^[${CODE_ALPHABET}]{6}$`));
  });

  it('create twice returns one row (same name, same Central date)', async () => {
    const d = deps();
    const a = await createSource({ name: 'Chamber Breakfast', kind: 'meeting' }, ALI, d);
    const b = await createSource({ name: 'Chamber  breakfast ', kind: 'meeting' }, ALI, d);
    expect(b).toEqual({ source: a.source, created: false });
    expect((d.store as ReturnType<typeof memoryStore>).rows.filter((r) => !r.is_default)).toHaveLength(1);
    expect((d.store as ReturnType<typeof memoryStore>).inserts).toBe(1); // the second create finds the row; no insert, no code drawn
  });

  it('the same name on a different Central date is a new source', async () => {
    const store = memoryStore();
    await createSource({ name: 'Office hours', kind: 'meeting' }, ALI, deps(store, at('2026-12-28T18:00:00Z')));
    const next = await createSource({ name: 'Office hours', kind: 'meeting' }, ALI, deps(store, at('2026-12-29T18:00:00Z')));
    expect(next.created).toBe(true);
    expect(store.rows.map((r) => r.slug)).toEqual(['printed-card', 'office-hours-2026-12-28', 'office-hours-2026-12-29']);
  });

  it('a short-code collision draws a new code; slugs and codes stay unique', async () => {
    const d = deps(memoryStore(), undefined, ['card', 'abc234']);
    const { source } = await createSource({ name: 'Walk test', kind: 'event' }, ALI, d);
    expect(source.code).toBe('abc234');
  });

  it(`gives up after ${CODE_ATTEMPTS} code collisions with CodeSpaceExhausted`, async () => {
    const store = memoryStore();
    await expect(createSource({ name: 'X', kind: 'event' }, ALI, deps(store, undefined, ['card']))).rejects.toMatchObject({ errorClass: 'CodeSpaceExhausted' });
    expect(store.inserts).toBe(CODE_ATTEMPTS);
  });

  it('a slug race (inserted by another request between find and insert) returns that row', async () => {
    const store = memoryStore();
    const raced: FieldSourceRow = { ...store.rows[0], id: 'raced', slug: 'late-event-2026-12-28', code: 'zzz222', is_default: false, kind: 'event', name: 'Late event', created_by: RAM };
    const realFind = store.findBySlug;
    let calls = 0;
    store.findBySlug = async (slug) => (++calls === 1 ? null : realFind(slug));
    store.rows.push(raced);
    expect(await createSource({ name: 'Late event', kind: 'event' }, ALI, deps(store))).toEqual({ source: raced, created: false });
  });

  it.each([
    [{ kind: 'event' }, 'name'],
    [{ name: 'A', kind: 'party' }, 'kind'],
    [{ name: 'A', kind: 'event', starts_on: '2027-02-02', ends_on: '2027-02-01' }, 'ends_on'],
    [{ name: 'A', kind: 'event', starts_on: '14 Jan' }, 'starts_on'],
    [{ name: 'x'.repeat(201), kind: 'event' }, 'name'],
    [{ name: 'A', kind: 'event', is_default: true }, 'is_default'],
    [{ name: '   ', kind: 'event' }, 'name'],
  ])('rejects malformed input %j (%s) with ValidationError and writes nothing', async (input, field) => {
    const store = memoryStore();
    const err = await createSource(input, ALI, deps(store)).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LeadSourceError);
    expect((err as LeadSourceError).errorClass).toBe('ValidationError');
    expect((err as Error).message).toMatch(new RegExp(field === 'is_default' ? 'is_default|Unrecognized|unrecognized' : field));
    expect(store.inserts).toBe(0);
  });

  it('a standing source has no date in its slug', async () => {
    const { source } = await createSource({ name: 'Office lobby QR', kind: 'standing' }, ALI, deps());
    expect(source.slug).toBe('office-lobby-qr');
  });
});

describe('walk naming (Central time)', () => {
  it('23:59 Central on Dec 28 is still Dec 28', async () => {
    const now = at('2026-12-29T05:59:00Z');
    expect(centralDate(now)).toBe('2026-12-28');
    const { source } = await startWalk({ area: 'Deep Ellum' }, ALI, deps(memoryStore(), now));
    expect(source).toMatchObject({ name: 'Deep Ellum walk, Dec 28, 2026', slug: 'deep-ellum-walk-dec-28-2026-2026-12-28', kind: 'walk', area: 'Deep Ellum' });
  });

  it('00:01 Central on Dec 29 is Dec 29, a new walk', async () => {
    const store = memoryStore();
    await startWalk({ area: 'Deep Ellum' }, ALI, deps(store, at('2026-12-29T05:59:00Z')));
    const next = await startWalk({ area: 'Deep Ellum' }, ALI, deps(store, at('2026-12-29T06:01:00Z')));
    expect(next.created).toBe(true);
    expect(next.source.name).toBe('Deep Ellum walk, Dec 29, 2026');
  });

  it('across the DST change (Mar 14 2027, 23:30 CDT) the date is still local', () => {
    expect(centralDate(at('2027-03-15T04:30:00Z'))).toBe('2027-03-14');
    expect(walkName('Uptown', at('2027-01-01T05:30:00Z'))).toBe('Uptown walk, Dec 31, 2026');
  });

  it('a walk with no area is rejected', async () => {
    await expect(startWalk({ area: ' ' }, ALI, deps())).rejects.toMatchObject({ errorClass: 'ValidationError' });
  });
});

describe('one active source per admin, with the default as fallback', () => {
  it('activate B deactivates A; another admin is untouched', async () => {
    const store = memoryStore();
    const d = deps(store);
    const a = (await createSource({ name: 'A', kind: 'event' }, ALI, d)).source;
    const b = (await createSource({ name: 'B', kind: 'event' }, ALI, d)).source;
    const r = (await createSource({ name: 'R', kind: 'event' }, RAM, d)).source;
    await activateSource(r.id, RAM, d);
    await activateSource(a.id, ALI, d);
    await activateSource(b.id, ALI, d);
    expect(store.rows.filter((x) => x.is_active).map((x) => x.name).sort()).toEqual(['B', 'R']);
    expect((await getCurrentSource(ALI, d)).id).toBe(b.id);
  });

  it('activating twice is idempotent', async () => {
    const store = memoryStore();
    const d = deps(store);
    const a = (await createSource({ name: 'A', kind: 'event' }, ALI, d)).source;
    await activateSource(a.id, ALI, d);
    await activateSource(a.id, ALI, d);
    expect(store.rows.filter((x) => x.is_active)).toHaveLength(1);
  });

  it('with none active, the current source is the seeded default', async () => {
    const d = deps();
    expect((await getCurrentSource(ALI, d)).slug).toBe('printed-card');
    expect((await getCurrentSource(null, d)).slug).toBe('printed-card');
  });

  it('deactivateAll falls back to the default', async () => {
    const d = deps();
    const a = (await createSource({ name: 'A', kind: 'event' }, ALI, d)).source;
    await activateSource(a.id, ALI, d);
    await deactivateAll(ALI, d);
    expect((await getCurrentSource(ALI, d)).slug).toBe('printed-card');
  });

  it('only the creating admin can activate a source; an unknown id is NotFound', async () => {
    const d = deps();
    const a = (await createSource({ name: 'A', kind: 'event' }, ALI, d)).source;
    await expect(activateSource(a.id, RAM, d)).rejects.toMatchObject({ errorClass: 'NotOwner' });
    await expect(activateSource('default', ALI, d)).rejects.toMatchObject({ errorClass: 'NotOwner' });
    await expect(activateSource('nope', ALI, d)).rejects.toMatchObject({ errorClass: 'NotFound' });
  });

  it('a missing default is a loud NoDefaultSource, never a silent null', async () => {
    await expect(getCurrentSource(ALI, deps(memoryStore(false)))).rejects.toMatchObject({ errorClass: 'NoDefaultSource' });
  });

  it('changing the active source never edits existing source rows other than is_active', async () => {
    const store = memoryStore();
    const d = deps(store);
    const a = (await createSource({ name: 'A', kind: 'event' }, ALI, d)).source;
    const b = (await createSource({ name: 'B', kind: 'event' }, ALI, d)).source;
    const before = store.rows.map(({ is_active, ...rest }) => rest);
    await activateSource(a.id, ALI, d);
    await activateSource(b.id, ALI, d);
    expect(store.rows.map(({ is_active, ...rest }) => rest)).toEqual(before);
  });
});

describe('resolveCode', () => {
  it('an active code resolves to its source', async () => {
    const d = deps();
    const a = (await createSource({ name: 'A', kind: 'event' }, ALI, d)).source;
    await activateSource(a.id, ALI, d);
    expect(await resolveCode(a.code.toUpperCase(), d)).toEqual({ source: expect.objectContaining({ id: a.id }), matched: true });
  });

  it.each([['inactive'], ['unknown'], ['malformed'], ['missing']])('a %s code attributes to the default', async (kind) => {
    const d = deps();
    const a = (await createSource({ name: 'A', kind: 'event' }, ALI, d)).source;
    const code = { inactive: a.code, unknown: 'zzzzzz', malformed: "x' OR 1=1 --", missing: undefined }[kind as 'inactive'];
    expect(await resolveCode(code, d)).toEqual({ source: expect.objectContaining({ slug: 'printed-card' }), matched: false });
  });

  it('the default code itself resolves to the default as a match', async () => {
    expect(await resolveCode('card', deps())).toMatchObject({ matched: true, source: { slug: 'printed-card' } });
  });
});

describe('short code and QR', () => {
  it('codes use only the unambiguous alphabet and are 6 long', () => {
    for (let i = 0; i < 200; i++) expect(generateCode()).toMatch(/^[abcdefghjkmnpqrstuvwxyz23456789]{6}$/);
    expect(CODE_ALPHABET).not.toMatch(/[01ilo]/);
    expect(generateCode(() => Buffer.from([0, 1, 2, 3, 4, 255]))).toBe(`abcde${CODE_ALPHABET[255 % CODE_ALPHABET.length]}`);
  });

  it('the QR decodes to the short-code URL only', async () => {
    const svg = await qrSvg('abc234', BASE);
    const qr = QRCode.create(connectUrl('abc234', BASE), { errorCorrectionLevel: 'M' });
    const encoded = qr.segments.map((s) => (typeof s.data === 'string' ? s.data : Buffer.from(Array.from(s.data)).toString('utf8'))).join('');
    expect(encoded).toBe('https://enterprise.colaberry.ai/ali?s=abc234');
    expect(svg).toBe(await QRCode.toString('https://enterprise.colaberry.ai/ali?s=abc234', QR_OPTIONS));
    expect(svg).not.toBe(await QRCode.toString('https://enterprise.colaberry.ai/ali?s=abc234&n=Ali', QR_OPTIONS));
    expect(svg.startsWith('<svg')).toBe(true);
  });

  it('connectUrl trims a trailing slash and escapes the code', () => {
    expect(connectUrl('abc234', `${BASE}/`)).toBe(`${BASE}/ali?s=abc234`);
    expect(connectUrl('a b', BASE)).toBe(`${BASE}/ali?s=a%20b`);
  });

  it('slugify handles accents, punctuation and empty names', () => {
    expect(slugify('Café  Réunion: AI & Ops!')).toBe('cafe-reunion-ai-ops');
    expect(slugify('!!!')).toBe('source');
  });
});

describe('list', () => {
  it('lists the default first, then newest, with a bounded limit', async () => {
    const d = deps();
    await createSource({ name: 'A', kind: 'event' }, ALI, d);
    await createSource({ name: 'B', kind: 'event' }, ALI, d);
    expect((await listSources(d)).map((r) => r.name)).toEqual(['Printed business card', 'B', 'A']);
    expect(await listSources(d, 0)).toHaveLength(1);
  });
});
