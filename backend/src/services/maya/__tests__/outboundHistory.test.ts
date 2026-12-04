const mockFindAll = jest.fn();
const mockCount = jest.fn();

jest.mock('../../../models/MayaOutboundApproval', () => ({
  __esModule: true,
  default: {
    findAll: (...a: unknown[]) => mockFindAll(...a),
    count: (...a: unknown[]) => mockCount(...a),
  },
}));

jest.mock('../../../utils/piiRedaction', () => ({
  maskEmail: (e: string) => (e ? `${e[0]}***@${e.split('@')[1] ?? ''}` : ''),
}));

import { Op } from 'sequelize';
import { deciderKind, listOutboundHistory, outboundHistoryTotals } from '../outboundHistory';

/**
 * The history of what was decided.
 *
 * Ali, 2026-12-04: "I should be able to click and see also past emails that have been sent and
 * all the reasoning and explanation etc... for everyone just as I see when I open now." What is
 * tested here is that the list is complete, says who decided, measures the real gaps between
 * deliveries, and carries no raw address.
 */
const base = {
  id: 'r1',
  recipient_ref: 'lead:1',
  recipient_address: 'learner@example.com',
  recipient_display: 'A Learner',
  channel: 'email',
  subject: 'Your next lesson',
  composed_by: 'explorer_growth:d1',
  capability: 'sendEmail',
  correlation_id: 'c1',
  status: 'sent',
  decided_by: 'ali@colaberry.com',
  decided_at: new Date('2026-12-04T17:40:00Z'),
  decision_note: null,
  delivered_at: new Date('2026-12-04T17:40:43Z'),
  failure_reason: null,
  created_at: new Date('2026-12-04T09:00:00Z'),
};

const rowOf = (over: Record<string, unknown> = {}) => ({ ...base, ...over });

beforeEach(() => {
  jest.clearAllMocks();
  mockFindAll.mockResolvedValue([rowOf()]);
  mockCount.mockResolvedValue(0);
});

describe('who decided it', () => {
  it('reads a real address as a person', () => {
    expect(deciderKind('ali@colaberry.com')).toBe('human');
  });

  it('reads the two non-human shapes as automation', () => {
    // Neither can currently occur: the database rejects a `system:` prefix outright. The
    // distinction exists so that when auto-approve is built, the history can say which messages
    // went out without a person, without the screen being rebuilt to show it.
    expect(deciderKind('system:auto_approve_timeout')).toBe('automation');
    expect(deciderKind('unknown')).toBe('automation');
  });

  it('reads an undecided row as nobody, not as automation', () => {
    expect(deciderKind(null)).toBe('nobody');
    expect(deciderKind('')).toBe('nobody');
    expect(deciderKind(undefined)).toBe('nobody');
  });
});

describe('the list', () => {
  it('CONTROL - it really does return the rows, so the absences below mean something', async () => {
    const rows = await listOutboundHistory();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: 'r1', status: 'sent', decided_by_kind: 'human' });
  });

  it('masks the address and never carries the raw one', async () => {
    const rows = await listOutboundHistory();
    expect(rows[0].recipient_masked).toBe('l***@example.com');
    // The whole payload, not the field we remembered to check.
    expect(JSON.stringify(rows)).not.toContain('learner@example.com');
  });

  it('asks for the decided statuses, not for what is still waiting', async () => {
    await listOutboundHistory();
    const [query] = mockFindAll.mock.calls[0] as [{ where: { status: Record<symbol, string[]> } }];
    // Read through the Op symbol. Sequelize operators are symbol keys, so `JSON.stringify` of the
    // where clause renders `{"status":{}}` and any assertion built on that text reads as a pass
    // whatever the query actually asked for.
    const wanted = query.where.status[Op.in];
    expect(wanted).toContain('sent');
    expect(wanted).toContain('rejected');
    expect(wanted).not.toContain('pending_approval');
  });

  it('narrows to one status when asked', async () => {
    await listOutboundHistory({ status: 'rejected' });
    const [query] = mockFindAll.mock.calls[0] as [{ where: Record<string, unknown> }];
    expect(query.where).toEqual({ status: 'rejected' });
  });

  it('caps the limit rather than trusting it', async () => {
    await listOutboundHistory({ limit: 9999 });
    expect((mockFindAll.mock.calls[0][0] as { limit: number }).limit).toBe(200);
    mockFindAll.mockClear();
    await listOutboundHistory({ limit: -5 });
    expect((mockFindAll.mock.calls[0][0] as { limit: number }).limit).toBe(1);
  });
});

