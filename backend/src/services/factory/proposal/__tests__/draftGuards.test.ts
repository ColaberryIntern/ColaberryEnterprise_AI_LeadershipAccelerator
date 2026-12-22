/**
 * draftGuards - the deterministic no-guess rails (Orem run, 2026-12-22): unsupported figures become placeholders,
 * unasked federal identifiers are dropped, case studies are scoped to the bid and kept out of past performance, and a
 * question is raised once.
 */
import {
  guardUnsupportedFigures, stripUnaskedFederalMarkers, isUnaskedFederalAsk, caseStudiesForDoc, filterGapsToRaise,
  answeredBySolicitation, normalizeQuestion, applyDraftGuards, FIGURE_ASK,
} from '../draftGuards';
import type { GroundingCaseStudy } from '../proposalGrounding';

const RFP = 'Provide a proposed project schedule (e.g., 4, 6, or 8 weeks). Notify the City within 24 hours of any breach. Within thirty (30) days of termination.';

describe('guardUnsupportedFigures', () => {
  it('replaces a guessed fee range, staff hours and a committed schedule with placeholders', () => {
    const html = '<p>A fixed-fee assessment of $1,111 to $2,222.</p><p>About 35 hours of City staff time over 6 weeks.</p>';
    const r = guardUnsupportedFigures(html, RFP);
    expect(r.html).not.toMatch(/\$\d/);
    expect(r.html).not.toMatch(/35 hours/);
    expect(r.html).not.toMatch(/6 weeks/);
    expect(r.html).toContain(`[PLACEHOLDER: ${FIGURE_ASK.currency}]`);
    expect(r.html).toContain(`[PLACEHOLDER: ${FIGURE_ASK.hours}]`);
    expect(r.html).toContain(`[PLACEHOLDER: ${FIGURE_ASK.duration}]`);
    expect(r.replaced.map((x) => x.kind).sort()).toEqual(['currency', 'duration', 'hours']);
  });

  it('keeps figures the grounding states (the RFP\'s 24 hours, its 30 days, a case study\'s reported 20%)', () => {
    const html = '<p>We notify the City within 24 hours and return data within 30 days. Costs fell 20%.</p>';
    const r = guardUnsupportedFigures(html, `${RFP}\nCase study - Operational cost reduction: 20% (reported)`);
    expect(r.html).toBe(html);
    expect(r.replaced).toEqual([]);
  });

  it('never edits inside a tag or an existing placeholder', () => {
    const html = '<p data-x="$50">Coverage of $[PLACEHOLDER: the amount of 7 hours]</p>';
    const r = guardUnsupportedFigures(html, '');
    expect(r.html).toBe(html);
  });

  it('with no grounding at all, every figure is unsupported (the safe direction)', () => {
    expect(guardUnsupportedFigures('<p>12%</p>', '').html).toContain(FIGURE_ASK.percent);
  });

  it('is total and idempotent: a guarded draft guarded again is unchanged', () => {
    expect(guardUnsupportedFigures(undefined as unknown as string, RFP).html).toBe('');
    const once = guardUnsupportedFigures('<p>$3,333 and 3 months</p>', RFP).html;
    expect(guardUnsupportedFigures(once, RFP).html).toBe(once);
  });
});

describe('federal identifiers on a bid that never asks for them', () => {
  const marker = (q: string) => `<p>[PLACEHOLDER: ${q}]</p>`;
  it('drops SAM.gov, CAGE and DUNS markers when the solicitation names none of them', () => {
    const html = `<p>Body</p>${marker('What is the firm SAM.gov registration status?')}${marker('What is the firm CAGE code?')}<p>Also [PLACEHOLDER: the DUNS number] here</p>${marker('What is the business license number?')}`;
    const r = stripUnaskedFederalMarkers(html, RFP);
    expect(r.removed).toBe(3);
    expect(r.html).not.toMatch(/SAM\.gov|CAGE|DUNS/);
    expect(r.html).toContain('business license');
  });

  it('keeps them when the solicitation asks for a SAM registration', () => {
    const html = marker('What is the CAGE code?');
    expect(stripUnaskedFederalMarkers(html, 'Offerors must be registered in SAM.gov.').html).toBe(html);
    expect(isUnaskedFederalAsk('What is the CAGE code?', 'Offerors must be registered in SAM.gov.')).toBe(false);
  });

  it('does not mistake a person named Sam for the registration', () => {
    expect(isUnaskedFederalAsk("What is Sam's role on the team?", RFP)).toBe(false);
  });
});

