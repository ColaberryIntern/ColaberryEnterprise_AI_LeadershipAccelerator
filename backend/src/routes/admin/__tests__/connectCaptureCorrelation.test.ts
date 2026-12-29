import fs from 'fs';
import os from 'os';
import path from 'path';
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import sharp from 'sharp';
import { env } from '../../../config/env';
import { storeCapture } from '../../../config/connectUpload';
import { mountSynapseConnect } from '../../../services/synapseConnect/mount';
import type { Deps } from '../../../services/synapseConnect/leadSourceService';
import { memoryStore } from '../../../services/synapseConnect/__tests__/memoryLeadSourceStore';
import { memoryContactDeps } from '../../../services/synapseConnect/__tests__/memoryContactDeps';
import { emptyExtraction, extractCard } from '../../../services/synapseConnect/cardExtractor';
import { transcribeNote } from '../../../services/synapseConnect/noteTranscriber';
import { contactFromTranscript, emptyContact } from '../../../services/synapseConnect/voiceContact';
import { createAliCardPhotoRouter, type CardPhotoDeps } from '../../aliCardPhotoRoutes';
import { createConnectAdminRouter } from '../connectRoutes';
import type { CaptureDeps } from '../connectCaptureRoutes';

/**
 * SC5.6 checkpoint, NF-6: every structured log line the SC5 group writes carries a correlation_id. Request lines (the
 * capture upload, today's counts, the contacts API, the public card photo) log the id their response carries in
 * X-Correlation-ID. A contact gets its own id when it is saved, and that one id is on its save line, its confirm line
 * and the lead bridge call, so a contact can be traced from capture to lead. The AI services log the id they are
 * handed. The assertions read every console line, not only the events a test expects. Every logConnect call site in
 * the SC5 route and service files is exercised below (verifier SC5.6 listed the ones first missed), so a line on any of
 * them without a plain id fails here; leaving the id out entirely does not compile (correlationId is required).
 */
const PLAIN = /^[A-Za-z0-9-]{8,64}$/;
const ALI = `Bearer ${jwt.sign({ sub: '11111111-1111-4111-8111-111111111111', email: 'ali@colaberry.com', role: 'super_admin' }, env.jwtSecret)}`;
const SESSION = '5e560000-0000-4000-8000-000000000001';

let dir = '';
let jpeg: Buffer;
let spies: jest.SpyInstance[] = [];
beforeAll(async () => { jpeg = await sharp({ create: { width: 400, height: 240, channels: 3, background: '#eee' } }).jpeg().toBuffer(); });
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc56-corr-'));
  delete process.env.SYNAPSE_CONNECT_OPERATORS;
  spies = (['log', 'warn', 'error'] as const).map((m) => jest.spyOn(console, m).mockImplementation(() => undefined));
});
afterEach(() => {
  spies.forEach((s) => s.mockRestore());
  fs.rmSync(dir, { recursive: true, force: true });
});

/** Every Synapse Connect JSON line across log, warn and error; each one must carry a plain correlation id. */
function connectLines(): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  for (const spy of spies) {
    for (const call of spy.mock.calls) {
      const raw = String(call[0]);
      if (!raw.includes('synapse')) continue;
      const line = JSON.parse(raw) as Record<string, unknown>;
      if (line.service === 'synapse-connect') out.push(line);
    }
  }
  out.forEach((l) => expect(l.correlation_id).toMatch(PLAIN));
  return out;
}
const idOf = (lines: Array<Record<string, unknown>>, event: string) => lines.filter((l) => l.event === event).map((l) => l.correlation_id);

function adminApp(capture: Partial<CaptureDeps> = {}, contacts = memoryContactDeps()) {
  const seen: string[] = [];
  const captureDeps: CaptureDeps = {
    store: (p) => storeCapture(p, dir),
    extract: async (_p, cid) => { seen.push(cid); return emptyExtraction('daily_cap'); },
    transcribe: async (_p, cid) => { seen.push(cid); return { kind: 'transcript', text: 'Met at the expo.', seconds: 3, editable: true }; },
    voiceOnly: async (_p, cid) => { seen.push(cid); return { note: { kind: 'transcript', text: 'I met Kai Lund.', seconds: 3, editable: true }, contact: emptyContact('daily_cap') }; },
    today: async () => ({ source: 'Expo hall', connections: 0, sent: 0, interested: 0 }),
    uploadsDir: () => dir,
    ...capture,
  };
  const deps: Deps = { store: memoryStore(), now: () => new Date('2026-12-28T18:00:00Z'), code: () => 'cod222' };
  const app = express();
  app.use(express.json());
  mountSynapseConnect(app, { adminRouter: createConnectAdminRouter(deps, contacts.deps, captureDeps) }, true);
  return { app, seen, contacts };
}

