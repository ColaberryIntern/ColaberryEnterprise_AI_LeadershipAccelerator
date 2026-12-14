/**
 * productDemoDelivery: does the brief actually make the deck answer "what are they
 * walking away with", and does it refuse to invent the parts nobody decided?
 *
 * Ali, 2026-12-13: "When you are allowing me to navigate the product, what is the product.
 * They need to invision it. Will it be used on a phone, tablet, QR Code access? Mgmt Access.
 * Who uses what? This is still not clear what we plan on delivering as the solution."
 *
 * The distinction these tests defend: an unanswered question goes ON the page AS a question.
 * The failure mode is not silence, it is a confident answer nobody gave us.
 */
import type { BuildPlan, PlanRequirement } from '../planContract';
import { deliverySection } from '../productDemoDelivery';
import { productDemoPrompt } from '../productDemoStory';

const req = (id: string, cluster: string, statement: string): PlanRequirement =>
  ({ id, cluster, statement, kind: 'FUNC', priority: 'must' } as PlanRequirement);

const plan = (over: Partial<BuildPlan> = {}): BuildPlan => ({
  project_name: 'Maintenance Agreement Automation System',
  descriptor: 'A system to automate maintenance agreement lookup.',
  requirements: [], stories: [], agents: [], releases: [], ...over,
} as unknown as BuildPlan);

const KAHN_UI = req('REQ-014', 'User Interface', "The system must provide a user interface for dispatchers, technicians, office billing coordinators, service managers, ownership, and the customer's facility contact.");
const KAHN_INTAKE = req('REQ-017', 'Call Management', 'The system must automate the intake of calls from a 24/7 emergency line and a Request Service form.');

const text = (p: BuildPlan): string => deliverySection(p).join('\n');

describe('"Who uses what?"', () => {
  it('names the requirement to read, so the deck maps audiences to the screens they open', () => {
    const t = text(plan({ requirements: [KAHN_UI] }));
    expect(t).toContain('REQ-014');
    expect(t).toContain('Who uses what');
    expect(t).toContain('including anyone outside the company');
  });

  it('insists an audience with no workspace is SHOWN, not quietly dropped', () => {
    // Kahn's REQ-014 names six audiences; the plan has six screens but they do not
    // line up one to one. The mismatch is the most useful thing on that screen.
    expect(text(plan({ requirements: [KAHN_UI] }))).toContain('do not quietly drop it');
  });

  it('falls back to inferring roles from workspace names, and says that it inferred them', () => {
    const t = text(plan({ requirements: [] }));
    expect(t).toContain('Nothing in the plan names an audience');
    expect(t).toContain('inferred from the');
  });
});

describe('"Will it be used on a phone, tablet, QR Code access?"', () => {
  it('puts every unanswered dimension on the page AS a question', () => {
    const t = text(plan({ requirements: [KAHN_UI, KAHN_INTAKE] }));
    expect(t).toContain('What do they open it on');
    expect(t).toContain('How does each person get in');
    expect(t).toContain('who or what answers it');
    expect(t).toContain('NOTHING IN THE PLAN ANSWERS THIS');
  });

  it('forbids a picture answering what the words do not', () => {
    // The subtle failure: the brief says "undecided" and the deck draws a phone anyway.
    expect(text(plan())).toContain('a drawing of a phone is a promise of a phone');
  });

  it('stops asking once the plan answers, and asks for the citation instead', () => {
    const decided = plan({
      requirements: [KAHN_UI],
      descriptor: 'Dispatchers use a desktop browser; technicians scan a QR on the work order; a voice agent answers the line.',
    });
    const t = text(decided);
    expect(t).not.toContain('NOTHING IN THE PLAN ANSWERS THIS');
    expect(t).toContain('cite the requirement');
  });
});

describe('"Mgmt Access"', () => {
  it('requires management access as its own row, on every plan', () => {
    for (const p of [plan(), plan({ requirements: [KAHN_UI] })]) {
      expect(text(p)).toContain('Management access is its own row');
    }
  });
});

describe('the section inside the whole brief', () => {
  it('reaches the real prompt, and sits before the screen walker rather than after it', () => {
    const t = productDemoPrompt(plan({ requirements: [KAHN_UI] }));
    expect(t).toContain('### Who opens it, on what, and how they get in');
    expect(t.indexOf('### Who opens it')).toBeLessThan(t.indexOf('### The screens to show'));
    expect(t.indexOf('### What it must open on')).toBeLessThan(t.indexOf('### Who opens it'));
  });

  it('renders on an empty plan rather than throwing', () => {
    expect(() => deliverySection(plan())).not.toThrow();
    expect(deliverySection(plan()).length).toBeGreaterThan(3);
  });
});
