/**
 * GV3.5 integration (CC-20261205-sch1): GV3.3's result_recorded event (lost / pass close the gov ticket with the reason and
 * the final Brief) and the default Brief renderer (govBriefPdf) the runner uses when an event carries no PDF.
 */
import { govEventSchema, planGovEvent } from '../govBasecamp';
import { resultSummaryHtml } from '../govResultSummaryPdf';
import { BriefUnavailable, deciderIdentity, renderGovContractBriefPdf, type GovBriefPdfDeps } from '../govBriefPdf';

const P = '11111111-2222-4333-8444-555555555555';
const AT = '2026-12-08T21:30:00.000Z';

describe('result_recorded', () => {
  it('plans ONE comment with the reason and the final Brief, then closes the ticket', () => {
    const ev = govEventSchema.parse({ type: 'result_recorded', projectId: P, contractTitle: 'County <IT>', result: 'lost', reason: 'Awarded to the incumbent', at: AT });
    const plans = planGovEvent(ev);
    expect(plans).toHaveLength(1);
    const c = plans[0];
    if (c.kind !== 'comment') throw new Error('expected a comment');
    expect(c.closeTicketAfter).toBe(true);
    expect(c.key).toBe('result:lost');
    // Two distinct PDFs (the house gate's rule 1): the final Brief and the result summary built from the event.
    expect(c.attachments).toEqual([
      { name: 'County-IT-final-brief.pdf', source: { kind: 'render', projectId: P, phase: 'final' } },
      { name: 'County-IT-result-summary.pdf', source: { kind: 'result_summary', projectId: P, contractTitle: 'County <IT>', result: 'lost',
        reason: 'Awarded to the incumbent', at: AT } },
    ]);
    const html = c.render(['sg1']);
    expect(html).toContain('Takeaway: "County &lt;IT&gt;" was not awarded to us');
    expect(html).toContain('Reason: Awarded to the incumbent');
    expect(html).toContain('sgid="sg1"');
    expect(html).toContain(`gov-evt:${P}:result:lost`);
  });
  it('pass words it as passed on; a given final Brief is used instead of rendering', () => {
    const ev = govEventSchema.parse({ type: 'result_recorded', projectId: P, contractTitle: 'X', result: 'pass', reason: 'No award', at: AT, finalBrief: { path: '/tmp/b.pdf' } });
    const c = planGovEvent(ev)[0];
    if (c.kind !== 'comment') throw new Error('expected a comment');
    expect(c.attachments[0].source).toEqual({ kind: 'given', pdf: { path: '/tmp/b.pdf' } });
    expect(c.render([])).toContain('was passed on');
  });
  it('rejects won, an empty reason and an oversized reason', () => {
    const base = { type: 'result_recorded', projectId: P, contractTitle: 'X', at: AT };
    expect(govEventSchema.safeParse({ ...base, result: 'won', reason: 'r' }).success).toBe(false);
    expect(govEventSchema.safeParse({ ...base, result: 'lost', reason: '  ' }).success).toBe(false);
    expect(govEventSchema.safeParse({ ...base, result: 'lost', reason: 'x'.repeat(601) }).success).toBe(false);
  });
});

describe('govBriefPdf', () => {
  const model = { kind: 'contract' } as never;
  const deps = (status: 'ok' | 'not_found'): GovBriefPdfDeps & { seen: unknown[] } => {
    const seen: unknown[] = [];
    return { seen,
      load: async (who, id) => { seen.push([who.email, who.govProjects, id]); return status === 'ok' ? { status: 'ok', model } : { status: 'not_found' }; },
      html: () => '<html>brief</html>',
      pdf: async (h) => Buffer.from(`%PDF ${h}`) };
  };
  it('builds the contract Brief as the first gov decider, scoped to that contract, and prints it', async () => {
    const d = deps('ok');
    const pdf = await renderGovContractBriefPdf({ projectId: P }, d);
    expect(pdf.toString()).toBe('%PDF <html>brief</html>');
    expect(d.seen).toEqual([['ali@colaberry.com', [P], P]]);
  });
  it('a contract that is not on file throws BriefUnavailable (the runner leaves the event retryable)', async () => {
    await expect(renderGovContractBriefPdf({ projectId: P }, deps('not_found'))).rejects.toBeInstanceOf(BriefUnavailable);
  });
  it('the decider follows GOV_DECIDERS', () => {
    expect(deciderIdentity(P, ' Boss@x.com , ali@colaberry.com').email).toBe('boss@x.com');
    expect(deciderIdentity(P, '').email).toBe('ali@colaberry.com');
  });
});

describe('govResultSummaryPdf', () => {
  it('takeaway first, the result, the reason and the Central time, all escaped', () => {
    const html = resultSummaryHtml({ projectId: P, contractTitle: 'County <IT>', result: 'lost', reason: 'Price & incumbent', at: AT });
    expect(html.indexOf('<h1>')).toBeLessThan(html.indexOf('<table>'));
    expect(html).toContain('<h1>&quot;County &lt;IT&gt;&quot; was not awarded to us.</h1>');
    expect(html).toContain('Price &amp; incumbent');
    expect(html).toContain('Dec 8, 2026, 3:30 PM CT');
    expect(resultSummaryHtml({ projectId: P, contractTitle: 'X', result: 'pass', reason: 'r', at: AT })).toContain('We passed on &quot;X&quot;.');
  });
});
