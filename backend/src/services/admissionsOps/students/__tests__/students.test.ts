const view = { upsert: jest.fn(), findOne: jest.fn(), findAll: jest.fn(), destroy: jest.fn() };
jest.mock('../../../../models/AdmissionsOpsSavedView', () => ({ __esModule: true, default: view }));

import { buildStudentsSample } from '../rosterSample';
import { StudentsPayload } from '../studentsSchema';
import { deleteView, listViews, saveView } from '../savedViews';

const NOW = new Date('2026-12-01T15:00:00Z');
beforeEach(() => jest.clearAllMocks());

describe('AO4.1 Students list', () => {
  const s = buildStudentsSample(NOW);
  it('satisfies the contract, says it is a sample, and is deterministic', () => {
    expect(StudentsPayload.safeParse(s).success).toBe(true);
    expect(s.sample).toBe(true);
    expect(buildStudentsSample(NOW)).toEqual(s);
  });
  it('the four statuses stay separate: a cancelled contract and an active academic status both render as given', () => {
    const renee = s.rows.find((r) => r.name === 'Renee Okafor')!;
    expect(renee.contract).toMatchObject({ value: 'Cancelled', source: 'tfc' });
    expect(renee.academic).toMatchObject({ value: 'Active in IPBC', source: 'app_colaberry' });
    const tobias = s.rows.find((r) => r.name === 'Tobias Grant')!;
    expect([tobias.academic.value, tobias.contract.value]).toEqual(['Active', 'Withdrawn']);
  });
  it('every status names its source and date, except a status no system records ("Not applicable")', () => {
    for (const r of s.rows) for (const k of ['academic', 'contract', 'financial', 'placement'] as const) {
      const c = r[k];
      if (c.value === 'Not applicable') expect([c.source, c.as_of]).toEqual([null, null]);
      else expect(c.source !== null && c.as_of !== null).toBe(true);
    }
  });
  it('a status cell with no source fails the contract unless it is not applicable by schema (source null allowed, value required)', () => {
    const bad = { ...s, rows: [{ ...s.rows[0], academic: { value: '', detail: null, source: 'app_colaberry', as_of: null } }] };
    expect(StudentsPayload.safeParse(bad).success).toBe(false);
  });
});

describe('AO4.1 saved views', () => {
  it('saving upserts on (owner, screen, name), so saving twice leaves one view', async () => {
    view.findOne.mockResolvedValue({ id: 'v1', name: 'Paid, no access', updated_at: NOW });
    const a = await saveView('taiwo@example.test', 'Paid, no access', { attention_only: true });
    const b = await saveView('taiwo@example.test', 'Paid, no access', { attention_only: true });
    expect(a.id).toBe(b.id);
    expect(view.upsert).toHaveBeenCalledTimes(2);
    expect(view.upsert.mock.calls[0][1]).toMatchObject({ conflictFields: ['owner', 'screen', 'name'] });
    expect(view.upsert.mock.calls[0][0]).toMatchObject({ owner: 'taiwo@example.test', screen: 'students' });
  });
  it('list and delete are scoped to the owner; deleting someone else\'s view answers "gone"', async () => {
    view.findAll.mockResolvedValue([]);
    await listViews('taiwo@example.test');
    expect(view.findAll.mock.calls[0][0].where).toEqual({ owner: 'taiwo@example.test', screen: 'students' });
    view.destroy.mockResolvedValue(0);
    expect(await deleteView('someone@example.test', 'v1')).toBe('gone');
    expect(view.destroy.mock.calls[0][0].where).toEqual({ id: 'v1', owner: 'someone@example.test', screen: 'students' });
  });
  it('a stored view whose filters no longer validate is skipped and logged, never returned half-formed', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    view.findAll.mockResolvedValue([
      { id: 'ok', name: 'A', filters: { priority: 'high' }, updated_at: NOW },
      { id: 'bad', name: 'B', filters: { priority: 'urgent', sql: 'drop' }, updated_at: NOW },
    ]);
    expect((await listViews('taiwo@example.test')).map((v) => v.id)).toEqual(['ok']);
    expect(String(warn.mock.calls[0][0])).toContain('ContractViolation');
    warn.mockRestore();
  });
});
