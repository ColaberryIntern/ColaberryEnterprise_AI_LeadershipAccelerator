import raw from '../industryLibrary.json';
import {
  GENERAL_ID, GENERAL_SCHEMA, INDUSTRY_SCHEMA, NUMBERS_STATUS, DEFAULT_HOURLY_RATE, generalLibrary, industryById, listIndustries, opportunityByKey,
  opportunityKeys, parseLibrary,
} from '../expressLibrary';

// `any` is deliberate in this file: the rejection tests build invalid documents the library types forbid.
const clone = (): any => JSON.parse(JSON.stringify(raw));

describe('expressLibrary: schema', () => {
  it('parses the shipped library: ten industries, three opportunities each, thirty unique keys', () => {
    const lib = parseLibrary(raw);
    expect(lib.industries).toHaveLength(10);
    lib.industries.forEach((i) => expect(i.opportunities).toHaveLength(3));
    expect(opportunityKeys()).toHaveLength(30);
    expect(new Set(opportunityKeys()).size).toBe(30);
  });

  it('every opportunity has four AI roles, four outputs, two approval points and the three starting numbers', () => {
    for (const key of opportunityKeys()) {
      const o = opportunityByKey(key)!;
      expect([o.aiRoles.length, o.aiVerbs.length, o.outputs.length, o.humanGates.length]).toEqual([4, 4, 4, 2]);
      expect(o.perWeek).toBeGreaterThan(0);
      expect(o.minutesEach).toBeGreaterThan(0);
      expect(o.recovery).toBeGreaterThan(0);
      expect(o.recovery).toBeLessThan(1);
    }
  });

  it('the general library passes the general schema: the industry shape with no keywords', () => {
    const g = generalLibrary();
    expect(() => GENERAL_SCHEMA.parse(g)).not.toThrow();
    g.opportunities.forEach((o) => expect(() => INDUSTRY_SCHEMA.shape.opportunities.element.parse(o)).not.toThrow());
    expect(g.id).toBe(GENERAL_ID);
    expect(g.name).toBe('General business');
    expect(g.keywords).toEqual([]);
    expect(g.opportunities).toHaveLength(3);
    g.opportunities.forEach((o) => expect(o.humanGates).toHaveLength(2));
  });

  it('marks every number as an illustrative default awaiting review', () => {
    expect(NUMBERS_STATUS).toBe('illustrative_defaults');
    expect(DEFAULT_HOURLY_RATE).toBe(30);
  });

  it.each([
    ['a general library with two opportunities', (g: any) => { g.opportunities = g.opportunities.slice(0, 2); }],
    ['a general library that claims keywords', (g: any) => { g.keywords = ['consult']; }],
    ['a general library under another id', (g: any) => { g.id = 'services'; }],
  ])('the general schema rejects %s', (_label, mutate) => {
    const g = JSON.parse(JSON.stringify(generalLibrary()));
    mutate(g);
    expect(() => GENERAL_SCHEMA.parse(g)).toThrow();
  });

  it.each([
    ['an opportunity with three AI roles', (d: any) => { d.industries[0].opportunities[0].aiRoles.pop(); }],
    ['an opportunity with one approval point', (d: any) => { d.industries[2].opportunities[1].humanGates.pop(); }],
    ['recovery of 1 or more', (d: any) => { d.industries[1].opportunities[0].recovery = 1; }],
    ['a missing perWeek', (d: any) => { delete d.industries[3].opportunities[2].perWeek; }],
    ['an unexpected field', (d: any) => { d.industries[4].opportunities[0].clientName = 'x'; }],
    ['a duplicate opportunity key', (d: any) => { d.industries[0].opportunities[1].key = d.industries[0].opportunities[0].key; }],
    ['a key outside its industry', (d: any) => { d.industries[0].opportunities[0].key = 'healthcare.faster_estimates'; }],
    ['a duplicate industry id', (d: any) => { d.industries[1].id = d.industries[0].id; d.industries[1].opportunities.forEach((o: any, n: number) => { o.key = `${d.industries[0].id}.dup_${'abc'[n]}`; }); }],
    ['a general industry that does not exist', (d: any) => { d.generalIndustryId = 'nowhere'; }],
    ['numbers no longer flagged for review', (d: any) => { d.review.status = 'measured'; }],
    ['nine industries', (d: any) => { d.industries.pop(); }],
  ])('rejects %s', (_label, mutate) => {
    const doc = clone();
    mutate(doc);
    expect(() => parseLibrary(doc)).toThrow();
  });
});

describe('expressLibrary: lookups', () => {
  it('finds an industry and an opportunity by id and key', () => {
    expect(industryById('construction')?.name).toBe('Construction');
    expect(opportunityByKey('construction.faster_estimates')?.title).toBe('Faster estimates');
    expect(opportunityByKey('services.project_reporting')?.unit).toBe('status reports');
    expect(opportunityByKey('healthcare.scheduling')?.perWeek).toBe(150);
  });

  it('"general" returns the general library, not an industry claim', () => {
    expect(industryById(GENERAL_ID)?.name).toBe('General business');
    expect(industryById(GENERAL_ID)?.opportunities.map((o) => o.key)).toEqual(industryById('services')?.opportunities.map((o) => o.key));
  });

  it('unknown ids and keys return undefined', () => {
    expect(industryById('astrology')).toBeUndefined();
    expect(industryById('')).toBeUndefined();
    expect(opportunityByKey('construction.time_travel')).toBeUndefined();
    expect(opportunityByKey('')).toBeUndefined();
  });

  it('lookups are pure: callers cannot change the library through a returned object', () => {
    expect(() => { generalLibrary().name = 'changed'; }).toThrow(TypeError);
    expect(() => { generalLibrary().opportunities[0].perWeek = 1; }).toThrow(TypeError);
    expect(() => { industryById('construction')!.opportunities[0].aiRoles.push('x'); }).toThrow(TypeError);
    expect(() => { (listIndustries() as any).pop(); }).toThrow(TypeError);
    expect(generalLibrary().name).toBe('General business');
    expect(opportunityByKey('services.proposal_creation')?.perWeek).toBe(8);
    expect(listIndustries()).toHaveLength(10);
  });
});

describe('expressLibrary: public-repo copy rules', () => {
  const all = JSON.stringify(raw);
  it('has no em dashes and never says "free"', () => {
    expect(all).not.toContain('\u2014');
    expect(all).not.toMatch(/\bfree\b/i);
  });
  it('names no company: no Inc, LLC, Corp, Ltd or Group in any row', () => {
    expect(all).not.toMatch(/\b(Inc|LLC|Corp|Ltd|Group)\b/);
  });
  it('icons are RemixIcon classes', () => {
    listIndustries().forEach((i) => expect(i.icon).toMatch(/^ri-/));
  });
});
