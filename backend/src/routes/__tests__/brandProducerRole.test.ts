/**
 * BE6.2 producer role (BCE-40), the HTTP side. In-memory stores, no database, no network.
 *  - The producer page: a producer sees only released briefs of their own brand and attaches the finished master,
 *    which links the asset to the brief. Another brand is 403.
 *  - Every approve path refuses a producer with 403: the queue, the avatar script approval and the board access,
 *    even when bad data also names the producer as the approver.
 *  - The program edit keeps the roles apart and guards who may change the producer list.
 * The composer and publishing-queue refusals are in services/content/__tests__/brandProducerRole.publish.test.ts.
 */
jest.mock('../../config/env', () => ({ env: { jwtSecret: ['t', 'secret', 'be62'].join('-'), nodeEnv: 'test', databaseUrl: 'postgres://u:p@127.0.0.1:1/none' } }));
jest.mock('../../modules/tenancy/adminScopeBridge', () => ({ contextFromAdminRequest: jest.fn() }));

import express, { type NextFunction, type Request, type Response } from 'express';
import request from 'supertest';
import { makeProducerRouter } from '../brandContentProducerRouter';
import { makeBriefsRouter } from '../brandContentBriefsRouter';
import { makeQueueRouter } from '../brandContentQueueRouter';
import { adminQueueAccess, brandContentQueueRoutes } from '../admin/brandContentQueueRoutes';
import { boardQueueAccess } from '../board/boardBrandEngineRoutes';
import { producerEditRefusal } from '../admin/brandContentProgramRoutes';
import { runVideoBriefs } from '../../services/brandContent/videoBriefs';
import { roleConflict } from '../../services/brandContent/producerRule';
import type { ProgramView } from '../../services/brandContent/programStore';
import { BRAND, SHORT_C, clipSource, memoryBriefStore, seedProgram, slotKeyOf } from '../../services/brandContent/__tests__/fixtures/briefFakes';
import { brief, memoryProducerStore } from '../../services/brandContent/__tests__/fixtures/producerFakes';
import { memoryVideoStore } from '../../services/brandContent/__tests__/fixtures/videoFakes';
import type { CrossPostOutcome } from '../../services/brandContent/crossPost';
import type { HandoffBrief, HandoffStore } from '../../services/brandContent/youtubeHandoff';
import { buildYoutubePackage, validateYoutubePackage } from '../../services/brandContent/youtubePackage';

const OTHER = '44444444-4444-4444-8444-444444444444';
const PRODUCER = '55555555-5555-4555-8555-555555555555';
const APPROVER = '66666666-6666-4666-8666-666666666666';
const STRANGER = '77777777-7777-4777-8777-777777777777';
const B_READY = '00000000-0000-4000-8000-0000000000a1';
const B_DONE = '00000000-0000-4000-8000-0000000000a2';
const B_WAIT = '00000000-0000-4000-8000-0000000000a3';
const B_CANCEL = '00000000-0000-4000-8000-0000000000a4';
const B_OTHER = '00000000-0000-4000-8000-0000000000a5';
const BASE = '/api/test/producer';
const FRIDAY = new Date('2026-12-11T21:00:00Z');

const program = (fields: Record<string, unknown> = {}): ProgramView => seedProgram({ approver_admin_id: APPROVER, producer_admin_ids: [PRODUCER], ...fields });
const otherProgram = (): ProgramView => ({ ...seedProgram({ approver_admin_id: APPROVER, producer_admin_ids: [] }), id: '88888888-8888-4888-8888-888888888888', brand_id: OTHER });
const programFor = async (b: string) => (b === BRAND ? program() : b === OTHER ? otherProgram() : null);

/** Signs the request in as the admin named in x-admin, the way requireAdmin sets req.admin. */
const signIn = (req: Request, _res: Response, next: NextFunction) => {
  const sub = req.headers['x-admin'];
  if (typeof sub === 'string') (req as Request & { admin?: unknown }).admin = { sub, email: `${sub.slice(0, 4)}@example.test`, role: 'admin' };
  next();
};
const as = (who: string, r: request.Test) => r.set('x-admin', who);