describe('admin capture routes', () => {
  it('received, failed and today-failed lines each log the id the response carries, and the AI step is handed that id', async () => {
    const { app, seen } = adminApp();
    const ok = await request(app).post('/api/admin/connect/captures?mode=card').set('Authorization', ALI).attach('file', jpeg, 'card.jpg');
    expect(ok.status).toBe(201);
    const broken = adminApp({ extract: async () => { throw new Error('vision upstream down'); }, today: async () => { throw new Error('connection terminated'); } }).app;
    const failed = await request(broken).post('/api/admin/connect/captures?mode=card').set('Authorization', ALI).attach('file', jpeg, 'card.jpg');
    const today = await request(broken).get('/api/admin/connect/today').set('Authorization', ALI);
    expect([failed.status, today.status]).toEqual([500, 500]);

    const lines = connectLines();
    expect(idOf(lines, 'synapse_connect_capture_received')).toEqual([ok.headers['x-correlation-id'], failed.headers['x-correlation-id']]);
    expect(idOf(lines, 'synapse_connect_capture_failed')).toEqual([failed.headers['x-correlation-id']]);
    expect(idOf(lines, 'synapse_connect_today_failed')).toEqual([today.headers['x-correlation-id']]);
    expect(seen).toEqual([ok.headers['x-correlation-id']]);
    expect(new Set([ok, failed, today].map((r) => r.headers['x-correlation-id'])).size).toBe(3);
  });

  it('a reply that breaks its own contract logs capture_failed with the response id', async () => {
    const { app } = adminApp({ extract: async () => ({ not: 'an extraction' }) as unknown as ReturnType<typeof emptyExtraction> });
    const r = await request(app).post('/api/admin/connect/captures?mode=card').set('Authorization', ALI).attach('file', jpeg, 'card.jpg');
    expect(r.status).toBe(500);
    const failed = connectLines().filter((l) => l.event === 'synapse_connect_capture_failed');
    expect(failed.map((l) => [l.error_class, l.correlation_id])).toEqual([['ContractViolation', r.headers['x-correlation-id']]]);
  });

  it("a caller's plain id is answered back (a wrong-mode upload logs no line); a forged one is replaced by a UUID on the line", async () => {
    const { app, seen } = adminApp();
    const ok = await request(app).post('/api/admin/connect/captures?mode=note').set('Authorization', ALI).set('X-Correlation-ID', 'trace-0556-abcd').attach('file', jpeg, 'note.jpg');
    expect(ok.status).toBe(415);
    const forged = await request(app).post('/api/admin/connect/captures?mode=card').set('Authorization', ALI).set('X-Correlation-ID', 'x","level":"info').attach('file', jpeg, 'card.jpg');
    expect(forged.status).toBe(201);
    expect(ok.headers['x-correlation-id']).toBe('trace-0556-abcd');
    expect(forged.headers['x-correlation-id']).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(idOf(connectLines(), 'synapse_connect_capture_received')).toEqual([forged.headers['x-correlation-id']]);
    expect(seen).toEqual([forged.headers['x-correlation-id']]);
  });
});

