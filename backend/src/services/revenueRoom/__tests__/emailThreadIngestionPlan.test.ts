import {
  buildEmailIngestionPlan,
  EMAIL_INGESTION_ACTOR,
} from '../emailThreadIngestionPlan';
import {
  WORK_PROVIDER,
  type CounterpartyEntry,
  type IngestibleThread,
} from '../emailCounterpartyMap';

/** The planner: what gets linked, what gets counted, and what gets proposed. Pure. */

const thread = (over: Partial<IngestibleThread> = {}): IngestibleThread => ({
  threadKey: 't1',
  subject: 'Re: Partner onboarding',
  participants: ['sarah@anthropic.com', 'ali@colaberry.com'],
  providers: [WORK_PROVIDER],
  messageCount: 3,
  firstReceivedAt: new Date('2026-11-12T10:00:00Z'),
  lastReceivedAt: new Date('2026-11-23T16:30:00Z'),
  ...over,
});

const MAP: CounterpartyEntry[] = [{
  kind: 'sender_domain',
  id: 'anthropic.com',
  label: 'Anthropic',
  initiativeType: 'hypothesis',
  initiativeKey: 'hypothesis_partner_delivered',
  relation: 'corresponded',
  confidence: 0.8,
  evidence: 'measured in production',
  source: 'seed',
}];

describe('the links a plan produces', () => {
  it('builds a spine-shaped link for a declared thread', () => {
    const plan = buildEmailIngestionPlan([thread()], MAP);
    expect(plan.links).toHaveLength(1);
    expect(plan.links[0]).toMatchObject({
      sourceSystem: 'email_thread',
      sourceId: 't1',
      initiativeType: 'hypothesis',
      initiativeKey: 'hypothesis_partner_delivered',
      relation: 'corresponded',
      linkedBy: EMAIL_INGESTION_ACTOR,
      linkMethod: 'automatic',
      confidence: 0.8,
    });
  });

  it('attributes the link to a job string, never to a person', () => {
    // `linked_by` on an automatic link answers "what put this here". A human name there would
    // claim a judgement nobody made about this particular thread.
    expect(EMAIL_INGESTION_ACTOR).toBe('r8-email-thread-ingestion');
    expect(EMAIL_INGESTION_ACTOR).not.toContain('@');
  });

  it('carries a confidence, because the spine requires one for an automatic link', () => {
    const plan = buildEmailIngestionPlan([thread()], MAP);
    expect(typeof plan.links[0].confidence).toBe('number');
    expect(plan.links[0].confidence).toBeGreaterThan(0);
    expect(plan.links[0].confidence).toBeLessThanOrEqual(1);
  });

  it('anchors observed_at to the FIRST message, so a later reply cannot move it', () => {
    // The link is idempotent on (source_system, source_id, initiative_type, initiative_key),
    // so a re-run never rewrites the stored date. Anchoring to the first message means the
    // date on screen is stable and means one thing. Anchoring to the last would make it a fact
    // about when a cron first saw the thread.
    const plan = buildEmailIngestionPlan([thread()], MAP);
    expect(plan.links[0].observedAt).toEqual(new Date('2026-11-12T10:00:00Z'));
  });

  it('never puts message text in the link', () => {
    const plan = buildEmailIngestionPlan([thread()], MAP);
    const link = plan.links[0];
    expect(JSON.stringify(link)).not.toMatch(/body/i);
    // Pinned whole, for the reason recorded in the map's own test: with `toContain` alone, a
    // mutation that appended arbitrary text to `notes` passed every assertion. These two
    // fields are the only ones that reach a screen, so they are asserted exactly.
    expect(link.notes).toBe(
      '3 messages with Anthropic, 2026-11-12 to 2026-11-23. '
      + 'Metadata only: no message text is stored or shown.',
    );
    expect(link.title).toBe('Re: Partner onboarding');
    // And the link carries no field beyond what the spine's own input type allows.
    expect(Object.keys(link).sort()).toEqual([
      'confidence', 'initiativeKey', 'initiativeType', 'linkMethod', 'linkedBy',
      'notes', 'observedAt', 'relation', 'sourceId', 'sourceSystem', 'sourceUrl', 'title',
    ]);
  });
});

