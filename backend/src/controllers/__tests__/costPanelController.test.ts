import type { Request, Response } from 'express';

jest.mock('../../services/revenueRoom/costPanelService', () => {
  class ConfidenceNotVouchable extends Error {
    readonly error_class = 'ValidationError';
    constructor(message: string) { super(message); this.name = 'ConfidenceNotVouchable'; }
  }
  return {
    getCostInputs: jest.fn(),
    setAssumption: jest.fn(),
    setPerson: jest.fn(),
    ConfidenceNotVouchable,
  };
});

import {
  handleGetCostPanel,
  handleSetCostAssumption,
  handleSetCostPerson,
} from '../costPanelController';
import { getCostInputs, setAssumption, setPerson } from '../../services/revenueRoom/costPanelService';
import { SEED_ASSUMPTIONS } from '../../services/revenueRoom/costInputsSeed';

/**
 * R28 — the gate, tested where it actually has to hold.
 *
 * Ali: "Cost panel can only be seen by Super Admins. Taiwo can see top level costs, but Ram and
 * Ali and super admins can actually drill down and adjust the numbers."
 *
 * Hiding the panel in the frontend would pass a screenshot review and fail the requirement,
 * because the endpoint would still answer a summary-tier browser with every salary. So these
 * assert on the RESPONSE BODY: what Taiwo's request actually returns, not what the UI chooses
 * to draw with it.
 */
const PEOPLE = [
  { id: 'ali', name: 'Ali Muwwakkil', role: 'MD', region: 'US' as const, amount: 8000, unit: 'mo' as const, fullTime: true, active: true, confidence: 'measured' as const },
  { id: 'kes', name: 'Kes Delele', role: 'Architect', region: 'India' as const, amount: 4000, unit: 'mo' as const, fullTime: true, active: true, confidence: 'estimate' as const },
];

const INPUTS = {
  people: PEOPLE,
  lines: [{ key: 'meta', label: 'Meta advertising', monthly: 2710, sharePct: 100, confidence: 'measured' as const, evidence: '' }],
  revenue: [{ key: 'm', label: 'Membership', monthly: 3581, note: '' }],
  assumptions: SEED_ASSUMPTIONS,
};

const res = () => {
  const r: any = { statusCode: 200, body: undefined };
  r.status = jest.fn((c: number) => { r.statusCode = c; return r; });
  r.json = jest.fn((b: unknown) => { r.body = b; return r; });
  return r as Response & { statusCode: number; body: any };
};

const req = (admin: any, body: unknown = {}) => ({ admin, body } as unknown as Request);

beforeEach(() => {
  jest.clearAllMocks();
  (getCostInputs as jest.Mock).mockResolvedValue({ inputs: INPUTS, audit: [] });
  (setAssumption as jest.Mock).mockResolvedValue(true);
  (setPerson as jest.Mock).mockResolvedValue(true);
});

const ALI = { email: 'ali@colaberry.com', role: 'super_admin' };
const RAM = { email: 'ram@colaberry.com', role: 'super_admin' };
const TAIWO = { email: 'taiwo@colaberry.com', role: 'admin' };
const OTHER = { email: 'sohail@colaberry.com', role: 'admin' };

