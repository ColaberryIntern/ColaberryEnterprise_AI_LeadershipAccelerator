/**
 * SC2.3: Admin leads can filter by where Ali met a lead, and each lead shows its field source.
 * The filter is part of the shared buildLeadWhere (so the table and the CSV export agree); the lookup and its routes
 * are services/synapseConnect/leadFieldSource.ts and controllers/adminLeadFieldSourceController.ts.
 */
const mockListLeads = jest.fn();
jest.mock('../../leads/leadViewPreferenceService', () => ({
  resolveWebsiteFilter: async (_s: unknown, _r: unknown, w?: string) => (w ? w.split(',') : []),
  getLeadViewPreference: jest.fn(), saveLeadViewPreference: jest.fn(), clearLeadViewPreference: jest.fn(),
}));
jest.mock('../../leads/ghlLinkDecorator', () => ({ withGhlContactUrls: async (l: unknown) => l, withGhlContactUrl: async (l: unknown) => l }));

import express, { type NextFunction, type Request, type Response } from 'express';
import request from 'supertest';
import { Op } from 'sequelize';
import * as leadService from '../../leadService';
import { leadFilterSchema } from '../../../schemas/leadAdminSchema';
import { handleAdminListLeads } from '../../../controllers/adminLeadController';
import { fieldSourceHandlers } from '../../../controllers/adminLeadFieldSourceController';
import { LEAD_SOURCE_GROUPS } from '../../leads/leadSourceGroups';
import { ARRIVAL_LABEL, fieldSourceForLead, type FieldSourceOption, type FieldSourceReader } from '../leadFieldSource';

const SUMMIT: FieldSourceOption = { slug: 'ai-summit-dallas-2027-01-12', name: 'AI Summit Dallas', kind: 'event', starts_on: '2027-01-12' };
const reader = (rows: FieldSourceOption[] = [SUMMIT]): FieldSourceReader => ({
  list: async (limit) => rows.slice(0, limit),
  bySlug: async (slug) => rows.find((r) => r.slug === slug) ?? null,
});

describe('buildLeadWhere: field_source', () => {
  it('matches only Connect leads from that field source, ANDed with the other filters', () => {
    const where = leadService.buildLeadWhere({ field_source: SUMMIT.slug, status: 'new' });
    expect(where.status).toBe('new');
    expect(where[Op.and]).toEqual([{ source: 'synapse_connect' }, { utm_campaign: SUMMIT.slug }]);
  });

  it('keeps a website filter intact alongside it (neither overwrites the other)', () => {
    const where = leadService.buildLeadWhere({ field_source: SUMMIT.slug, website: 'open_house' });
    expect(where.source).toEqual({ [Op.in]: ['open_house'] });
    expect(where[Op.and]).toEqual([{ source: 'synapse_connect' }, { utm_campaign: SUMMIT.slug }]);
  });

  it('leads from other sources are unchanged: without field_source there is no new clause', () => {
    expect(leadService.buildLeadWhere({})).toEqual({});
    const where = leadService.buildLeadWhere({ source: 'contact', website: 'open_house' });
    expect(where[Op.and]).toBeUndefined();
    expect(where.form_type).toBe('contact');
  });
});

describe('leadFilterSchema: field_source', () => {
  it('accepts a slug up to 160 characters and lowercases it', () => {
    expect(leadFilterSchema.parse({ field_source: 'AI-Summit-Dallas' }).field_source).toBe('ai-summit-dallas');
    expect(leadFilterSchema.parse({ field_source: 'a'.repeat(160) }).field_source).toHaveLength(160);
  });
  it.each([['a'.repeat(161)], ['bad slug'], ['../etc'], ['-leading-dash'], ["x'; drop table leads;--"], ['']])('refuses %p', (v) => {
    expect(leadFilterSchema.safeParse({ field_source: v }).success).toBe(false);
  });
});