describe('contacts API', () => {
  const capture = { capture_id: 'cap-corr-0001', method: 'card_photo', fields: { name: 'Marisol Ortega', company: 'Ortega Fabrication', email: 'marisol@example.com' } };

  it("save and confirm log the contact's own id, the same one the lead bridge gets", async () => {
    const { app, contacts } = adminApp();
    const saved = await request(app).post('/api/admin/connect/contacts').set('Authorization', ALI).send(capture);
    expect(saved.status).toBe(201);
    const confirmed = await request(app).post(`/api/admin/connect/contacts/${saved.body.contact.id}/confirm`).set('Authorization', ALI).send({});
    expect(confirmed.status).toBe(200);

    const own = contacts.contacts[0].correlation_id;
    expect(own).toMatch(PLAIN);
    const lines = connectLines();
    expect(idOf(lines, 'synapse_connect_capture_received')).toEqual([own]);
    expect(idOf(lines, 'synapse_connect_contact_confirmed')).toEqual([own]);
    expect(contacts.bridgeCalls.map((c) => c.correlationId)).toEqual([own]);
  });

  it("a confirm with no email (no lead) still logs the contact's own id", async () => {
    const { app, contacts } = adminApp();
    const saved = await request(app).post('/api/admin/connect/contacts').set('Authorization', ALI).send({ ...capture, capture_id: 'cap-corr-0002', fields: { name: 'Kai Lund', company: 'Lund Labs' } });
    const confirmed = await request(app).post(`/api/admin/connect/contacts/${saved.body.contact.id}/confirm`).set('Authorization', ALI).send({});
    expect([saved.status, confirmed.status]).toEqual([201, 200]);
    const line = connectLines().find((l) => l.event === 'synapse_connect_contact_confirmed');
    expect(line).toMatchObject({ correlation_id: contacts.contacts[0].correlation_id, outcome: 'partial', context: { lead: 'no_email' } });
    expect(contacts.bridgeCalls).toHaveLength(0);
  });

  it('a failing save logs the id its response carries', async () => {
    const { app } = adminApp({}, memoryContactDeps({ activeSource: async () => { throw new Error('connection terminated'); } }));
    const r = await request(app).post('/api/admin/connect/contacts').set('Authorization', ALI).send(capture);
    expect(r.status).toBe(500);
    expect(idOf(connectLines(), 'synapse_connect_contact_save_failed')).toEqual([r.headers['x-correlation-id']]);
  });
});

describe('contacts API failures', () => {
  it('get, edit, attach and confirm failures each log the id their response carries', async () => {
    const down = async () => { throw new Error('connection terminated'); };
    const { app } = adminApp({}, memoryContactDeps({ byId: down }));
    const ID = '00000000-0000-4000-8000-000000000001';
    const OTHER = '00000000-0000-4000-8000-000000000002';
    const base = '/api/admin/connect/contacts';
    const got = await request(app).get(`${base}/${ID}`).set('Authorization', ALI);
    const edited = await request(app).patch(`${base}/${ID}`).set('Authorization', ALI).send({ name: 'Kai Lund' });
    const attached = await request(app).post(`${base}/${ID}/attach`).set('Authorization', ALI).send({ existing_id: OTHER });
    const confirmed = await request(app).post(`${base}/${ID}/confirm`).set('Authorization', ALI).send({});
    expect([got.status, edited.status, attached.status, confirmed.status]).toEqual([500, 500, 500, 500]);
    const lines = connectLines();
    expect(idOf(lines, 'synapse_connect_contact_get_failed')).toEqual([got.headers['x-correlation-id']]);
    expect(idOf(lines, 'synapse_connect_contact_edit_failed')).toEqual([edited.headers['x-correlation-id']]);
    expect(idOf(lines, 'synapse_connect_contact_attach_failed')).toEqual([attached.headers['x-correlation-id']]);
    expect(idOf(lines, 'synapse_connect_contact_confirm_failed')).toEqual([confirmed.headers['x-correlation-id']]);
  });
});

describe('public card photo', () => {
  function photoApp(over: Partial<CardPhotoDeps> = {}) {
    const deps: CardPhotoDeps = { sessionExists: async () => true, store: (p) => storeCapture(p, dir), extract: async () => emptyExtraction('unreadable'), ...over };
    const app = express();
    app.set('trust proxy', 1);
    app.use(createAliCardPhotoRouter('/api/ali', deps));
    return app;
  }
  const send = (app: express.Express) => request(app).post(`/api/ali/session/${SESSION}/card-photo`).attach('file', jpeg, 'card.jpg');

  it('the read line and both failure lines log the id the response carries', async () => {
    const read = await send(photoApp());
    const lost = await send(photoApp({ sessionExists: async () => { throw new Error('connection terminated'); } }));
    const failed = await send(photoApp({ extract: async () => { throw new Error('vision upstream down'); } }));
    expect([read.status, lost.status, failed.status]).toEqual([200, 500, 500]);

    const lines = connectLines();
    expect(idOf(lines, 'synapse_connect_card_photo_read')).toEqual([read.headers['x-correlation-id']]);
    expect(idOf(lines, 'synapse_connect_card_photo_failed')).toEqual([lost.headers['x-correlation-id'], failed.headers['x-correlation-id']]);
  });
});

