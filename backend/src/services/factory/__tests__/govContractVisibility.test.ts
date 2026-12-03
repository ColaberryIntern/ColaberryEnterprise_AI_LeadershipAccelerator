/**
 * govContractVisibility: the hide flag on the latest qualification. Proves the happy path (hide writes a stamp,
 * show removes it), idempotency (same state twice writes nothing), the boundary (no qualification -> null, odd
 * requirements_json shapes), and that other requirements_json keys (manualDeadline) survive the write.
 */
const gqFindOne = jest.fn();
jest.mock('../../../models/GovQualification', () => ({ __esModule: true, default: { findOne: (...a: any[]) => gqFindOne(...a) } }));

import { isHiddenFromManagement, getGovContractVisibility, setGovContractHidden, HIDDEN_KEY } from '../govContractVisibility';

const NOW = new Date('2026-12-03T15:00:00.000Z');
let row: any;
beforeEach(() => {
  jest.clearAllMocks();
  row = { requirements_json: { manualDeadline: { closeDate: '2026-12-18' } }, changed: jest.fn(), save: jest.fn().mockResolvedValue(undefined) };
  gqFindOne.mockResolvedValue(row);
});

describe('isHiddenFromManagement', () => {
  it('is false for null, non-objects and a missing flag', () => {
    expect(isHiddenFromManagement(null)).toBe(false);
    expect(isHiddenFromManagement('x')).toBe(false);
    expect(isHiddenFromManagement({})).toBe(false);
    expect(isHiddenFromManagement({ [HIDDEN_KEY]: true })).toBe(false);
  });
  it('is true when the stamp object is present', () => {
    expect(isHiddenFromManagement({ [HIDDEN_KEY]: { at: NOW.toISOString(), by: null } })).toBe(true);
  });
});

describe('setGovContractHidden', () => {
  it('hides: stamps who and when, keeps the other keys, saves once', async () => {
    const out = await setGovContractHidden('dp-1', true, 'admin-1', NOW);
    expect(out).toEqual({ hidden: true, changed: true });
    expect(row.requirements_json[HIDDEN_KEY]).toEqual({ at: NOW.toISOString(), by: 'admin-1' });
    expect(row.requirements_json.manualDeadline).toEqual({ closeDate: '2026-12-18' });
    expect(row.changed).toHaveBeenCalledWith('requirements_json', true);
    expect(row.save).toHaveBeenCalledTimes(1);
    expect(gqFindOne).toHaveBeenCalledWith({ where: { delivery_project_id: 'dp-1' }, order: [['version', 'DESC']] });
  });

  it('is idempotent: hiding an already hidden contract writes nothing', async () => {
    await setGovContractHidden('dp-1', true, 'admin-1', NOW);
    row.save.mockClear();
    const again = await setGovContractHidden('dp-1', true, 'admin-2', new Date('2026-12-04T00:00:00Z'));
    expect(again).toEqual({ hidden: true, changed: false });
    expect(row.save).not.toHaveBeenCalled();
    expect(row.requirements_json[HIDDEN_KEY].by).toBe('admin-1');
  });

  it('shows again: removes the flag; showing a visible contract writes nothing', async () => {
    row.requirements_json[HIDDEN_KEY] = { at: NOW.toISOString(), by: 'admin-1' };
    expect(await setGovContractHidden('dp-1', false, 'admin-1', NOW)).toEqual({ hidden: false, changed: true });
    expect(HIDDEN_KEY in row.requirements_json).toBe(false);
    row.save.mockClear();
    expect(await setGovContractHidden('dp-1', false, 'admin-1', NOW)).toEqual({ hidden: false, changed: false });
    expect(row.save).not.toHaveBeenCalled();
  });

  it('handles a null requirements_json', async () => {
    row.requirements_json = null;
    expect(await setGovContractHidden('dp-1', true, null, NOW)).toEqual({ hidden: true, changed: true });
    expect(row.requirements_json).toEqual({ [HIDDEN_KEY]: { at: NOW.toISOString(), by: null } });
  });

  it('returns null when the project has no qualification', async () => {
    gqFindOne.mockResolvedValue(null);
    expect(await setGovContractHidden('dp-x', true, null, NOW)).toBeNull();
    expect(await getGovContractVisibility('dp-x')).toBeNull();
  });

  it('propagates a DB failure rather than swallowing it', async () => {
    row.save.mockRejectedValue(new Error('connection lost'));
    await expect(setGovContractHidden('dp-1', true, null, NOW)).rejects.toThrow('connection lost');
  });
});

describe('getGovContractVisibility', () => {
  it('reads the flag off the latest qualification', async () => {
    expect(await getGovContractVisibility('dp-1')).toEqual({ hidden: false });
    row.requirements_json[HIDDEN_KEY] = { at: NOW.toISOString(), by: null };
    expect(await getGovContractVisibility('dp-1')).toEqual({ hidden: true });
  });
});
