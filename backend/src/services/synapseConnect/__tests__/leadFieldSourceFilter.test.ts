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
import { handleAdminExportLeads, handleAdminListLeads } from '../../../controllers/adminLeadController';
import { fieldSourceHandlers, withoutFieldSourceWhenOff } from '../../../controllers/adminLeadFieldSourceController';
import { FLAGS } from '../../../config/featureFlags';
import { LEAD_SOURCE_GROUPS } from '../../leads/leadSourceGroups';
import { ARRIVAL_LABEL, MET_AGAIN_LABEL, fieldSourceForLead, type FieldSourceOption, type FieldSourceReader } from '../leadFieldSource';
import { leadIdsMetThroughVisitsSql } from '../fieldSourceSlug';

const SUMMIT: FieldSourceOption = { slug: 'ai-summit-dallas-2027-01-12', name: 'AI Summit Dallas', kind: 'event', starts_on: '2027-01-12' };
const reader = (rows: FieldSourceOption[] = [SUMMIT], visits: Record<number, string> = {}): FieldSourceReader => ({
  list: async (limit) => rows.slice(0, limit),
  bySlug: async (slug) => rows.find((r) => r.slug === slug) ?? null,
  byVisitLead: async (leadId) => rows.find((r) => r.slug === visits[leadId]) ?? null,
});

/** The field_source clause buildLeadWhere adds: created by the card there, OR linked to a card visit there. */
const clauseFor = (slug: string) => {
  const where = leadService.buildLeadWhere({ field_source: slug });
  return (where[Op.and] as Array<Record<symbol, unknown>>)[0];
};

