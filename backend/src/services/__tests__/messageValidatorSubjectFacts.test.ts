import fs from 'fs';
import path from 'path';
import { validateSubjectLine, validateGeneratedMessage } from '../messageValidatorService';
import type { CompositeContext } from '../contextGraphService';

/**
 * THE SUBJECT LINE IS HALF THE MESSAGE, AND UNTIL 2026-12-05 NOTHING READ IT.
 *
 * `messageValidatorExplorerFacts.test.ts` proves the guard is wired into the BODY. This file
 * proves it is wired into the SUBJECT, and it exists because that half was missed.
 *
 * ## THE CASES BELOW ARE NOT INVENTED
 *
 * Every string under "refuses" is a verbatim subject line that was sitting in
 * `maya_outbound_approvals` with status `pending_approval` on 2026-12-05, composed by
 * `explorer_growth` AFTER the body guard shipped. 74 messages, 19 distinct wordings, the most
 * common one 34 times over. Each one tells a real person where they are in a curriculum that
 * resolved no position for them.
 *
 * Writing them from memory would have produced the shapes a guard author expects. These are the
 * shapes the generator actually produces, which is a different set: note "Your next lesson is
 * MCP server" has no article, and "Your next lesson is AI Preview" names a product rather than
 * a lesson. A regex tuned to tidy English would miss both.
 *
 * ## THE ALLOW CASES ARE THE POINT OF THE RULE
 *
 * The line is drawn at THE PERSON, not the topic. A subject may name any part of the programme;
 * it may not tell this reader where they stand in it. If the allow cases ever start failing, the
 * guard has become a topic ban, and a topic ban would refuse true copy.
 */

function ctx(over: Partial<CompositeContext> = {}): CompositeContext {
  return {
    lead: {
      name: 'Dara Okonkwo', firstName: 'Dara', email: 'dara@example.com', company: 'Acme',
      title: 'Analyst', industry: 'Retail', phone: '', temperature: 'warm',
      pipelineStage: 'nurture', score: 10, notes: '',
    },
    campaign: {
      name: 'Explorer Activation', type: 'warm_nurture', senderName: 'Ali Muwwakkil',
      senderRelationship: 'founder', step: 0, totalSteps: 3, stepGoal: 'reactivate',
    },
    // emailsSent above 1 so the first-contact rule never fires: these tests are about the fact
    // guard, and a false-familiarity rewrite would change `cleaned` underneath the assertion.
    engagement: { bookingAttempts: 0, emailsSent: 4, repliesReceived: 1 } as any,
    previousMessages: [],
    ...over,
  } as CompositeContext;
}

const explorerCtx = () => ctx({ explorer: { dates: [], prices: [], seats: [], progress: [] } });

/**
 * The guard's own issues, told apart from the validator's other subject rules.
 *
 * TWO markers, not one. `explorerFactIssues` gives a progress claim its own sentence with no
 * plan reference, deliberately: a reviewer who reads "§11.4 - it must come from a resolved
 * fact" goes looking for a missing date in the context, when for a progress claim there is no
 * fact to source and the sentence has to go. Matching only on "§11.4" would therefore have
 * counted zero progress issues and made every assertion below vacuous.
 */
const factIssues = (r: { issues: string[] }) =>
  r.issues.filter((i) => i.includes('§11.4') || i.includes('where they are in the curriculum'));

/** Verbatim from production, 2026-12-05. The number is how many people would have received it. */
const REAL_REFUSALS: ReadonlyArray<[string, number]> = [
  ['Your next lesson is MCP server', 34],
  ['Your next lesson is building an MCP server', 9],
  ['Your next lesson is AI Preview', 7],
  ['Your next lesson is the MCP server', 5],
  ['Your next lesson is MCP server building', 2],
  ['Your next lesson is MCP server basics', 2],
  ['Your next step is building an MCP server', 2],
  ['Your next step is the MCP server', 2],
  ['Your next step is MCP server building', 1],
  ['Your next step is MCP server', 1],
  ['Your next lesson is AI systems architecture', 1],
  ['Your next lesson is the AI Preview', 1],
  ['Your next lesson is understanding software development', 1],
  ['Your next lesson is the AI preview', 1],
  ['Your next lesson is Understanding Modern Software Development', 1],
  ['Your next lesson is on MCP servers', 1],
  ['Your next step is the MCP server lesson', 1],
  ['Your next lesson is Understanding Software Development', 1],
  ['Your next lesson is the campus tour', 1],
];

