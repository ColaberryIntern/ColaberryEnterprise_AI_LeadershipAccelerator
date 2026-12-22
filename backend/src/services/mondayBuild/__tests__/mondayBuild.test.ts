/** BE7.2: the Monday build session. Which event it is, and a sign-up that never touches the Open House list. */
import express from 'express';
import fs from 'fs';
import path from 'path';
import request from 'supertest';
import { GENERIC_MONDAY_TITLE, nextMondayBuild, pickMondayBuild, withChosenTopic } from '../nextMondayBuild';
import type { MondayDeps } from '../mondayBuildSignup';
import { signupDoor } from '../../leads/signupDoor';
import { buildExplorerWelcomeHtml } from '../../welcome/explorerWelcomeEmail';
import { mondayBuildRoutes } from '../../../routes/mondayBuildRoutes';

const ev = (id: string, title: string, starts_at: string, registration_url: string | null = `https://www.eventbrite.com/e/${id}`) =>
  ({ id, title, starts_at, registration_url }) as never;
const NOW = new Date('2026-12-15T18:00:00Z'); // Tuesday noon Central
const MONDAY = ev('m1', ' Get Your Mondays Back ', '2026-12-22T00:30:00Z'); // Monday Dec 21, 6:30 PM Central, already Tuesday in UTC

describe('the next Monday session', () => {
  it('is found by its Central day and hour, and labeled in Central time', () => {
    expect(pickMondayBuild([MONDAY], NOW)).toEqual({
      event_id: 'm1', title: 'Get Your Mondays Back', starts_at: '2026-12-22T00:30:00.000Z', date_label: 'Monday, December 21', time_label: '6:30 PM CT',
      registration_url: 'https://www.eventbrite.com/e/m1',
    });
  });

  it('skips the Open House, other days, a Monday lunch session and one that has started', () => {
    const others = [
      ev('oh', 'AI Open House', '2026-12-22T00:30:00Z'), ev('thu', 'Build night', '2026-12-18T00:30:00Z'),
      ev('noon', 'Lunch session', '2026-12-21T18:00:00Z'), ev('past', 'Last week', '2026-12-15T00:30:00Z'),
    ];
    expect(pickMondayBuild(others, NOW)).toBeNull();
    expect(pickMondayBuild([ev('m2', 'Later', '2026-12-29T00:30:00Z'), ...others, MONDAY], NOW)?.event_id).toBe('m1');
    expect(pickMondayBuild([MONDAY], new Date('2026-12-22T00:30:00Z'))).toBeNull();
  });

  it('never hands out a link that is not https', () => {
    expect(pickMondayBuild([ev('m', 'X', '2026-12-22T00:30:00Z', 'javascript:alert(1)')], NOW)?.registration_url).toBeNull();
    expect(pickMondayBuild([ev('m', 'X', '2026-12-22T00:30:00Z', null)], NOW)?.registration_url).toBeNull();
  });

  describe('its name comes from the topic chosen in Weekly Live, never from the Eventbrite placeholder', () => {
    // 2026-12-22: the Dec 28 event still carried the Dec 21 class's name until Ali gave the next topic.
    const STALE = ev('dec28', 'Last-Minute Christmas Shopping, Done in One Hour', '2026-12-29T00:30:00Z');
    const AFTER = new Date('2026-12-22T18:00:00Z');

    it('shows the chosen topic, asked for by the class\'s Central date', async () => {
      const asked: string[] = [];
      const m = await nextMondayBuild(async () => [STALE], () => AFTER, 1000, async (d) => { asked.push(d); return ' Your Know-How Is Now a Product '; });
      expect(asked).toEqual(['2026-12-28']); // 00:30 UTC on the 29th is Monday evening the 28th, Central
      expect(m).toMatchObject({ event_id: 'dec28', title: 'Your Know-How Is Now a Product', date_label: 'Monday, December 28', time_label: '6:30 PM CT' });
    });

    it('shows the plain name, with the date, time and seat link kept, before a topic is chosen', async () => {
      const m = await nextMondayBuild(async () => [STALE], () => AFTER, 1000, async () => null);
      expect(m).toMatchObject({ title: GENERIC_MONDAY_TITLE, date_label: 'Monday, December 28', registration_url: 'https://www.eventbrite.com/e/dec28' });
      expect(JSON.stringify(m)).not.toMatch(/Christmas/);
    });

    it('a topic lookup that fails or hangs costs only the name, never the session', async () => {
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
      expect((await nextMondayBuild(async () => [STALE], () => AFTER, 1000, async () => { throw new Error('db down'); }))?.title).toBe(GENERIC_MONDAY_TITLE);
      expect((await nextMondayBuild(async () => [STALE], () => AFTER, 20, () => new Promise(() => undefined)))?.title).toBe(GENERIC_MONDAY_TITLE);
      expect(warn.mock.calls.map((c) => JSON.parse(c[0] as string).event)).toEqual(['next_session_topic_unavailable', 'next_session_topic_unavailable']);
      warn.mockRestore();
    });

    it('a blank chosen topic is the plain name too', () => {
      const m = pickMondayBuild([STALE], AFTER)!;
      expect(withChosenTopic(m, '   ').title).toBe(GENERIC_MONDAY_TITLE);
      expect(withChosenTopic(m, null).title).toBe(GENERIC_MONDAY_TITLE);
    });
  });

  it('is null, not a guess, when the list fails or hangs', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(await nextMondayBuild(async () => { throw new Error('down'); })).toBeNull();
    expect(await nextMondayBuild(() => new Promise(() => undefined), () => NOW, 20)).toBeNull();
    expect(JSON.parse(warn.mock.calls[1][0] as string).error_class).toBe('TimeoutError');
    warn.mockRestore();
  });
});

