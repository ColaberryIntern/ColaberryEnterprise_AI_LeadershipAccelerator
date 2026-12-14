/**
 * planAudiences: who opens it, on what, how they get in - and what nobody decided.
 *
 * Ali, 2026-12-13, reading Kahn Mechanical's product demo: "I still don't know if this is an
 * app, a Voice Agent system - what are they walking away with? ... Will it be used on a phone,
 * tablet, QR Code access? Mgmt Access. Who uses what?"
 *
 * The cases below are Kahn's real requirements, verbatim, because the defect was found there.
 */
import type { BuildPlan, PlanRequirement } from '../planContract';
import {
  DIMENSION_QUESTION, audienceRequirements, idsOf, intakeRequirements,
  statesDimension, unansweredDimensions,
} from '../planAudiences';

const req = (id: string, cluster: string, statement: string): PlanRequirement =>
  ({ id, cluster, statement, kind: 'FUNC', priority: 'must' } as PlanRequirement);

/** Kahn Mechanical Contractors, plan v1, the requirements that matter here. */
const KAHN: PlanRequirement[] = [
  req('REQ-001', 'Automation', 'The system must automate the lookup of maintenance agreements.'),
  req('REQ-010', 'Tracking', 'The system must handle after-hours emergency calls as counting against the response window.'),
  req('REQ-013', 'Tracking', 'The system must allow dispatchers to manually track calls when necessary.'),
  req('REQ-014', 'User Interface', "The system must provide a user interface for dispatchers, technicians, office billing coordinators, service managers, ownership, and the customer's facility contact."),
  req('REQ-017', 'Call Management', 'The system must automate the intake of calls from a 24/7 emergency line and a Request Service form.'),
  req('REQ-018', 'Call Management', 'The system must ensure every call has a recorded start and arrival time within the first 90 days.'),
];

const plan = (over: Partial<BuildPlan> = {}): BuildPlan => ({
  project_name: 'Maintenance Agreement Automation System',
  descriptor: 'A system to automate maintenance agreement lookup.',
  requirements: [], stories: [], agents: [], releases: [], ...over,
} as unknown as BuildPlan);

describe('"Who uses what?"', () => {
  it("finds the requirement that names the audiences, including the one outside the company", () => {
    const found = audienceRequirements(plan({ requirements: KAHN }));
    expect(idsOf(found)).toContain('REQ-014');
  });

  it('does NOT try to parse the audience names out of English', () => {
    // The module returns requirements, not a parsed list. Parsing prose is how a
    // deterministic module acquires silent wrong answers; the runner reads them instead.
    const found = audienceRequirements(plan({ requirements: KAHN }));
    expect(found[0]).toHaveProperty('statement');
    expect(found.every((r) => typeof r.statement === 'string')).toBe(true);
  });

  /*
   * A MUTATION CAUGHT THIS GAP. Disabling the cluster branch entirely left every test
   * above still green, because Kahn's REQ-014 says "user interface" in its STATEMENT too,
   * so the keyword fallback covered for it. Two paths, one of them unproven: these two
   * cases exercise each alone, so neither can rot behind the other.
   */
  it('finds it by CLUSTER even when the statement uses none of the keywords', () => {
    const byCluster = req('REQ-900', 'User Interface', 'Everyone who touches a job can see where it stands.');
    expect(idsOf(audienceRequirements(plan({ requirements: [byCluster] })))).toEqual(['REQ-900']);
  });

  it('finds it by STATEMENT even when the cluster says nothing about people', () => {
    const byKeyword = req('REQ-901', 'Invoicing', 'The system must provide an interface for billing staff.');
    expect(idsOf(audienceRequirements(plan({ requirements: [byKeyword] })))).toEqual(['REQ-901']);
  });

  it('says nothing rather than something when no requirement names an audience', () => {
    expect(audienceRequirements(plan({ requirements: [KAHN[0]] }))).toEqual([]);
  });

  it('is safe on a plan with no requirements at all', () => {
    expect(audienceRequirements(plan())).toEqual([]);
    expect(intakeRequirements(plan())).toEqual([]);
  });
});

describe('"How work arrives"', () => {
  it('finds both intake requirements, so two channels cannot be drawn as one', () => {
    const ids = idsOf(intakeRequirements(plan({ requirements: KAHN })));
    expect(ids).toContain('REQ-017');
    expect(ids).toContain('REQ-018');
  });
});

describe('"Will it be used on a phone, tablet, QR Code access?"', () => {
  it("reports all three unanswered on Kahn's real plan, because all three are", () => {
    expect(unansweredDimensions(plan({ requirements: KAHN }))).toEqual(['device', 'access', 'answering']);
  });

  it('does NOT read "voice" out of the word "invoice"', () => {
    // The first scan of this plan reported voice 70. Every one was inside "invoice",
    // and it nearly produced a deck claiming a voice component that does not exist.
    const invoices = plan({
      requirements: [req('REQ-003', 'Invoicing', 'The system must generate draft invoices and reissue an invoice when a discount was missed.')],
    });
    expect(statesDimension(invoices, 'answering')).toBe(false);
  });

  it('does NOT read "app" out of "approval", nor "qr" out of a longer word', () => {
    const approvals = plan({
      requirements: [req('REQ-004', 'Invoicing', 'The system must maintain an approval process before an invoice is approved.')],
    });
    expect(statesDimension(approvals, 'device')).toBe(false);
    expect(statesDimension(approvals, 'access')).toBe(false);
  });

  it('DOES see a device when one is genuinely named, in any of the places a plan carries prose', () => {
    expect(statesDimension(plan({
      requirements: [req('R', 'UI', 'Technicians update the job from a tablet on site.')],
    }), 'device')).toBe(true);

    expect(statesDimension(plan({
      stories: [{ id: 'S1', title: 'Phone view for the crew', workspace: { kind: 'workspace', ref: 'Crew' } }],
    } as unknown as Partial<BuildPlan>), 'device')).toBe(true);

    expect(statesDimension(plan({ descriptor: 'A mobile first dispatch tool.' }), 'device')).toBe(true);
  });

  it('DOES see an access method, QR included, and who answers a call', () => {
    expect(statesDimension(plan({ descriptor: 'Crews scan a QR on the work order.' }), 'access')).toBe(true);
    expect(statesDimension(plan({ descriptor: 'Each manager gets a login.' }), 'access')).toBe(true);
    expect(statesDimension(plan({ descriptor: 'A voice agent answers the line.' }), 'answering')).toBe(true);
  });

  it('drops a dimension from the unanswered list as soon as the plan speaks to it', () => {
    const withDevice = plan({ requirements: KAHN, descriptor: 'Used on a tablet in the van.' });
    expect(unansweredDimensions(withDevice)).toEqual(['access', 'answering']);
  });

  it('gives every dimension a question written for a client, not for us', () => {
    for (const d of ['device', 'access', 'answering'] as const) {
      const q = DIMENSION_QUESTION[d];
      expect(q.endsWith('?')).toBe(true);
      expect(q).not.toMatch(/form_factor|workspace\.kind|plan\./);
    }
  });

  it('an empty plan leaves every dimension unanswered rather than claiming any', () => {
    expect(unansweredDimensions(plan())).toEqual(['device', 'access', 'answering']);
  });
});