describe('buildLeadWhere: field_source', () => {
  it('matches only Connect leads from that field source, ANDed with the other filters', () => {
    const where = leadService.buildLeadWhere({ field_source: SUMMIT.slug, status: 'new' });
    expect(where.status).toBe('new');
    expect(where[Op.and]).toHaveLength(1);
    const arms = (where[Op.and][0] as Record<symbol, unknown[]>)[Op.or];
    expect(arms).toHaveLength(2);
    expect(arms[0]).toEqual({ [Op.and]: [{ source: 'synapse_connect' }, { utm_campaign: SUMMIT.slug }] });
    const visitArm = arms[1] as { id: Record<symbol, { val: string }> };
    expect(visitArm.id[Op.in].val).toBe(leadIdsMetThroughVisitsSql(SUMMIT.slug));
  });

  it('the visit arm finds people who were already leads: connect_sessions.lead_id under that source slug', () => {
    const sql = leadIdsMetThroughVisitsSql(SUMMIT.slug)!;
    expect(sql).toContain('FROM connect_sessions cs JOIN field_lead_sources f ON f.id = cs.field_lead_source_id');
    expect(sql).toContain(`WHERE f.slug = '${SUMMIT.slug}'`);
    expect(sql).toContain('cs.lead_id IS NOT NULL');
    expect(sql.startsWith('(SELECT cs.lead_id ')).toBe(true);
  });

  it('a slug that could break out of the quotes never reaches SQL: the clause matches nothing', () => {
    for (const bad of ["x' OR '1'='1", 'Upper-Case', '-leading', 'a'.repeat(161), 'semi;colon']) {
      expect(leadIdsMetThroughVisitsSql(bad)).toBeNull();
      expect(clauseFor(bad)).toEqual({ id: { [Op.is]: null } });
    }
    expect(leadIdsMetThroughVisitsSql('')).toBeNull();
    expect(leadService.buildLeadWhere({ field_source: '' })).toEqual({});
    expect(leadIdsMetThroughVisitsSql('a'.repeat(160))).not.toBeNull();
  });

  it('keeps a website filter intact alongside it (neither overwrites the other)', () => {
    const where = leadService.buildLeadWhere({ field_source: SUMMIT.slug, website: 'open_house' });
    expect(where.source).toEqual({ [Op.in]: ['open_house'] });
    expect(where[Op.and]).toEqual([clauseFor(SUMMIT.slug)]);
  });

  it('a multi-site website filter and field_source both survive in the AND list', () => {
    const where = leadService.buildLeadWhere({ field_source: SUMMIT.slug, website: 'open_house,other' });
    expect(where[Op.and]).toHaveLength(2);
    expect((where[Op.and][0] as Record<symbol, unknown[]>)[Op.or]).toHaveLength(2);
    expect(where[Op.and][1]).toEqual(clauseFor(SUMMIT.slug));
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
  const flagWas = FLAGS.synapseConnect;
  beforeEach(() => {
    FLAGS.synapseConnect = true;
    mockListLeads.mockReset().mockResolvedValue({ leads: [], total: 0, page: 1, totalPages: 0 });
    jest.spyOn(leadService, 'listLeads').mockImplementation(mockListLeads);
  });
  afterEach(() => { FLAGS.synapseConnect = flagWas; jest.restoreAllMocks(); });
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

  it('Synapse Connect off: field_source is ignored, so the list is exactly what it was before', async () => {
    FLAGS.synapseConnect = false;
    const res = await request(app()).get(`/api/admin/leads?field_source=${SUMMIT.slug}&status=new`);
    expect(res.status).toBe(200);
    expect(mockListLeads.mock.calls[0][0]).not.toHaveProperty('field_source');
    expect(mockListLeads.mock.calls[0][0]).toMatchObject({ status: 'new' });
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

  it('a lead from another source that exchanged on the card: the source of its card visit, "already a lead"', async () => {
    const r = reader([SUMMIT], { 41: SUMMIT.slug });
    expect(await fieldSourceForLead({ id: 41, source: 'open_house', utm_campaign: 'spring', form_type: 'contact' }, r))
      .toEqual({ ...SUMMIT, arrival: MET_AGAIN_LABEL, known: true });
    expect(await fieldSourceForLead({ id: 42, source: 'open_house', utm_campaign: 'spring', form_type: 'contact' }, r)).toBeNull();
  });

  it('no id, or a non-positive id: no visit lookup at all', async () => {
    const r = reader([SUMMIT], { 0: SUMMIT.slug }); const spy = jest.spyOn(r, 'byVisitLead');
    expect(await fieldSourceForLead({ source: 'open_house' }, r)).toBeNull();
    expect(await fieldSourceForLead({ id: 0, source: 'open_house' }, r)).toBeNull();
    expect(spy).not.toHaveBeenCalled();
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

describe('GET /api/admin/leads/export?field_source= (the CSV follows the same switch)', () => {
  const flagWas = FLAGS.synapseConnect;
  let csvSpy: jest.SpyInstance;
  beforeEach(() => { csvSpy = jest.spyOn(leadService, 'generateLeadCsv').mockResolvedValue({ csv: 'id\n', rowCount: 0, truncated: false } as never); });
  afterEach(() => { FLAGS.synapseConnect = flagWas; jest.restoreAllMocks(); });
  const app = () => {
    const a = express();
    a.get('/api/admin/leads/export', (req: Request, res: Response, next: NextFunction) => handleAdminExportLeads(req, res, next));
    a.use((err: Error, _req: Request, res: Response, _next: NextFunction) => { res.status(500).json({ error: err.message }); });
    return a;
  };

  it('on: the export is filtered to the field source', async () => {
    FLAGS.synapseConnect = true;
    expect((await request(app()).get(`/api/admin/leads/export?field_source=${SUMMIT.slug}`)).status).toBe(200);
    expect(csvSpy.mock.calls[0][0]).toMatchObject({ field_source: SUMMIT.slug });
  });

  it('off: field_source is dropped from the export, every other filter kept', async () => {
    FLAGS.synapseConnect = false;
    expect((await request(app()).get(`/api/admin/leads/export?field_source=${SUMMIT.slug}&status=new`)).status).toBe(200);
    expect(csvSpy.mock.calls[0][0]).not.toHaveProperty('field_source');
    expect(csvSpy.mock.calls[0][0]).toMatchObject({ status: 'new' });
  });
});

describe('field-source routes', () => {
  const app = (findLead: (id: number) => Promise<unknown>, on = true) => {
    const h = fieldSourceHandlers(reader(), findLead as never, () => on);
    const a = express();
    a.get('/api/admin/leads/field-sources', h.list);
    a.get('/api/admin/leads/:id/field-source', h.one);
    a.use((err: Error, _req: Request, res: Response, _next: NextFunction) => { res.status(500).json({ error: err.message }); });
    return a;
  };

  it('Synapse Connect off: both answer 404 and never read', async () => {
    const r = reader(); const listSpy = jest.spyOn(r, 'list'); const find = jest.fn(async () => ({ source: 'synapse_connect' }));
    const h = fieldSourceHandlers(r, find as never, () => false);
    const a = express();
    a.get('/api/admin/leads/field-sources', h.list);
    a.get('/api/admin/leads/:id/field-source', h.one);
    expect((await request(a).get('/api/admin/leads/field-sources')).status).toBe(404);
    expect((await request(a).get('/api/admin/leads/7/field-source')).status).toBe(404);
    expect(listSpy).not.toHaveBeenCalled();
    expect(find).not.toHaveBeenCalled();
  });

  it('the default follows FLAGS.synapseConnect on every request', async () => {
    const flagWas = FLAGS.synapseConnect;
    const h = fieldSourceHandlers(reader(), (async () => null) as never);
    const a = express(); a.get('/x', h.list);
    try {
      FLAGS.synapseConnect = false; expect((await request(a).get('/x')).status).toBe(404);
      FLAGS.synapseConnect = true; expect((await request(a).get('/x')).status).toBe(200);
    } finally { FLAGS.synapseConnect = flagWas; }
  });

  it('withoutFieldSourceWhenOff keeps every other filter and drops only field_source', () => {
    expect(withoutFieldSourceWhenOff({ field_source: 'x', status: 'new' }, false)).toEqual({ status: 'new' });
    expect(withoutFieldSourceWhenOff({ field_source: 'x', status: 'new' }, true)).toEqual({ field_source: 'x', status: 'new' });
    const none = { status: 'new' } as { status: string; field_source?: string };
    expect(withoutFieldSourceWhenOff(none, false)).toBe(none);
  });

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
