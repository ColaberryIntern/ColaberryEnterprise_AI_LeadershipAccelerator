/**
 * 2026-12-28: a buyer was refused four times for a process description over 5,000 characters and the
 * page only said "That did not send". These pin the three fixes: the form checks the length itself,
 * a server refusal names the field, and the process box shows a live count.
 */
import fs from 'fs';
import path from 'path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { DemoPilotV2 } from '../DemoPilotV2';
import { EMPTY, FIELD_LIMITS, PilotForm, validate } from '../demoPilotModel';
import { submitProblem } from '../demoPilotSubmitError';

const filled: PilotForm = {
  ...EMPTY,
  fullName: 'Dana',
  email: 'dana@acme.test',
  phone: '214 555 0100',
  company: 'Acme',
  process: 'Re-keying orders',
  consentContact: true,
  service: 'build',
};

describe('the form checks lengths before sending', () => {
  it('refuses a process over 5,000 characters and says how long it is', () => {
    const e = validate({ ...filled, process: 'x'.repeat(5001) });
    expect(e.process).toMatch(/under 5,000 characters/);
    expect(e.process).toMatch(/5,001 now/);
  });

  it('accepts exactly 5,000, and counts the trimmed text like the server does', () => {
    expect(validate({ ...filled, process: 'x'.repeat(5000) })).toEqual({});
    expect(validate({ ...filled, process: `  ${'x'.repeat(5000)}  ` })).toEqual({});
  });

  it('checks the two 500-character answers too', () => {
    const e = validate({ ...filled, requiredReturn: 'r'.repeat(501), otherDeciders: 'o'.repeat(501) });
    expect(Object.keys(e).sort()).toEqual(['otherDeciders', 'requiredReturn']);
  });

  it('keeps its limits equal to the server schema, so neither side drifts', () => {
    const src = fs.readFileSync(
      path.resolve(__dirname, '../../../../../backend/src/services/enterpriseIntake/enterpriseIntakeService.ts'),
      'utf8',
    );
    for (const [field, limit] of Object.entries(FIELD_LIMITS)) {
      const m = src.match(new RegExp(`\\n\\s*${field}: (?:text\\((\\d+)\\)|z\\.string\\(\\)[^\\n]*?\\.max\\((\\d+)\\))`));
      expect([field, m ? Number(m[1] ?? m[2]) : null]).toEqual([field, limit]);
    }
  });
});

describe('a refused send says why', () => {
  const refused = (details: unknown, status = 400) => ({ response: { status, data: { error: 'Validation failed', details } } });

  it('names the field and puts the reason under it (the exact reply William got)', () => {
    const p = submitProblem(
      refused([{ field: 'process', message: 'Too big: expected string to have <=5000 characters' }]),
      { process: 6200 },
    );
    expect(p.message).toContain('The process you would start with');
    expect(p.fields.process).toMatch(/under 5,000 characters \(it is 6,200 now\)/);
  });

  it('still explains a too-long refusal when the length is not known', () => {
    const p = submitProblem(refused([{ field: 'requiredReturn', message: 'Too big: expected string to have <=500 characters' }]));
    expect(p.fields.requiredReturn).toMatch(/under 500 characters/);
  });

  it('passes on any other field message', () => {
    const p = submitProblem(refused([{ field: 'email', message: 'Invalid email address' }]));
    expect(p.fields.email).toContain('Invalid email address');
  });

  it('says to wait on a rate limit, and that nothing typed is lost', () => {
    expect(submitProblem({ response: { status: 429 } }).message).toMatch(/wait a minute.*nothing you typed is lost/);
  });

  it('falls back to the email route for a server error, a network error, or an unknown field', () => {
    for (const err of [{ response: { status: 500 } }, new Error('Network Error'), null, refused([{ field: 'pageUrl', message: 'x' }])]) {
      const p = submitProblem(err);
      expect(p.message).toContain('info@colaberry.com');
      expect(p.fields).toEqual({});
    }
  });
});

describe('the process box shows a live count', () => {
  it('renders the count, tied to the box for screen readers', () => {
    const h = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/demo-pilot']}>
        <DemoPilotV2 />
      </MemoryRouter>,
    );
    expect(h).toContain('0 / 5,000 characters');
    expect(h).toMatch(/id="dp-process"[^>]*aria-describedby="dp-process-count"/);
  });
});