function setup(crossPost?: (brandId: string, briefId: string) => Promise<CrossPostOutcome | null>) {
  const briefs = memoryProducerStore([
    brief(B_READY, BRAND, 'ready'),
    brief(B_DONE, BRAND, 'delivered', { local_date: '2026-12-16', master_asset_id: null }),
    brief(B_WAIT, BRAND, 'waiting_on_ali', { local_date: '2026-12-17', host: 'avatar', script: 'UNAPPROVED AVATAR SCRIPT' }),
    brief(B_CANCEL, BRAND, 'cancelled', { local_date: '2026-12-18' }),
    brief(B_OTHER, OTHER, 'ready'),
  ]);
  const videos = memoryVideoStore();
  const a = express();
  a.use(express.json());
  a.use(makeProducerRouter(BASE, signIn, {
    store: briefs.store, videos: videos.store, programFor, now: () => FRIDAY,
    programs: async () => [{ program: program(), name: 'Split the Work' }, { program: otherProgram(), name: 'Other brand' }],
    crossPost,
  }));
  return { a, briefs, videos };
}

beforeEach(() => { jest.spyOn(console, 'log').mockImplementation(() => undefined); jest.spyOn(console, 'error').mockImplementation(() => undefined); jest.spyOn(console, 'warn').mockImplementation(() => undefined); });
afterEach(() => jest.restoreAllMocks());

describe('the producer page: a producer sees only briefs', () => {
  it('lists only released briefs of the brand, this week and next; an unapproved avatar script never reaches them', async () => {
    const { a } = setup();
    const res = await as(PRODUCER, request(a).get(`${BASE}?brandId=${BRAND}&week=2026-12-16`));
    expect(res.status).toBe(200);
    expect(res.body.week_start).toBe('2026-12-14');
    expect(res.body.briefs.map((b: { id: string; status: string }) => `${b.id}:${b.status}`)).toEqual([`${B_READY}:ready`, `${B_DONE}:delivered`]);
    expect(JSON.stringify(res.body)).not.toContain('UNAPPROVED AVATAR SCRIPT');
    expect(Object.keys(res.body.briefs[0])).not.toContain('script_hash'); // nothing a producer could replay into an approval
  });

  it('the brands list holds only the brands this admin produces for', async () => {
    const { a } = setup();
    const res = await as(PRODUCER, request(a).get(`${BASE}/brands`));
    expect(res.status).toBe(200);
    expect(res.body.brands).toEqual([{ brand_id: BRAND, name: 'Split the Work' }]);
    expect((await as(STRANGER, request(a).get(`${BASE}/brands`))).body.brands).toEqual([]);
  });

  it('there is no approve, script, publish or edit route on the producer surface', async () => {
    const { a } = setup();
    for (const path of ['approve', 'approve-script', 'script', 'publish', 'skip']) {
      expect((await as(PRODUCER, request(a).post(`${BASE}/${B_READY}/${path}?brandId=${BRAND}`).send({}))).status).toBe(404);
    }
  });
});