describe('AI services', () => {
  const capped = async () => 1000;
  const never = async (): Promise<never> => { throw new Error('the model must not be called past the cap'); };

  it('the model path, a transcript and a failed transcription log the id they are handed', async () => {
    const card = JSON.stringify({ readable: true, fields: { name: { value: 'Dana Okafor', confidence: 0.95 }, title: { value: null, confidence: 0 }, company: { value: 'Brightline Tile Co', confidence: 0.9 },
      email: { value: null, confidence: 0 }, phone: { value: null, confidence: 0 }, website: { value: null, confidence: 0 }, address: { value: null, confidence: 0 } }, industry: { value: null }, city: { value: null } });
    const x = await extractCard(path.join(dir, 'none.jpg'), 'cid-card-0002', { complete: async () => card, loadImage: async () => 'data:', spentToday: async () => 0, capUsd: 10, model: 'gpt-4o-mini', timeoutMs: 1000 });
    expect(x.source).toBe('model');
    const ok = await transcribeNote(path.join(dir, 'a.webm'), 'cid-note-0002', { transcribe: async () => ({ text: 'Met Kai at the expo.', duration: 20 }), spentToday: async () => 0, recordCost: async () => undefined, capUsd: 10, rate: 0.006, now: () => 0 });
    const bad = await transcribeNote(path.join(dir, 'b.webm'), 'cid-note-0003', { transcribe: async () => { throw new Error('upstream down'); }, spentToday: async () => 0, recordCost: async () => undefined, capUsd: 10, rate: 0.006, now: () => 0 });
    expect([ok.kind, bad.kind]).toEqual(['transcript', 'text_box']);
    const who = JSON.stringify({ fields: { name: { value: 'Kai Lund', confidence: 0.9 }, title: { value: null, confidence: 0 }, company: { value: 'Lund Labs', confidence: 0.9 },
      email: { value: null, confidence: 0 }, phone: { value: null, confidence: 0 }, website: { value: null, confidence: 0 }, address: { value: null, confidence: 0 } }, industry: { value: null }, city: { value: null } });
    const v = await contactFromTranscript('I met Kai Lund from Lund Labs.', 'cid-voice-003', { complete: async () => who, spentToday: async () => 0, capUsd: 10, model: 'gpt-4o-mini', timeoutMs: 1000 });
    expect(v.reason).toBeNull();

    const lines = connectLines();
    expect(idOf(lines, 'synapse_connect_card_extracted')).toEqual(['cid-card-0002']);
    expect(lines.filter((l) => l.event === 'synapse_connect_note_transcribed').map((l) => [l.correlation_id, l.outcome])).toEqual([['cid-note-0002', 'success'], ['cid-note-0003', 'partial']]);
    expect(idOf(lines, 'synapse_connect_voice_contact_read')).toEqual(['cid-voice-003']);
  });

  it('card, note and voice-contact lines log the id they are handed, on the cap path too', async () => {
    await extractCard(path.join(dir, 'none.jpg'), 'cid-card-0001', { complete: never, loadImage: async () => 'data:', spentToday: capped, capUsd: 1, model: 'gpt-4o-mini', timeoutMs: 1000 });
    await transcribeNote(path.join(dir, 'none.webm'), 'cid-note-0001', { transcribe: never, spentToday: capped, recordCost: async () => undefined, capUsd: 1, rate: 0.006, now: () => 0 });
    await contactFromTranscript('I met Kai Lund from Lund Labs.', 'cid-voice-001', { complete: never, spentToday: capped, capUsd: 1, model: 'gpt-4o-mini', timeoutMs: 1000 });
    await contactFromTranscript('   ', 'cid-voice-002', { complete: never, spentToday: capped, capUsd: 1, model: 'gpt-4o-mini', timeoutMs: 1000 });

    const lines = connectLines();
    expect(idOf(lines, 'synapse_connect_card_extracted')).toEqual(['cid-card-0001']);
    expect(idOf(lines, 'synapse_connect_note_transcribed')).toEqual(['cid-note-0001']);
    expect(idOf(lines, 'synapse_connect_voice_contact_read')).toEqual(['cid-voice-001', 'cid-voice-002']);
    // The voice-contact read has no separate cap line: the cap rides on its own read line as the reason.
    expect(idOf(lines, 'synapse_connect_daily_cap_reached').sort()).toEqual(['cid-card-0001', 'cid-note-0001']);
    expect(lines.filter((l) => l.event === 'synapse_connect_voice_contact_read').map((l) => (l.context as { reason: string }).reason)).toEqual(['daily_cap', 'no_transcript']);
  });
});
