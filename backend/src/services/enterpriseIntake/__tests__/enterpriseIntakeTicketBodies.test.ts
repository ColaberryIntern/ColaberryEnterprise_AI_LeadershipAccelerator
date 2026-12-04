/**
 * BT1.3 (Ali, 2026-12-04): "These tickets don't have any details. They should be detailed so the AI connecting to it
 * can understand everything that's going on."
 */
jest.mock('../../../config/env', () => ({ env: { frontendUrl: 'https://enterprise.colaberry.ai/' } }));

import { missingSections, renderTicketBody } from '../../ops/basecampTickets';
import { CHECKLIST } from '../enterpriseIntakeChecklist';
import { checklistBody, clean, nextTodoBody } from '../enterpriseIntakeTicketBodies';
import { stripSignedLinks } from '../enterpriseIntakeText';

const intake = { id: 'i-1', company: 'Middlesex Glass', full_name: 'Dana Reyes', email: 'dana@mx.test', lead_id: 7 };

describe('checklist bodies', () => {
  it.each(CHECKLIST.map((s) => [s.key, s] as const))('%s carries every required section and the client links', (_k, step) => {
    const b = checklistBody(intake, step);
    expect(missingSections(b)).toEqual([]);
    const h = renderTicketBody(b);
    expect(h).toContain('https://enterprise.colaberry.ai/admin/enterprise-clients/i-1');
    expect(h).toContain('https://enterprise.colaberry.ai/admin/leads/7');
    expect(h).toContain('two PDFs');
    expect(h).toContain(step.who === 'AI' ? 'closes this itself' : 'admin action');
    if (step.who !== 'AI') expect(h).toContain(`node dist/scripts/closeIntakeTodo.js --step i-1:${step.key}`);
    expect(h).not.toContain('closeout.js');
  });

  it('untrusted text can never plant a link; the service\'s own links keep their labels', () => {
    const evil = { ...intake, company: 'Acme](https://evil.test/login) [x', full_name: '[click](https://evil.test/a)' };
    const h = renderTicketBody(checklistBody(evil, CHECKLIST[0]));
    expect(h).not.toContain('href="https://evil.test');
    expect(h).toContain('<a href="https://enterprise.colaberry.ai/admin/enterprise-clients/i-1">Enterprise client page for Acme)(https://evil.test/login) (x</a>');
    const n = renderTicketBody(nextTodoBody(evil, { kind: 'email', at: new Date(), who: 'from [x](https://evil.test/b)', subject: '[y](https://evil.test/c)' }, { summary: 'See [here](https://evil.test/d)', next_step: '[do](https://evil.test/e)' }));
    expect(n).not.toContain('href="https://evil.test');
    expect(n).toContain('href="https://enterprise.colaberry.ai/admin/enterprise-clients/i-1"');
  });

  it('an intake with no lead still gets a complete body, without a lead link', () => {
    const b = checklistBody({ ...intake, lead_id: null }, CHECKLIST[0]);
    expect(missingSections(b)).toEqual([]);
    expect(renderTicketBody(b)).not.toContain('/admin/leads/');
  });

  it('an unknown step is a programming error, not a blank ticket', () => {
    expect(() => checklistBody(intake, { key: 'nope', title: 'x', who: 'AI', days: 0 })).toThrow('nope');
  });
});

describe('"Next:" bodies', () => {
  const touch = { kind: 'email' as const, at: new Date('2026-12-04T16:30:00Z'), who: 'from dana@mx.test', subject: 'Re: pilot' };

  it('say where the step came from (in Central time), what it said and what done looks like', () => {
    const b = nextTodoBody(intake, touch, { summary: 'Dana asked for the case study.', next_step: 'Send the case study' });
    expect(missingSections(b)).toEqual([]);
    const h = renderTicketBody(b);
    expect(h).toContain('Dec 4, 2026, 10:30 AM CT');
    expect(h).toContain('subject &quot;Re: pilot&quot;');
    expect(h).toContain('Dana asked for the case study.');
    expect(h).toContain('The step is done: Send the case study');
  });

  it('never carries a signed link or a whole email, and folds hostile text', () => {
    const long = 'x'.repeat(5000);
    const b = nextTodoBody(intake, { ...touch, subject: '<script>alert(1)</script>' }, {
      summary: `See https://enterprise.colaberry.ai/portal/view-as#t=SECRET.TOKEN and https://x.test/a?token=abc ${long}`,
      next_step: 'Reply',
    });
    const h = renderTicketBody(b);
    expect(h).not.toContain('SECRET.TOKEN');
    expect(h).not.toContain('token=abc');
    expect(h).not.toContain('<script>');
    expect(h.length).toBeLessThan(4000);
  });

  it('a call with no subject still reads as a source', () => {
    const h = renderTicketBody(nextTodoBody(intake, { kind: 'call', at: touch.at, who: 'with the client', subject: '' }, { summary: 'Call.', next_step: 'Book' }));
    expect(h).toContain('Source: Call with the client');
  });
});

describe('text guards', () => {
  it('strips signed links in every form, including the read-only View as link', () => {
    expect(stripSignedLinks('a https://e.test/portal/view-as#t=abc&next=%2F b')).toBe('a [link removed] b');
    expect(stripSignedLinks('https://e.test/x?sig=1')).toBe('[link removed]');
    expect(stripSignedLinks('https://e.test/plain/page')).toBe('https://e.test/plain/page');
  });

  it('clean caps and folds', () => {
    expect(clean('José — “AI”')).toBe('Jose - "AI"');
    expect(clean('y'.repeat(700))).toHaveLength(600);
  });
});
