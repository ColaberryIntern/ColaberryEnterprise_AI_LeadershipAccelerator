/**
 * THE ADOPT PATH IS THE STALENESS CASE, SO IT GETS THE REAL STORE.
 *
 * `platformDemoAdopt.test.ts` mocks `persistConnectedDemoSpec`, which is right for what it
 * proves: that adopt routes through the one write path. It cannot prove the GUARD fires, because
 * the guard lives inside the function it replaces.
 *
 * That gap matters here more than anywhere. `persistConnectedDemoSpec`'s own comment says an
 * adopted spec "passed the contract AS IT STOOD AT UPLOAD", which may be weeks old; the spec is
 * hand-edited in STORY-900's Step 3 after the deterministic part finishes; and adopt re-publishes
 * whatever is in the artifact store. A claim that has gone stale travels exactly this route.
 *
 * So this file mocks only the artifact store and the database, and runs the real store.
 */
import path from 'path';

const activeArtifact = jest.fn();
jest.mock('../platformBuild/artifactStore', () => ({
  activeArtifact: (...args: unknown[]) => activeArtifact(...args),
  activeArtifactSummary: jest.fn(),
}));

jest.mock('../../../config/database', () => ({ sequelize: { query: jest.fn() } }));

/* eslint-disable @typescript-eslint/no-var-requires */
const { sequelize } = require('../../../config/database') as { sequelize: { query: jest.Mock } };
const { adoptPlatformConnectedDemo } = require('../platformDemoAdopt') as typeof import('../platformDemoAdopt');

const PROJECT = 'c0ffee00-0000-4000-8000-000000000001';

/** A spec the contract accepts, with the claim swapped in or left out. */
const specWith = (claim?: unknown) => ({
  schema_version: 2,
  environment: 'demo',
  app: {
    name: 'Coverage console',
    descriptor: 'Fills open shifts.',
    accent: '#C20E1E',
    persona: { name: 'Dana', role: 'Operator' },
    ...(claim === undefined ? {} : { operating_model: claim }),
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
    hygienist: {
      label: 'Hygienist',
      plural: 'Hygienists',
      fields: [{ key: 'name', label: 'Name', type: 'text' }],
      rows: [{ id: 'h1', name: 'Ana Flores' }],
    },
  },
  screens: { schedule: { type: 'schedule', title: 'Coverage', entity: 'gap' } },
  nav: [{ group: 'Coverage', items: [{ screen: 'schedule', label: 'Coverage', icon: 'calendar' }] }],
  events: [],
});

const GOOD = {
  kind: 'coverage',
  why: 'Shifts sit on a clock and only a person can cover one.',
  evidence: [
    { entity: 'gap', field: 'starts_at' },
    { entity: 'gap', field: 'office' },
    { entity: 'hygienist', field: 'name' },
  ],
};

function arrange(claim?: unknown): void {
  activeArtifact.mockReset();
  activeArtifact.mockResolvedValue({
    files: { 'demo/demo-spec.json': JSON.stringify(specWith(claim)) },
  });
  sequelize.query.mockReset();
  sequelize.query.mockImplementation((sql: string) => (/^\s*SELECT/i.test(sql)
    // The restricted-values read, which also proves the project exists. Nothing restricted.
    ? Promise.resolve([{ id: PROJECT }])
    : Promise.resolve([{ demo_share_token: 'tok', demo_share_enabled: false }])));
}

const writes = () => sequelize.query.mock.calls
  .filter((c: unknown[]) => /^\s*UPDATE/i.test(String(c[0])));

describe('adopting a platform demo pays for its claim like any other write', () => {
  it('adopts a spec whose evidence still resolves', async () => {
    arrange(GOOD);
    await expect(adoptPlatformConnectedDemo(PROJECT)).resolves.toBeDefined();
    expect(writes()).toHaveLength(1);
  });

  it('REFUSES a stored spec whose claim has gone stale', async () => {
    /*
     * The field was renamed after the build. The spec was valid when it was uploaded and is not
     * valid now, which is precisely what "passed the contract as it stood at upload" allows.
     */
    arrange({ ...GOOD, evidence: [{ entity: 'gap', field: 'promised_at' }] });
    await expect(adoptPlatformConnectedDemo(PROJECT)).rejects.toMatchObject({
      error_class: 'ConnectedDemoClaimUnproven',
    });
  });

  it('leaves the published demo alone when it refuses', async () => {
    // A demo already on a public link keeps working; the refusal stops the REPLACEMENT.
    arrange({ ...GOOD, evidence: [{ entity: 'gone', field: 'x' }] });
    await adoptPlatformConnectedDemo(PROJECT).catch(() => undefined);
    expect(writes()).toHaveLength(0);
  });

  it('adopts a stored spec that claims nothing, exactly as before', async () => {
    arrange(undefined);
    await expect(adoptPlatformConnectedDemo(PROJECT)).resolves.toBeDefined();
    expect(writes()).toHaveLength(1);
  });

  it('is the same module the other adopt suite mocks, not a second write path', () => {
    // Cheap, and it is what makes the two suites add up to a property rather than two halves.
    const fs = require('fs') as typeof import('fs');
    const src = fs.readFileSync(path.join(__dirname, '..', 'platformDemoAdopt.ts'), 'utf8');
    expect(src).toContain("from './connectedDemoStore'");
    expect(src).toContain('return persistConnectedDemoSpec(projectId, spec);');
  });
});