describe('upload links the master to the brief', () => {
  it('an uploaded library file: the brief is delivered with that asset; the same file again is already, one write', async () => {
    const { a, briefs, videos } = setup();
    const file = videos.seed({ brand_id: BRAND, original_filename: 'master.mp4' });
    const first = await as(PRODUCER, request(a).post(`${BASE}/${B_READY}/master?brandId=${BRAND}`).send({ asset_id: file.id }));
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ already: false, brief: { id: B_READY, status: 'delivered', master_asset_id: file.id } });
    expect(briefs.writes).toEqual([{ briefId: B_READY, assetId: file.id, by: PRODUCER }]);
    const again = await as(PRODUCER, request(a).post(`${BASE}/${B_READY}/master?brandId=${BRAND}`).send({ asset_id: file.id }));
    expect(again.body.already).toBe(true);
    expect(briefs.writes).toHaveLength(1);
  });

  it('a link: it joins the brand video library once and is linked; a re-cut replaces the master', async () => {
    const { a, briefs, videos } = setup();
    const res = await as(PRODUCER, request(a).post(`${BASE}/${B_READY}/master?brandId=${BRAND}`).send({ url: 'https://example.test/share/master-1' }));
    expect(res.status).toBe(200);
    const link = videos.rows.find((r) => r.source_url === 'https://example.test/share/master-1')!;
    expect(link.tags).toContain('video');
    expect(link.alt_text).toBe('Master: Build clips, 2026-12-15');
    expect(res.body.brief.master_asset_id).toBe(link.id);
    await as(PRODUCER, request(a).post(`${BASE}/${B_READY}/master?brandId=${BRAND}`).send({ url: 'https://example.test/share/master-1' }));
    expect(videos.rows.filter((r) => r.source_url === 'https://example.test/share/master-1')).toHaveLength(1);
    const recut = videos.seed({ brand_id: BRAND });
    const replaced = await as(PRODUCER, request(a).post(`${BASE}/${B_READY}/master?brandId=${BRAND}`).send({ asset_id: recut.id }));
    expect(replaced.body).toMatchObject({ already: false, brief: { status: 'delivered', master_asset_id: recut.id } });
    expect(briefs.writes.map((w) => w.assetId)).toEqual([link.id, recut.id]);
  });

  it('a brief already on YouTube keeps its master: a re-cut is refused as AlreadyPublished and nothing is written (BE6.4)', async () => {
    const { a, briefs, videos } = setup();
    Object.assign(briefs.rows.find((r) => r.id === B_DONE)!, { status: 'published' });
    const recut = videos.seed({ brand_id: BRAND });
    const res = await as(PRODUCER, request(a).post(`${BASE}/${B_DONE}/master?brandId=${BRAND}`).send({ asset_id: recut.id }));
    expect(res.status).toBe(409);
    expect(res.body.error_class).toBe('AlreadyPublished');
    expect(briefs.writes).toHaveLength(0);
  });

  it('refuses a file that is not a video, a file of another brand, and a brief that is not released; nothing is written', async () => {
    const { a, briefs, videos } = setup();
    const image = videos.seed({ brand_id: BRAND, mime_type: 'image/png', original_filename: 'thumb.png' });
    const foreign = videos.seed({ brand_id: OTHER });
    const ok = videos.seed({ brand_id: BRAND });
    const notVideo = await as(PRODUCER, request(a).post(`${BASE}/${B_READY}/master?brandId=${BRAND}`).send({ asset_id: image.id }));
    expect([notVideo.status, notVideo.body.error_class]).toEqual([400, 'NotAVideo']);
    const notOurs = await as(PRODUCER, request(a).post(`${BASE}/${B_READY}/master?brandId=${BRAND}`).send({ asset_id: foreign.id }));
    expect([notOurs.status, notOurs.body.error_class]).toEqual([404, 'VideoNotFound']);
    for (const id of [B_WAIT, B_CANCEL, B_OTHER]) {
      const r = await as(PRODUCER, request(a).post(`${BASE}/${id}/master?brandId=${BRAND}`).send({ asset_id: ok.id }));
      expect([r.status, r.body.error_class]).toEqual([404, 'BriefNotFound']);
    }
    expect(briefs.writes).toEqual([]);
    expect(briefs.rows.find((r) => r.id === B_WAIT)!.status).toBe('waiting_on_ali');
  });

  it('a brief cancelled between the read and the write is a 409, never overwritten', async () => {
    const { a, briefs, videos } = setup();
    const file = videos.seed({ brand_id: BRAND });
    const deliver = briefs.store.deliver;
    briefs.store.deliver = async (...args) => { briefs.rows.find((r) => r.id === B_READY)!.status = 'cancelled'; return deliver(...args); };
    const res = await as(PRODUCER, request(a).post(`${BASE}/${B_READY}/master?brandId=${BRAND}`).send({ asset_id: file.id }));
    expect([res.status, res.body.error_class]).toEqual([409, 'BriefNotReleased']);
    expect(briefs.rows.find((r) => r.id === B_READY)!.master_asset_id).toBeNull();
  });
});