describe('reading the panel', () => {
  it('gives Ali the full view with people in it', async () => {
    const r = res();
    await handleGetCostPanel(req(ALI), r);
    expect(r.statusCode).toBe(200);
    expect(r.body.data.access).toBe('full');
    expect(r.body.data.people).toHaveLength(2);
    expect(r.body.data.canEdit).toBe(true);
  });

  it('gives Ram the full view too, now that he holds super_admin', async () => {
    const r = res();
    await handleGetCostPanel(req(RAM), r);
    expect(r.body.data.access).toBe('full');
    expect(r.body.data.people).toHaveLength(2);
  });

  /**
   * THE ASSERTION THIS WHOLE TICKET EXISTS FOR, and it moved here on 2026-12-06.
   *
   * It used to prove that the totals-only payload carried no name. Ali narrowed the panel to
   * himself and Ram, so the stronger version is now available and is what is asserted: a
   * refused caller gets NO payload at all. There is no sanitized shape left to get wrong.
   */
  it('refuses Taiwo outright, and sends no name and no figure in the body', async () => {
    const r = res();
    await handleGetCostPanel(req(TAIWO), r);
    expect(r.statusCode).toBe(403);
    expect(r.body.data).toBeUndefined();

    const serialized = JSON.stringify(r.body);
    for (const name of ['Ali Muwwakkil', 'Kes Delele', 'Taiwo Oludimimu', 'Dheeraj Garg']) {
      expect(serialized).not.toContain(name);
    }
    // And no cost number either, which the old summary payload did carry.
    expect(serialized).not.toMatch(/"totals"/);
    expect(serialized).not.toMatch(/"breakEven"/);
  });

  /**
   * `admin@colaberry.com` is Ali's second admin login, not a shared account — he said so on
   * 2026-12-06 after this layer refused him on it and he reported the panel missing. Asserted
   * at the controller as well as in the access unit, because this is the layer that actually
   * hands over the payload, and because the evening it cost makes it worth a regression test.
   */
  it('serves the full payload on admin@, the second login Ali uses', async () => {
    const r = res();
    await handleGetCostPanel(req({ email: 'admin@colaberry.com', role: 'super_admin' }), r);
    expect(r.statusCode).toBe(200);
    expect(r.body.data).toBeDefined();
    expect(r.body.data.access).toBe('full');
    // The control: the full view really does carry per-person pay, so every refusal test above
    // is a guard on something rather than on an empty object.
    expect(JSON.stringify(r.body)).toContain('Ali Muwwakkil');
  });

  /**
   * The refusal must say WHICH ADDRESS it read. The rule decides on an address, so a message
   * that names people instead sends the reader to check their role, which is not what decided.
   */
  it('refuses an ordinary admin and names the address it read', async () => {
    const r = res();
    await handleGetCostPanel(req(OTHER), r);
    expect(r.statusCode).toBe(403);
    expect(r.body.error).toBe('CostPanelForbidden');
    expect(r.body.message).toContain(OTHER.email);
    expect(r.body.message).toContain('sign in on that one');
    // And it must not answer "so who CAN see it?" at the same time.
    expect(r.body.message).not.toContain('ali@colaberry.com');
    expect(r.body.message).not.toContain('ram@colaberry.com');
  });

  it('refuses a scoped staff login even at an allowlisted address', async () => {
    const r = res();
    await handleGetCostPanel(req({ ...RAM, mgmt_role: 'owner' }), r);
    expect(r.statusCode).toBe(403);
  });

  it('refuses a request with no identity at all', async () => {
    const r = res();
    await handleGetCostPanel(req(undefined), r);
    expect(r.statusCode).toBe(403);
  });

  it('does not read the database before deciding the caller may look', async () => {
    // Refusing after the query would still have loaded every salary into process memory.
    const r = res();
    await handleGetCostPanel(req(OTHER), r);
    expect(getCostInputs).not.toHaveBeenCalled();
  });

  it('answers 500, not a half-built panel, when the read fails', async () => {
    (getCostInputs as jest.Mock).mockRejectedValue(new Error('db down'));
    const r = res();
    await handleGetCostPanel(req(ALI), r);
    expect(r.statusCode).toBe(500);
    expect(r.body.error).toBe('CostPanelUnavailable');
  });
});

describe('writing an assumption', () => {
  it('lets Ram adjust a dial and returns the recomputed full view', async () => {
    const r = res();
    await handleSetCostAssumption(req(RAM, { key: 'burdenUsPct', value: 30 }), r);
    expect(setAssumption).toHaveBeenCalledWith('burdenUsPct', 30, 'ram@colaberry.com');
    expect(r.body.data.access).toBe('full');
  });

  it('refuses Taiwo, who may read totals but never change them', async () => {
    const r = res();
    await handleSetCostAssumption(req(TAIWO, { key: 'burdenUsPct', value: 30 }), r);
    expect(r.statusCode).toBe(403);
    expect(setAssumption).not.toHaveBeenCalled();
  });

  it('rejects an unknown key rather than storing it', async () => {
    const r = res();
    await handleSetCostAssumption(req(ALI, { key: 'secretBackdoor', value: 1 }), r);
    expect(r.statusCode).toBe(400);
    expect(setAssumption).not.toHaveBeenCalled();
  });

  it('rejects a non-numeric value', async () => {
    const r = res();
    await handleSetCostAssumption(req(ALI, { key: 'burdenUsPct', value: 'lots' }), r);
    expect(r.statusCode).toBe(400);
  });
});

