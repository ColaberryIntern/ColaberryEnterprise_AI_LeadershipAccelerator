/**
 * The justification gate on the write path: what it refuses, what it must never refuse, and where
 * it sits relative to the UPDATE.
 *
 * D6 of the demo ladder. Ali, 4 Dec: "Make the system justify their design instead of accepting
 * everything." The engine now generates a reason for every design decision it makes, and this is
 * the boundary that decides whether a spec may be stored with the reasons it produced.
 *
 * Two properties matter here and they pull in opposite directions, which is why they get their own
 * file rather than a couple of cases appended to the big store suite:
 *
 *   1. A spec the engine CANNOT explain must not be stored. Otherwise the promise is decoration.
 *   2. A SIMPLE spec must be stored anyway. A one-table business has fewer decisions, so it earns
 *      fewer reasons, and refusing it would be charging a client for being simple.
 *
 * The second property is not hypothetical. Wiring this gate against the full bar refused 27 tests
 * at once, including a spec the real generator produced from a one-table data model, which scores
 * TEN reasons against a floor of 25. That measurement is why the write path is held to
 * `rationaleDefects` (theater plus completeness, both size-independent) while the volume floors
 * are held in `designRationale.test.ts` against fixtures that do not change.
 */
jest.mock('../../../config/database', () => ({ sequelize: { query: jest.fn() } }));
jest.mock('../demoShape/designRationale', () => {
  const real = jest.requireActual('../demoShape/designRationale');
  return { ...real, rationaleDefects: jest.fn(real.rationaleDefects) };
});

/* eslint-disable @typescript-eslint/no-var-requires */
const { sequelize } = require('../../../config/database') as { sequelize: { query: jest.Mock } };
const { rationaleDefects } = require('../demoShape/designRationale') as { rationaleDefects: jest.Mock };
const { persistConnectedDemoSpec } = require('../connectedDemoStore') as typeof import('../connectedDemoStore');
const { RESTRICTED_PROJECT_FIELDS } = require('../demoSpec/contentPolicy') as typeof import('../demoSpec/contentPolicy');

type Loose = Record<string, unknown>;

const cleanRow = (): Loose => {
  const row: Loose = {};
  for (const f of RESTRICTED_PROJECT_FIELDS) row[f] = null;
  return row;
};

/**
 * The simplest spec that is still a demo: one entity, two columns, one page that draws them.
 *
 * Deliberately at the low end. This is the shape the gate must NOT refuse, so making it richer to
 * get a greener test would delete the only thing this fixture proves.
 */
const simpleSpec = (): Loose => ({
  schema_version: 2,
  environment: 'demo',
  app: {
    name: 'Coverage',
    descriptor: 'Fills open shifts.',
    accent: '#C20E1E',
    persona: { name: 'Dana', role: 'Operator' },
  },
  entities: {
    gap: {
      label: 'Gap',
      plural: 'Gaps',
      fields: [
        { key: 'office', label: 'Office', type: 'text' },
        { key: 'starts_at', label: 'Starts', type: 'datetime' },
      ],
      rows: [{ id: 'g1', office: 'Riverside', starts_at: '2026-01-05T09:00:00Z' }],
    },
  },
  screens: { schedule: { type: 'schedule', title: 'Coverage', entity: 'gap' } },
  nav: [{ group: 'Coverage', items: [{ screen: 'schedule', label: 'Coverage', icon: 'calendar' }] }],
  events: [],
});

const persist = (spec: Loose = simpleSpec()) => {
  sequelize.query.mockReset();
  sequelize.query.mockImplementation((sql: string) => (/^\s*SELECT/i.test(sql)
    ? Promise.resolve([cleanRow()])
    : Promise.resolve([{ demo_share_token: 'tok', demo_share_enabled: false }])));
  return persistConnectedDemoSpec('p1', spec as never, {});
};

const writes = () => sequelize.query.mock.calls.filter((c: unknown[]) => /^\s*UPDATE/i.test(String(c[0])));

beforeEach(() => rationaleDefects.mockClear());

describe('a spec is stored only if the engine can say why it looks the way it does', () => {
  it('stores the simplest real spec there is, because few decisions is not a defect', async () => {
    await expect(persist()).resolves.toBeDefined();
    expect(writes()).toHaveLength(1);
  });

  it('actually consults the gate, with the spec and a plan built from it', async () => {
    /*
     * Without this the two cases below would still pass against a gate that was never called, and
     * the suite would be testing the mock. The plan argument is checked too: a gate handed a plan
     * for a different spec would grade the wrong page and always pass.
     */
    await persist();
    expect(rationaleDefects).toHaveBeenCalledTimes(1);
    const [spec, plan] = rationaleDefects.mock.calls[0] as [Loose, { screens: Array<{ screen: string }> }];
    expect((spec.entities as Loose).gap).toBeDefined();
    expect(plan.screens.map((s) => s.screen)).toContain('schedule');
  });

  it('REFUSES a spec it cannot explain, naming the rule and the page', async () => {
    rationaleDefects.mockReturnValueOnce([
      { rule: 'every column on a data page has its treatment justified', scope: 'schedule/table', detail: 'column "office" is drawn and never explained' },
    ]);
    await expect(persist()).rejects.toMatchObject({
      error_class: 'ConnectedDemoRationaleShort',
      problems: [{ path: 'schedule/table/every column on a data page has its treatment justified' }],
    });
  });

  it('refuses BEFORE the write, so a demo somebody already shared keeps working', async () => {
    rationaleDefects.mockReturnValueOnce([{ rule: 'says something', scope: 'demo', detail: 'empty phrase' }]);
    await expect(persist()).rejects.toThrow();
    expect(writes()).toHaveLength(0);
  });

  it('reports the first few shortfalls and counts the rest, rather than only the first', async () => {
    /*
     * A refusal that names one problem makes the fix a guessing game: the caller fixes it, runs
     * again, and meets the next one. Seven shortfalls here against a cut of six, so the message
     * has to both list and count.
     */
    rationaleDefects.mockReturnValueOnce(
      Array.from({ length: 7 }, (_, i) => ({ rule: `rule ${i}`, scope: 'demo', detail: `detail ${i}` })),
    );
    await expect(persist()).rejects.toThrow(/rule 0.*rule 5.*and 1 more/s);
  });
});

/* A module, not a script: without this the top-level `const sequelize` collides with the one in
 * `connectedDemoStore.test.ts` under `tsconfig.test.json`, which compiles every test file into one
 * program. The suite passes either way, which is what makes it worth a line of explanation.
 */
export {};