describe('the delivery is cross-posted (BE6.3)', () => {
  const ctx = { brand_name: 'Split the Work', playlists: ['The Split'], disclosure_line: 'Presented by my AI avatar.' };
  const b = { series_name: 'The Split', host: 'avatar' as const, format: 'short' as const, hook: 'Invoices get re-keyed', on_screen_text: ['Re-keying'], next_step: 'Join the Monday session.', length_s_min: 30, disclosure_line: null };
  const pkg = buildYoutubePackage(b, ctx);

  it('answers with the package title and the LinkedIn outcome for this brand and brief', async () => {
    const calls: string[][] = [];
    const { a, videos } = setup(async (brandId, briefId) => { calls.push([brandId, briefId]); return { package: pkg, package_check: validateYoutubePackage(pkg, b, ctx), linkedin: 'attached', content_item_id: 'i', note: null }; });
    const file = videos.seed({ brand_id: BRAND, original_filename: 'master.mp4' });
    const res = await as(PRODUCER, request(a).post(`${BASE}/${B_READY}/master?brandId=${BRAND}`).send({ asset_id: file.id }));
    expect(res.status).toBe(200);
    expect(res.body.cross_post).toEqual({ linkedin: 'attached', note: null, title: 'Invoices get re-keyed', package_ok: true, problems: [] });
    expect(calls).toEqual([[BRAND, B_READY]]);
  });

  it('a failing cross-post still answers 200 with the delivery saved and says to deliver again', async () => {
    const { a, briefs, videos } = setup(async () => { throw Object.assign(new Error('db down'), { name: 'SequelizeConnectionError' }); });
    const file = videos.seed({ brand_id: BRAND, original_filename: 'master.mp4' });
    const res = await as(PRODUCER, request(a).post(`${BASE}/${B_READY}/master?brandId=${BRAND}`).send({ asset_id: file.id }));
    expect(res.status).toBe(200);
    expect(res.body.brief.status).toBe('delivered');
    expect(res.body.cross_post).toMatchObject({ linkedin: 'error', note: expect.stringMatching(/Deliver the same master again/) });
    expect(JSON.stringify(res.body)).not.toMatch(/db down/);
    expect(briefs.writes).toHaveLength(1);
  });

  it('without a cross-post step the answer carries cross_post: null', async () => {
    const { a, videos } = setup();
    const file = videos.seed({ brand_id: BRAND, original_filename: 'master.mp4' });
    const res = await as(PRODUCER, request(a).post(`${BASE}/${B_READY}/master?brandId=${BRAND}`).send({ asset_id: file.id }));
    expect(res.body.cross_post).toBeNull();
  });
});

describe('YouTube handoff on the producer page (BE6.4)', () => {
  const VID = 'dQw4w9WgXcQ';
  function handoffApp(owner = 'https://www.youtube.com/@SplitTheWork') {
    const briefs = new Map<string, HandoffBrief>([[B_DONE, { id: B_DONE, status: 'delivered', youtube_video_id: null, youtube_url: null }]]);
    let channel: { handle: string; channel_url: string } | null = null;
    const handoff: HandoffStore = {
      get: async (_b, id) => briefs.get(id) ?? null,
      channel: async () => channel,
      publish: async (_b, id, v) => { const b = briefs.get(id)!; if (b.status !== 'delivered') return false; Object.assign(b, { status: 'published', youtube_video_id: v.video_id, youtube_url: v.url }); return true; },
    };
    const channelWriter = { set: jest.fn(async (_b: string, handle: string, channel_url: string) => { channel = { handle, channel_url }; }) };
    const lookups: string[] = [];
    const a = express();
    a.use(express.json());
    a.use(makeProducerRouter(BASE, signIn, { store: memoryProducerStore([]).store, programFor, now: () => FRIDAY, handoff, channelWriter,
      youtubeAuthor: async (u) => { lookups.push(u); return { kind: 'found', author_url: owner }; } }));
    return { a, briefs, channelWriter, lookups };
  }

  it('only the approver sets the channel; a producer gets 403 and can read it', async () => {
    const { a, channelWriter } = handoffApp();
    expect((await as(PRODUCER, request(a).put(`${BASE}/channel?brandId=${BRAND}`).send({ url: 'https://www.youtube.com/@SplitTheWork' }))).status).toBe(403);
    expect(channelWriter.set).not.toHaveBeenCalled();
    const set = await as(APPROVER, request(a).put(`${BASE}/channel?brandId=${BRAND}`).send({ url: 'https://www.youtube.com/@SplitTheWork' }));
    expect(set.body).toEqual({ channel: { handle: '@splitthework', channel_url: 'https://www.youtube.com/@splitthework' } });
    expect((await as(PRODUCER, request(a).get(`${BASE}/channel?brandId=${BRAND}`))).body.channel.handle).toBe('@splitthework');
    expect((await as(STRANGER, request(a).get(`${BASE}/channel?brandId=${BRAND}`))).status).toBe(403);
  });

  it('a producer pastes the published URL: on the brand channel it publishes the brief; the same link again is already', async () => {
    const { a, briefs, lookups } = handoffApp();
    await as(APPROVER, request(a).put(`${BASE}/channel?brandId=${BRAND}`).send({ url: '@SplitTheWork' }));
    const res = await as(PRODUCER, request(a).post(`${BASE}/${B_DONE}/youtube?brandId=${BRAND}`).send({ url: `https://youtu.be/${VID}` }));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ brief_id: B_DONE, youtube_url: `https://www.youtube.com/watch?v=${VID}`, youtube_video_id: VID, already: false });
    expect(briefs.get(B_DONE)!.status).toBe('published');
    expect((await as(PRODUCER, request(a).post(`${BASE}/${B_DONE}/youtube?brandId=${BRAND}`).send({ url: `https://www.youtube.com/shorts/${VID}` }))).body.already).toBe(true);
    expect(lookups).toEqual([`https://www.youtube.com/watch?v=${VID}`]);
  });

  it('a wrong-channel or malformed URL is refused and the brief stays delivered', async () => {
    const wrong = handoffApp('https://www.youtube.com/@someoneelse');
    await as(APPROVER, request(wrong.a).put(`${BASE}/channel?brandId=${BRAND}`).send({ url: '@SplitTheWork' }));
    const w = await as(PRODUCER, request(wrong.a).post(`${BASE}/${B_DONE}/youtube?brandId=${BRAND}`).send({ url: `https://youtu.be/${VID}` }));
    expect([w.status, w.body.error_class]).toEqual([422, 'WrongChannel']);
    const bad = await as(PRODUCER, request(wrong.a).post(`${BASE}/${B_DONE}/youtube?brandId=${BRAND}`).send({ url: 'https://vimeo.com/1' }));
    expect([bad.status, bad.body.error_class]).toEqual([400, 'InvalidYoutubeUrl']);
    expect(wrong.briefs.get(B_DONE)!.status).toBe('delivered');
    expect((await as(PRODUCER, request(wrong.a).post(`${BASE}/${B_DONE}/youtube?brandId=${BRAND}`).send({}))).status).toBe(400);
    expect((await as(STRANGER, request(wrong.a).post(`${BASE}/${B_DONE}/youtube?brandId=${BRAND}`).send({ url: `https://youtu.be/${VID}` }))).status).toBe(403);
  });
});

