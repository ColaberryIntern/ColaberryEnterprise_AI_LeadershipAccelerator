/**
 * AF12.24 — the confirm control, rendered.
 *
 * ## What is mocked, and why it is only the axios instance
 *
 * Only `utils/api` is replaced. `capabilityConfirmationApi` runs for real, so these tests cover
 * the two pieces of behaviour that live in it and would otherwise be untested: the 404-to-null
 * translation, and the pruning of empty evidence fields. Mocking the service module instead would
 * have asserted that the component calls a function, which is not the thing that can go wrong.
 *
 * ## The four that matter
 *
 * A failed read must not render as "not confirmed" — the whole point of the panel is to say
 * whether a governance step happened, and an outage shown as an absence invites somebody to
 * confirm a capability twice. A 409 must show EVERY reason, because the contract returns the
 * whole list so a body can be fixed in one round trip. The POST body must carry no identity, which
 * is what `.strict()` exists to enforce server-side. And an empty field must be absent rather than
 * empty, so `evidence_incomplete` can name it.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import CapabilityConfirmPanel from '../CapabilityConfirmPanel';

jest.mock('../../../../utils/api', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn() },
}));
// eslint-disable-next-line import/first
import api from '../../../../utils/api';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const get = api.get as unknown as jest.Mock;
const post = api.post as unknown as jest.Mock;

const CAP = 'product_experience.CAP.design_token_drift_audit';
const PATH = '/api/admin/agent-domain-capability-confirmations';

const ROW = {
  capability_id: CAP,
  confirmed_by_identity: 'ali@colaberry.com',
  evidence: {
    kind: 'manual_test',
    source: 'https://example.invalid/run/1',
    observed_at: '2026-11-28',
    evaluated_by: 'ali@colaberry.com',
    summary: 'Ran the resolver against the painted cascade.',
  },
};

/** An axios-shaped rejection, which is what `fetchConfirmation` and `errorMessage` read. */
function httpError(status: number, data?: unknown) {
  return { response: { status, data } };
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  get.mockReset();
  post.mockReset();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => { root.unmount(); });
  container.remove();
});

async function draw(el: React.ReactElement): Promise<void> {
  await act(async () => { root.render(el); });
}

function at(testid: string): HTMLElement | null {
  return container.querySelector(`[data-testid="${testid}"]`);
}

/** React controlled inputs ignore a plain `.value =`, so go through the native setter. */
function type(id: string, value: string): void {
  const el = container.querySelector(`#${id}`) as HTMLInputElement | HTMLTextAreaElement;
  const proto = el.tagName === 'TEXTAREA'
    ? window.HTMLTextAreaElement.prototype
    : window.HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  act(() => {
    setter?.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function click(testid: string): Promise<void> {
  const el = at(testid) as HTMLButtonElement;
  await act(async () => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

describe('CapabilityConfirmPanel', () => {
  it('says there is nothing to confirm when the request names no capability, and asks the server nothing', async () => {
    await draw(<CapabilityConfirmPanel capabilityId={null} />);
    expect(at('confirm-no-capability')).not.toBeNull();
    expect(get).not.toHaveBeenCalled();
  });

  it('shows a recorded confirmation, who recorded it, and that it granted nothing', async () => {
    get.mockResolvedValue({ data: { confirmation: ROW } });
    await draw(<CapabilityConfirmPanel capabilityId={CAP} />);

    const panel = at('confirm-recorded');
    expect(panel).not.toBeNull();
    expect(panel?.textContent).toContain('ali@colaberry.com');
    expect(panel?.textContent).toContain('This grants nothing');
    // The evidence is on the screen, not just in the row.
    expect(panel?.textContent).toContain('manual_test');
    expect(at('confirm-form')).toBeNull();
  });

  it('offers the form when the server answers 404, because no row is a first-class state', async () => {
    get.mockRejectedValue(httpError(404));
    await draw(<CapabilityConfirmPanel capabilityId={CAP} />);

    expect(at('confirm-form')).not.toBeNull();
    expect(at('confirm-form')?.textContent).toContain('capability_not_confirmed');
    expect(at('confirm-problem')).toBeNull();
  });

  it('renders a failed read as a failure and NEVER as "not confirmed"', async () => {
    get.mockRejectedValue(httpError(500, { error: 'Could not read that confirmation.' }));
    await draw(<CapabilityConfirmPanel capabilityId={CAP} />);

    expect(at('confirm-problem')).not.toBeNull();
    // The one that matters: an outage must not open the form, or somebody confirms a capability
    // that is already confirmed.
    expect(at('confirm-form')).toBeNull();
    expect(at('confirm-recorded')).toBeNull();
  });

  it('sends the capability id and only the evidence fields that were filled in, and no identity', async () => {
    get.mockRejectedValue(httpError(404));
    post.mockResolvedValue({ data: { confirmation: ROW } });
    await draw(<CapabilityConfirmPanel capabilityId={CAP} />);

    type('confirm-kind', '  manual_test  ');
    type('confirm-summary', 'I ran it against the painted cascade.');
    await click('confirm-submit');

    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith(PATH, {
      capability_id: CAP,
      // Trimmed, and the three fields left blank are ABSENT rather than empty strings, so the
      // contract can answer `evidence_incomplete` naming them.
      evidence: { kind: 'manual_test', summary: 'I ran it against the painted cascade.' },
    });
    const body = post.mock.calls[0][1] as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(['capability_id', 'evidence']);
    ['confirmed_by', 'actor_role', 'email', 'confirmed_by_identity'].forEach((k) => {
      expect(body).not.toHaveProperty(k);
      expect(body.evidence).not.toHaveProperty(k);
    });
  });

  it('shows every reason a confirmation was refused, not only the first', async () => {
    get.mockRejectedValue(httpError(404));
    post.mockRejectedValue(httpError(409, {
      error: 'That confirmation cannot stand.',
      code: 'confirmation_refused',
      issues: [
        { rule: 'confirmer_not_super_admin', detail: 'Only a Super Admin may confirm a capability.' },
        { rule: 'evidence_incomplete', detail: 'Name the kind, source, observation time and evaluator.' },
      ],
    }));
    await draw(<CapabilityConfirmPanel capabilityId={CAP} />);
    await click('confirm-submit');

    const refusals = at('confirm-refusals');
    expect(refusals).not.toBeNull();
    expect(refusals?.querySelectorAll('li')).toHaveLength(2);
    expect(refusals?.textContent).toContain('Only a Super Admin may confirm');
    expect(refusals?.textContent).toContain('evidence_incomplete');
    // Refused means not recorded. The panel must not flip to the success state.
    expect(at('confirm-recorded')).toBeNull();
  });

  it('after recording, reports it and says a refused grant is not retried by confirming', async () => {
    get.mockRejectedValue(httpError(404));
    post.mockResolvedValue({ data: { confirmation: ROW } });
    await draw(<CapabilityConfirmPanel capabilityId={CAP} />);

    type('confirm-kind', 'manual_test');
    await click('confirm-submit');

    const panel = at('confirm-recorded');
    expect(panel).not.toBeNull();
    expect(panel?.textContent).toContain('Confirmation recorded');
    expect(panel?.textContent).toContain('decide the request again');
    expect(at('confirm-form')).toBeNull();
  });
});