describe('caseStudiesForDoc', () => {
  const cs: GroundingCaseStudy[] = [
    { title: 'Predictive Maintenance for Power Line Devices', industry: 'Utilities' },
    { title: 'Custom software development for a permits office', capability: 'Application modernization' },
    { title: 'Online Learning Management System', industry: 'Education' },
  ];
  it('passes only the case studies about the bid\'s own kind of work', () => {
    expect(caseStudiesForDoc('technical', cs, 'software').map((c) => c.title)).toEqual(['Custom software development for a permits office']);
  });
  it('never passes a case study to past performance, where it would be read as a reference', () => {
    expect(caseStudiesForDoc('past_performance', cs, 'software')).toEqual([]);
  });
  it('passes none when the bid subject is unknown, rather than all', () => {
    expect(caseStudiesForDoc('technical', cs, 'general')).toEqual([]);
    expect(caseStudiesForDoc('technical', undefined as unknown as GroundingCaseStudy[], 'software')).toEqual([]);
  });
});

describe('filterGapsToRaise', () => {
  const facts = ['Submission instruction: emailed directly to Trevor Bell at buyer@city.example', 'Proposal submission due date: 2027-01-07'];
  const ctx = { existingOpen: ['What is the firm CAGE code?'], solicitationText: RFP, solicitationFacts: facts };
  it('drops rewordings of an open question, batch repeats, RFP-answered asks and unasked federal IDs', () => {
    const gaps = [
      { question: "What is the firm's CAGE code?" },
      { question: 'What is the business license number?' },
      { question: 'What is the Business License number' },
      { question: 'What is the submission due date for the proposal?' },
      { question: 'What is the email address to which submissions should be sent?' },
      { question: 'What is the DUNS number?' },
      { question: 'Who will lead the assessment?' },
    ];
    expect(filterGapsToRaise(gaps, ctx).map((g) => g.question)).toEqual(['What is the business license number?', 'Who will lead the assessment?']);
  });
  it('keeps the due-date ask when the RFP states no date', () => {
    expect(answeredBySolicitation('What is the due date?', ['Responses go to the clerk.'])).toBe(false);
  });
  it('is idempotent: re-raising what was just raised raises nothing', () => {
    const first = filterGapsToRaise([{ question: 'Who will lead the assessment?' }], { ...ctx, existingOpen: [] });
    expect(filterGapsToRaise(first, { ...ctx, existingOpen: first.map((g) => g.question) })).toEqual([]);
  });
  it('is total on empty and malformed input', () => {
    expect(filterGapsToRaise([], ctx)).toEqual([]);
    expect(filterGapsToRaise([{ question: '' }], ctx)).toEqual([]);
    expect(normalizeQuestion(undefined as unknown as string)).toBe('');
  });
});

describe('applyDraftGuards', () => {
  it('reports kinds, never the figures themselves (a guessed figure may be a fee)', () => {
    const r = applyDraftGuards('<p>$4,444</p><p>[PLACEHOLDER: the CAGE code]</p>', { groundingText: RFP, solicitationText: RFP });
    expect(r.federalMarkersRemoved).toBe(1);
    expect(r.figureKindsReplaced).toEqual(['currency']);
    expect(JSON.stringify(r.figureKindsReplaced)).not.toContain('4,444');
  });
});