describe('other brand refused, and who may open the page', () => {
  it('a producer of this brand asking for another brand is 403; a stranger is 403; the approver is let in', async () => {
    const { a } = setup();
    const other = await as(PRODUCER, request(a).get(`${BASE}?brandId=${OTHER}`));
    expect([other.status, other.body.error_class]).toEqual([403, 'NotProducer']);
    expect((await as(PRODUCER, request(a).post(`${BASE}/${B_OTHER}/master?brandId=${OTHER}`).send({ url: 'https://example.test/x' }))).status).toBe(403);
    expect((await as(STRANGER, request(a).get(`${BASE}?brandId=${BRAND}`))).status).toBe(403);
    expect((await as(APPROVER, request(a).get(`${BASE}?brandId=${BRAND}`))).status).toBe(200);
  });

  it('400 for bad input, 404 for a brand with no program, 500 logged with nothing leaked', async () => {
    const { a, briefs } = setup();
    expect((await as(PRODUCER, request(a).get(`${BASE}?brandId=nope`))).status).toBe(400);
    expect((await as(PRODUCER, request(a).post(`${BASE}/not-a-uuid/master?brandId=${BRAND}`).send({ url: 'https://example.test/x' }))).status).toBe(400);
    expect((await as(PRODUCER, request(a).post(`${BASE}/${B_READY}/master?brandId=${BRAND}`).send({}))).status).toBe(400);
    expect((await as(PRODUCER, request(a).post(`${BASE}/${B_READY}/master?brandId=${BRAND}`).send({ url: 'https://example.test/x', asset_id: B_READY }))).status).toBe(400);
    expect((await as(PRODUCER, request(a).get(`${BASE}?brandId=99999999-9999-4999-8999-999999999999`))).status).toBe(404);
    briefs.store.list = async () => { throw Object.assign(new Error('password=hunter2 connection refused'), { name: 'SequelizeConnectionError' }); };
    const res = await as(PRODUCER, request(a).get(`${BASE}?brandId=${BRAND}`));
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain('hunter2');
  });
});