describe('GET /api/admin/leads?field_source=', () => {
  beforeEach(() => {
    mockListLeads.mockReset().mockResolvedValue({ leads: [], total: 0, page: 1, totalPages: 0 });
    jest.spyOn(leadService, 'listLeads').mockImplementation(mockListLeads);
  });
  afterEach(() => jest.restoreAllMocks());
  const app = () => {
    const a = express();
    a.get('/api/admin/leads', (req: Request, res: Response, next: NextFunction) => handleAdminListLeads(req, res, next));
    a.use((err: Error, _req: Request, res: Response, _next: NextFunction) => { res.status(500).json({ error: err.message }); });
    return a;
  };

  it('passes the slug to listLeads', async () => {
    const res = await request(app()).get(`/api/admin/leads?field_source=${SUMMIT.slug}`);
    expect(res.status).toBe(200);
    expect(mockListLeads.mock.calls[0][0]).toMatchObject({ field_source: SUMMIT.slug });
  });

  it('an unknown source answers an empty list, not an error', async () => {
    const res = await request(app()).get('/api/admin/leads?field_source=no-such-event');
    expect(res.status).toBe(200);
    expect(res.body.leads).toEqual([]);
    expect(mockListLeads.mock.calls[0][0].field_source).toBe('no-such-event');
  });

  it('a malformed value answers 400 and lists nothing', async () => {
    const res = await request(app()).get('/api/admin/leads?field_source=bad%20slug!');
    expect(res.status).toBe(400);
    expect(mockListLeads).not.toHaveBeenCalled();
  });
});

describe('Synapse Connect lead group', () => {
  it('is an enterprise event group over source synapse_connect', () => {
    expect(LEAD_SOURCE_GROUPS.find((g) => g.key === 'synapse_connect')).toMatchObject({ kind: 'event', audience: 'enterprise', sources: ['synapse_connect'] });
  });
});

describe('fieldSourceForLead', () => {
  it('names the source, kind, date and how the lead arrived', async () => {
    expect(await fieldSourceForLead({ source: 'synapse_connect', utm_campaign: SUMMIT.slug, form_type: 'card_exchange' }, reader()))
      .toEqual({ ...SUMMIT, arrival: 'Exchanged on the card', known: true });
  });
  it.each(Object.entries(ARRIVAL_LABEL))('labels %s', async (formType, label) => {
    expect((await fieldSourceForLead({ source: 'synapse_connect', utm_campaign: SUMMIT.slug, form_type: formType }, reader()))?.arrival).toBe(label);
  });
  it('any other source is null (other leads unchanged)', async () => {
    expect(await fieldSourceForLead({ source: 'open_house', utm_campaign: SUMMIT.slug, form_type: 'card_exchange' }, reader())).toBeNull();
  });
  it('a slug with no row still answers, marked unknown', async () => {
    expect(await fieldSourceForLead({ source: 'synapse_connect', utm_campaign: 'gone-event', form_type: 'captured_card' }, reader()))
      .toEqual({ slug: 'gone-event', name: 'gone-event', kind: 'unknown', starts_on: null, arrival: 'Captured by Ali (card photo)', known: false });
  });
  it('a malformed or missing slug never reaches the database', async () => {
    const r = reader(); const spy = jest.spyOn(r, 'bySlug');
    expect(await fieldSourceForLead({ source: 'synapse_connect', utm_campaign: null, form_type: 'x' }, r)).toMatchObject({ known: false, arrival: 'Synapse Connect' });
    expect(spy).not.toHaveBeenCalled();
  });
});

describe('field-source routes', () => {
  const app = (findLead: (id: number) => Promise<unknown>) => {
    const h = fieldSourceHandlers(reader(), findLead as never);
    const a = express();
    a.get('/api/admin/leads/field-sources', h.list);
    a.get('/api/admin/leads/:id/field-source', h.one);
    a.use((err: Error, _req: Request, res: Response, _next: NextFunction) => { res.status(500).json({ error: err.message }); });
    return a;
  };

  it('lists the options', async () => {
    const res = await request(app(async () => null)).get('/api/admin/leads/field-sources');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ field_sources: [SUMMIT] });
  });

  it('one lead: its field source, null for another source, 404 missing, 400 malformed', async () => {
    const leads: Record<number, unknown> = {
      7: { source: 'synapse_connect', utm_campaign: SUMMIT.slug, form_type: 'captured_voice' },
      8: { get: () => ({ source: 'colaberry', utm_campaign: '', form_type: 'contact' }) },
    };
    const a = app(async (id) => leads[id] ?? null);
    expect((await request(a).get('/api/admin/leads/7/field-source')).body.field_source).toMatchObject({ name: 'AI Summit Dallas', arrival: 'Captured by Ali (voice note)' });
    expect((await request(a).get('/api/admin/leads/8/field-source')).body).toEqual({ field_source: null });
    expect((await request(a).get('/api/admin/leads/99/field-source')).status).toBe(404);
    expect((await request(a).get('/api/admin/leads/abc/field-source')).status).toBe(400);
  });

  it('a database error goes to the error handler (500), never a silent empty answer', async () => {
    const res = await request(app(async () => { throw new Error('db down'); })).get('/api/admin/leads/7/field-source');
    expect(res.status).toBe(500);
  });
});