describe('the gap between consecutive deliveries', () => {
  it('measures the real gaps, which is the whole point of showing them', async () => {
    // These four timestamps are the actual sends of 2026-12-04, the evidence behind the pacing
    // rule: 4m24s, 32s and 44s.
    mockFindAll.mockResolvedValue([
      rowOf({ id: 'd', delivered_at: new Date('2026-12-04T17:46:22Z') }),
      rowOf({ id: 'c', delivered_at: new Date('2026-12-04T17:45:39Z') }),
      rowOf({ id: 'b', delivered_at: new Date('2026-12-04T17:45:07Z') }),
      rowOf({ id: 'a', delivered_at: new Date('2026-12-04T17:40:43Z') }),
    ]);
    const byId = new Map((await listOutboundHistory()).map((r) => [r.id, r.gap_minutes_since_previous_send]));
    expect(byId.get('a')).toBeNull();      // oldest on the page has no predecessor here
    expect(byId.get('b')).toBeCloseTo(4.4, 1);
    expect(byId.get('c')).toBeCloseTo(0.5, 1);
    expect(byId.get('d')).toBeCloseTo(0.7, 1);
  });

  it('gives a rejected row no gap, because it was never delivered', async () => {
    mockFindAll.mockResolvedValue([rowOf({ status: 'rejected', delivered_at: null })]);
    expect((await listOutboundHistory())[0].gap_minutes_since_previous_send).toBeNull();
  });

  it('orders by delivery, not by the order rows were decided', async () => {
    // A decision that failed at the provider sent nothing, so delivery order and decision order
    // are not the same sequence.
    mockFindAll.mockResolvedValue([
      rowOf({ id: 'late_decision_early_delivery', delivered_at: new Date('2026-12-04T17:00:00Z') }),
      rowOf({ id: 'early_decision_late_delivery', delivered_at: new Date('2026-12-04T17:30:00Z') }),
    ]);
    const rows = await listOutboundHistory();
    const first = rows.find((r) => r.id === 'late_decision_early_delivery');
    const second = rows.find((r) => r.id === 'early_decision_late_delivery');
    expect(first?.gap_minutes_since_previous_send).toBeNull();
    expect(second?.gap_minutes_since_previous_send).toBe(30);
  });
});

describe('the totals above the list', () => {
  it('counts automation positively rather than inferring it by subtraction', async () => {
    // 10 sent, 2 rejected, 1 failed, 0 expired, 3 pending, 0 automated.
    mockCount
      .mockResolvedValueOnce(10).mockResolvedValueOnce(2).mockResolvedValueOnce(1)
      .mockResolvedValueOnce(0).mockResolvedValueOnce(3).mockResolvedValueOnce(0);
    expect(await outboundHistoryTotals()).toMatchObject({
      sent: 10, rejected: 2, failed: 1, pending: 3,
      decided_by_human: 13, decided_by_automation: 0,
    });
  });

  it('never reports a negative human count, whatever the automation count says', async () => {
    mockCount
      .mockResolvedValueOnce(1).mockResolvedValueOnce(0).mockResolvedValueOnce(0)
      .mockResolvedValueOnce(0).mockResolvedValueOnce(0).mockResolvedValueOnce(5);
    const t = await outboundHistoryTotals();
    expect(t.decided_by_human).toBe(0);
    expect(t.decided_by_automation).toBe(5);
  });
});

describe('this module cannot decide anything', () => {
  const fs = require('fs') as typeof import('fs');
  const path = require('path') as typeof import('path');
  const SOURCE = fs.readFileSync(path.join(__dirname, '..', 'outboundHistory.ts'), 'utf8');
  const code = SOURCE.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/.*$/gm, ' ');

  it('CONTROL - the prose really does discuss deciding, so the stripping is load-bearing', () => {
    expect(SOURCE).toMatch(/decision/i);
    expect(code).toMatch(/decided_by/);
  });

  it('has no approve, no send and no write', () => {
    expect(code).not.toMatch(/approveOutbound|deliverOutbound|sendMail|rejectOutbound/);
    expect(code).not.toMatch(/\.update\(|\.create\(|\.destroy\(|\.save\(/);
  });
});