describe('a producer approve call gets 403', () => {
  const permitAll = async () => true;

  it('admin queue access: a producer is refused even when bad data also names them the approver', async () => {
    const access = adminQueueAccess(permitAll);
    const reqAs = (sub: string) => ({ admin: { sub, email: 'x@example.test' } }) as unknown as Request;
    expect(await access.actorFor(reqAs(PRODUCER), program())).toBeNull();
    expect(await access.actorFor(reqAs(PRODUCER), program({ approver_admin_id: PRODUCER }))).toBeNull();
    expect(await access.actorFor(reqAs(APPROVER), program())).toMatchObject({ adminId: APPROVER });
  });

  it('the queue approve route and the avatar script approval answer 403 to a producer', async () => {
    const access = adminQueueAccess(permitAll);
    const store = memoryBriefStore();
    store.sources.set(slotKeyOf('2026-12-15', 'pm'), clipSource('slot-tue', 'Invoices pile up before month end'));
    store.shortCRef = { ...SHORT_C, session_date: '2026-12-14' };
    await runVideoBriefs('weekly', { now: () => FRIDAY, programs: async () => [program()], store, log: () => undefined });
    const avatar = [...store.rows.values()].find((r) => r.host === 'avatar')!;
    const a = express();
    a.use(express.json());
    a.use(makeQueueRouter('/q', signIn, access, 'admin', programFor, () => FRIDAY));
    a.use(makeBriefsRouter('/b', signIn, access, 'admin', store, programFor, () => FRIDAY));
    const approve = await as(PRODUCER, request(a).post(`/q/${B_READY}/approve?brandId=${BRAND}`).send({ revision: 1 }));
    expect(approve.status).toBe(403);
    const script = await as(PRODUCER, request(a).post(`/b/${avatar.id}/approve-script?brandId=${BRAND}`).send({ script_hash: avatar.script_hash }));
    expect(script.status).toBe(403);
    expect(store.rows.get(avatar.id)!.status).toBe('waiting_on_ali');
    expect((await as(APPROVER, request(a).post(`/b/${avatar.id}/approve-script?brandId=${BRAND}`).send({ script_hash: avatar.script_hash }))).status).toBe(200);
  });

  it('board access: a producer signed in to SYNAPSE is refused even if the data names them the approver', async () => {
    const admins = { emailOf: async () => 'prod@example.test', idOf: async () => PRODUCER };
    const req = { board: { email: 'prod@example.test' } } as unknown as Request;
    expect(await boardQueueAccess(admins).actorFor(req, program({ approver_admin_id: PRODUCER }))).toBeNull();
    const notProducer = { emailOf: async () => 'prod@example.test', idOf: async () => APPROVER };
    expect(await boardQueueAccess(notProducer).actorFor(req, program({ approver_admin_id: APPROVER }))).toMatchObject({ adminId: APPROVER });
  });
});

describe('the program edit keeps the roles apart', () => {
  const reqAs = (sub: string, email = 'x@example.test') => ({ admin: { sub, email } }) as unknown as Request;

  it('only the current approver (or Ali) may change the producer list', () => {
    expect(producerEditRefusal(reqAs(STRANGER), program(), { producer_admin_ids: [PRODUCER, STRANGER] })).toMatchObject({ status: 403, errorClass: 'NotApprover' });
    expect(producerEditRefusal(reqAs(PRODUCER), program(), { producer_admin_ids: [] })).toMatchObject({ status: 403 });
    expect(producerEditRefusal(reqAs(APPROVER), program(), { producer_admin_ids: [PRODUCER, STRANGER] })).toBeNull();
  });

  it('the approver can never be a producer, by either edit; an unchanged list is not an edit', () => {
    expect(producerEditRefusal(reqAs(APPROVER), program(), { producer_admin_ids: [APPROVER] })).toMatchObject({ status: 400, errorClass: 'RoleConflict' });
    expect(producerEditRefusal(reqAs(APPROVER), program(), { approver_admin_id: PRODUCER })).toMatchObject({ status: 400, errorClass: 'RoleConflict' });
    expect(producerEditRefusal(reqAs(STRANGER), program(), { producer_admin_ids: [PRODUCER] })).toBeNull();
    expect(producerEditRefusal(reqAs(STRANGER), program(), { autonomy_level: 1 } as never)).toBeNull();
    expect(roleConflict([PRODUCER], null, PRODUCER)).toMatch(/yourself/);
  });
});

describe('the real admin mount carries the producer routes behind sign-in', () => {
  it('answers 401 without a session', async () => {
    const admin = express();
    admin.use(express.json());
    admin.use(brandContentQueueRoutes());
    expect((await request(admin).get(`/api/admin/marketing/brand-content/producer?brandId=${BRAND}`)).status).toBe(401);
    expect((await request(admin).post(`/api/admin/marketing/brand-content/producer/${B_READY}/master?brandId=${BRAND}`).send({ url: 'https://example.test/x' })).status).toBe(401);
  });
});