describe('writing a person', () => {
  it('lets Ali correct a salary and records him as the actor', async () => {
    const r = res();
    await handleSetCostPerson(req(ALI, { personId: 'kes', amount: 5200, unit: 'mo' }), r);
    expect(setPerson).toHaveBeenCalledWith('kes', { amount: 5200, unit: 'mo' }, 'ali@colaberry.com');
    expect(r.statusCode).toBe(200);
  });

  it('refuses Taiwo', async () => {
    const r = res();
    await handleSetCostPerson(req(TAIWO, { personId: 'kes', amount: 1 }), r);
    expect(r.statusCode).toBe(403);
    expect(setPerson).not.toHaveBeenCalled();
  });

  it('404s an unknown person instead of creating a row for them', async () => {
    (setPerson as jest.Mock).mockResolvedValue(false);
    const r = res();
    await handleSetCostPerson(req(ALI, { personId: 'nobody', amount: 1 }), r);
    expect(r.statusCode).toBe(404);
  });

  it('rejects a negative salary', async () => {
    const r = res();
    await handleSetCostPerson(req(ALI, { personId: 'kes', amount: -5 }), r);
    expect(r.statusCode).toBe(400);
  });

  it('rejects a region or unit outside the known set', async () => {
    const a = res();
    await handleSetCostPerson(req(ALI, { personId: 'kes', region: 'Mars' }), a);
    expect(a.statusCode).toBe(400);
    const b = res();
    await handleSetCostPerson(req(ALI, { personId: 'kes', unit: 'decade' }), b);
    expect(b.statusCode).toBe(400);
  });
});

/**
 * A refused confidence promotion must not be reported as a missing person or a server fault.
 * Both of those send the reader hunting a bug that is not there, and the panel's credibility
 * rests on its refusals being as legible as its numbers.
 */
describe('a confidence patch the service will not vouch for', () => {
  const { ConfidenceNotVouchable } = jest.requireMock(
    '../../services/revenueRoom/costPanelService',
  ) as { ConfidenceNotVouchable: new (m: string) => Error };

  it('answers 409 and names the reason, not 404 and not 500', async () => {
    (setPerson as jest.Mock).mockRejectedValueOnce(
      new ConfidenceNotVouchable('Set the amount in the same change.'),
    );
    const r = res();
    await handleSetCostPerson(
      { admin: { email: 'ali@colaberry.com', role: 'super_admin' }, body: { personId: 'kes', confidence: 'measured' } } as any,
      r,
    );
    expect(r.statusCode).toBe(409);
    expect(r.body.error).toBe('ConfidenceNotVouchable');
    expect(r.body.detail).toContain('amount');
  });

  it('still reports a genuine fault as 500, so the two are not conflated', async () => {
    (setPerson as jest.Mock).mockRejectedValueOnce(new Error('connection terminated'));
    const r = res();
    await handleSetCostPerson(
      { admin: { email: 'ali@colaberry.com', role: 'super_admin' }, body: { personId: 'kes', amount: 1200 } } as any,
      r,
    );
    expect(r.statusCode).toBe(500);
    expect(r.body.error).toBe('CostPanelUnavailable');
  });

  it('rejects a malformed confidence at the boundary, before the service is called', async () => {
    (setPerson as jest.Mock).mockClear();
    const r = res();
    await handleSetCostPerson(
      { admin: { email: 'ali@colaberry.com', role: 'super_admin' }, body: { personId: 'kes', confidence: 'solid' } } as any,
      r,
    );
    expect(r.statusCode).toBe(400);
    expect(setPerson).not.toHaveBeenCalled();
  });
});