describe('the subject line is screened for progress claims', () => {
  it.each(REAL_REFUSALS)('refuses %p (queued for %i real people on 2026-12-05)', (subject) => {
    const r = validateSubjectLine(subject, explorerCtx());
    expect(factIssues(r).length).toBeGreaterThan(0);
    expect(r.issues.join(' ')).toContain('curriculum');
  });

  it('refuses all 19 production wordings, so none is passing by accident', () => {
    const refused = REAL_REFUSALS.filter(([s]) => factIssues(validateSubjectLine(s, explorerCtx())).length > 0);
    expect(refused).toHaveLength(REAL_REFUSALS.length);
  });

  it('accounts for all 74 queued messages', () => {
    expect(REAL_REFUSALS.reduce((n, [, count]) => n + count, 0)).toBe(74);
  });
});

describe('a subject may name the programme, just not the reader\u2019s place in it', () => {
  const ALLOWED = [
    'The programme covers building an MCP server',
    'What is an MCP server, and why build one',
    'Inside the AI Preview',
    'Building an MCP server: a walkthrough',
    'Understanding modern software development',
    'Come take the campus tour',
    'A question about your goals',
  ];

  it.each(ALLOWED)('allows %p', (subject) => {
    expect(factIssues(validateSubjectLine(subject, explorerCtx()))).toHaveLength(0);
  });
});

describe('nothing outside Explorer changes', () => {
  it('leaves a non-Explorer subject alone even when it makes the same claim', () => {
    // The identical string, with no `explorer` on the context. Every other campaign in the
    // system calls this function, so a guard that fired here would be a live outbound change.
    const r = validateSubjectLine('Your next lesson is MCP server', ctx());
    expect(factIssues(r)).toHaveLength(0);
  });

  it('does not throw on a partial context', () => {
    // messageValidatorPartialContext.test.ts relies on this. Repeated here because the new
    // optional chain is the thing that keeps it true.
    expect(() => validateSubjectLine('Today at 2:30', {} as unknown as CompositeContext)).not.toThrow();
  });
});

describe('the subject and the body are screened by the same rule', () => {
  it('refuses in the subject what it refuses in the body', () => {
    const claim = 'Your next lesson is building an MCP server';
    const subject = validateSubjectLine(claim, explorerCtx());
    const body = validateGeneratedMessage(claim, explorerCtx(), 'email');
    expect(factIssues(subject).length).toBeGreaterThan(0);
    expect(factIssues(body).length).toBeGreaterThan(0);
  });

  it('allows in the subject what it allows in the body', () => {
    const fine = 'The programme covers building an MCP server';
    expect(factIssues(validateSubjectLine(fine, explorerCtx()))).toHaveLength(0);
    expect(factIssues(validateGeneratedMessage(fine, explorerCtx(), 'email'))).toHaveLength(0);
  });
});

describe('the wiring itself, read from source', () => {
  const SOURCE = fs.readFileSync(path.join(__dirname, '..', 'messageValidatorService.ts'), 'utf8');

  it('calls the guard from validateSubjectLine, not only from the body check', () => {
    // Two call sites, one per half of the message. A single call site means the subject lost
    // its screen again, which is precisely the regression this file exists to catch.
    expect(SOURCE.split('explorerFactIssues(cleaned, context.explorer)').length - 1).toBe(2);
  });

  it('does not auto-fix the subject on a fact issue', () => {
    // A rewrite would leave a subject that no longer matches its body, and there is no correct
    // rewrite of a claim about a position nothing resolved. The refusal has to stand.
    const r = validateSubjectLine('Your next lesson is MCP server', explorerCtx());
    expect(r.subject).toBe('Your next lesson is MCP server');
    expect(r.autoFixed).toHaveLength(0);
  });
});