describe('the account of what was refused', () => {
  it('reports every skip reason, including the zeros', () => {
    // A missing key reads as "this did not happen"; a zero reads as "this was checked".
    const plan = buildEmailIngestionPlan([thread()], MAP);
    expect(Object.keys(plan.skipped).sort()).toEqual([
      'consumer_mail_domain', 'personal_mailbox', 'sensitive_sender',
      'undeclared_counterparty', 'unusable_row',
    ]);
    expect(Object.values(plan.skipped).every((v) => typeof v === 'number')).toBe(true);
  });

  it('tallies each reason separately', () => {
    const plan = buildEmailIngestionPlan([
      thread(),
      thread({ threadKey: 'p', providers: ['hotmail'] }),
      thread({ threadKey: 's', participants: ['x@e.equifax.com'] }),
      thread({ threadKey: 'u', participants: ['new@vendor.io'] }),
      thread({ threadKey: '  ' }),
    ], MAP);
    expect(plan.skipped.personal_mailbox).toBe(1);
    expect(plan.skipped.sensitive_sender).toBe(1);
    expect(plan.skipped.undeclared_counterparty).toBe(1);
    expect(plan.skipped.unusable_row).toBe(1);
    expect(plan.links).toHaveLength(1);
  });
});

describe('undeclared counterparties are proposed, not guessed', () => {
  it('ranks proposals by how many threads they would bring in', () => {
    const plan = buildEmailIngestionPlan([
      thread({ threadKey: 'a1', participants: ['a@big.io'] }),
      thread({ threadKey: 'a2', participants: ['b@big.io'] }),
      thread({ threadKey: 'a3', participants: ['c@big.io'] }),
      thread({ threadKey: 'b1', participants: ['d@small.io'] }),
    ], MAP);
    expect(plan.undeclared.map((u) => [u.id, u.threadCount])).toEqual([
      ['big.io', 3], ['small.io', 1],
    ]);
  });

  it('carries the latest date, so a dead correspondent is visibly dead', () => {
    const plan = buildEmailIngestionPlan([
      thread({ threadKey: 'x', participants: ['a@old.io'], lastReceivedAt: new Date('2024-01-05T00:00:00Z') }),
      thread({ threadKey: 'y', participants: ['b@old.io'], lastReceivedAt: new Date('2026-11-20T00:00:00Z') }),
    ], MAP);
    expect(plan.undeclared[0]).toMatchObject({ id: 'old.io', threadCount: 2, latest: '2026-11-20' });
  });

  it('never proposes a mailbox or sender that policy refuses', () => {
    // Offering Equifax as something to declare would invite the exact mistake the hard block
    // exists to prevent.
    const plan = buildEmailIngestionPlan([
      thread({ threadKey: 'p', providers: ['hotmail'], participants: ['friend@yahoo.com'] }),
      thread({ threadKey: 's', participants: ['x@e.equifax.com'] }),
    ], MAP);
    expect(plan.undeclared).toEqual([]);
  });

  it('caps the proposal list', () => {
    const many = Array.from({ length: 40 }, (_, i) =>
      thread({ threadKey: `t${i}`, participants: [`a@d${i}.io`] }));
    expect(buildEmailIngestionPlan(many, MAP, 5).undeclared).toHaveLength(5);
  });
});

describe('coverage', () => {
  it('reports a percentage when something was considered', () => {
    const plan = buildEmailIngestionPlan([
      thread(),
      thread({ threadKey: 'u', participants: ['new@vendor.io'] }),
    ], MAP);
    expect(plan.coverage).toEqual({ considered: 2, matched: 1, pct: 50 });
  });

  it('reports null, not 0%, when nothing was considered', () => {
    // "0% of nothing" reads as a failure. The honest statement is that there is no figure yet.
    expect(buildEmailIngestionPlan([], MAP).coverage).toEqual({
      considered: 0, matched: 0, pct: null,
    });
  });
});