describe('POST /api/v1/monday-build/signup', () => {
  const session = pickMondayBuild([MONDAY], NOW);
  const body = { name: 'Dana', email: 'dana@example.com', phone: '(512) 555-0142', page_url: 'https://x.co/monday-build?from=split-the-work&tl=AB2C', heard_from: 'linkedin' };
  const deps = (over: Partial<MondayDeps> = {}) => ({
    enroll: jest.fn(async () => ({ enrollment: { id: 'e-1', email: body.email, portal_enabled: true }, created: true })),
    emailConsent: jest.fn(async () => undefined), phoneConsent: jest.fn(async () => undefined), session: jest.fn(async () => session),
    ensureLead: jest.fn(async () => 7), note: jest.fn(async () => undefined), greet: jest.fn(), ...over,
  }) as unknown as MondayDeps & Record<string, jest.Mock>;
  const post = (d: MondayDeps, b: unknown = body) => {
    const app = express(); app.use(express.json()); app.use(mondayBuildRoutes(d));
    return request(app).post('/api/v1/monday-build/signup').send(b as object);
  };
  let spies: jest.SpyInstance[];
  beforeEach(() => { spies = [jest.spyOn(console, 'log').mockImplementation(() => undefined), jest.spyOn(console, 'error').mockImplementation(() => undefined)]; });
  afterEach(() => spies.forEach((s) => s.mockRestore()));

  it('makes the account, keeps the session and the answer with the lead, and returns the Eventbrite page', async () => {
    const d = deps();
    const res = await post(d);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ ok: true, created: true, session: { event_id: 'm1', registration_url: 'https://www.eventbrite.com/e/m1' } });
    expect(d.note).toHaveBeenCalledWith({ leadId: 7, pageUrl: body.page_url, heardFrom: 'linkedin', form: 'monday_build', signup: { session: 'monday_build', event_id: 'm1', starts_at: session!.starts_at } });
  });

  it('an existing account gets 200, no sign-in and no second greeting', async () => {
    const d = deps({ enroll: jest.fn(async () => ({ enrollment: { id: 'e-1', email: body.email }, created: false })) as never });
    const res = await post(d);
    expect([res.status, res.body.access]).toEqual([200, null]);
    expect(d.greet).not.toHaveBeenCalled();
  });

  it.each([[{ ...body, email: 'nope' }], [{ ...body, phone: '123' }], [{ ...body, name: ' ' }], [{ ...body, admin: true }], [{}]])('refuses %j with 400 and makes nothing', async (b) => {
    const d = deps();
    expect((await post(d, b)).status).toBe(400);
    expect(d.enroll).not.toHaveBeenCalled();
  });

  it('a failing consent write or attribution does not cost the sign-up', async () => {
    const boom = jest.fn(async () => { throw new Error('down'); }) as never;
    expect((await post(deps({ emailConsent: boom, phoneConsent: boom, note: boom }))).status).toBe(201);
  });

  it('a failing account write is a 500 that says nothing about why', async () => {
    const res = await post(deps({ enroll: jest.fn(async () => { throw new Error('relation enrollments'); }) as never }));
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain('relation');
  });

  it('no session this week still signs the person up', async () => {
    const res = await post(deps({ session: jest.fn(async () => null) }));
    expect([res.status, res.body.session]).toEqual([201, null]);
  });

  it('is limited to 5 in 15 minutes', async () => {
    const app = express(); app.use(express.json()); app.use(mondayBuildRoutes(deps()));
    const codes: number[] = [];
    for (let i = 0; i < 6; i += 1) codes.push((await request(app).post('/api/v1/monday-build/signup').send(body)).status);
    expect(codes).toEqual([201, 201, 201, 201, 201, 429]);
  });

  it('never writes to the Open House list: that list sends its own reminders', () => {
    const d = deps();
    return post(d).then(() => expect(d.enroll).toHaveBeenCalledWith(expect.objectContaining({ door: 'monday_build', source: 'Monday build signup (public)' }))).then(() => {
    const src = ['mondayBuildSignup.ts', 'nextMondayBuild.ts'].map((f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8')).join('\n');
    const imports = src.split('\n').filter((l) => /^import|import\(/.test(l.trim())).join('\n');
    expect(imports).not.toMatch(/openHouse(Registration|Signup|Enroll|Service)/i);
    expect(src).not.toMatch(/OpenHouseRegistration|registerForOpenHouse/);
    });
  });

  it('is labeled and welcomed as a Monday sign-up: no Open House in the lead or the email', () => {
    const door = signupDoor('monday_build');
    expect(door.leadSource).toBe('monday_build');
    const mail = { fullName: 'Dana', portalLink: 'https://x.co/portal/verify?token=t' };
    const monday = buildExplorerWelcomeHtml({ ...mail, door: 'monday_build' });
    expect(monday).not.toMatch(/open house/i);
    expect(monday).toContain('because you signed up for the Colaberry Monday build');
    // Every other door keeps exactly what it had.
    expect(signupDoor(undefined)).toEqual({ leadSource: 'open_house', template: 'explorer' });
    expect(buildExplorerWelcomeHtml(mail)).toContain('you signed up for a Colaberry Open House');
  });
});

describe('the lead of an account that has none', () => {
  const body = { name: 'Dana', email: 'Dana@Example.com', phone: '(512) 555-0142', page_url: '/monday-build' } as never;
  const push = jest.fn(async () => undefined);
  const Lead = { findOne: jest.fn(), findOrCreate: jest.fn() };
  const ensure = () => {
    let run!: (b: never) => Promise<number | null>;
    jest.isolateModules(() => {
      jest.doMock('../../enrollmentService', () => ({ createExplorerEnrollment: jest.fn(), pushLeadToGhl: push }));
      jest.doMock('../../../models', () => ({ Lead }));
      jest.doMock('../../leads/explorerSourceAttribution', () => ({ resolveDoorSourceId: async () => ({ sourceId: 'src-1' }) }));
      run = jest.requireActual<typeof import('../mondayBuildSignup')>('../mondayBuildSignup').defaultMondayDeps.ensureLead as never;
    });
    return run(body);
  };
  beforeEach(() => { push.mockClear(); Lead.findOne.mockReset(); Lead.findOrCreate.mockReset(); });

  it('is made as a Monday lead with its campaign, and sent to the CRM once', async () => {
    Lead.findOne.mockResolvedValue(null);
    Lead.findOrCreate.mockResolvedValue([{ id: 91 }, true]);
    expect(await ensure()).toBe(91);
    expect(Lead.findOrCreate.mock.calls[0][0]).toMatchObject({ where: { email: 'dana@example.com' }, defaults: { source: 'monday_build', form_type: 'monday_build', utm_source: 'monday_build', source_id: 'src-1' } });
    expect(push).toHaveBeenCalledTimes(1);
  });

  it('is left alone when there is one, or when another request just made it', async () => {
    Lead.findOne.mockResolvedValue({ id: 12 });
    expect(await ensure()).toBe(12);
    Lead.findOne.mockResolvedValue(null);
    Lead.findOrCreate.mockResolvedValue([{ id: 13 }, false]);
    expect(await ensure()).toBe(13);
    expect(push).not.toHaveBeenCalled();
  });
});
