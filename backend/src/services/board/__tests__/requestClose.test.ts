const mockRecord = jest.fn();
jest.mock('../../agentDomain/toolRequestBuildProgressService', () => {
  class BuildEventRefusedError extends Error { constructor(public rule: string, m: string) { super(m); } }
  return { BuildEventRefusedError, recordBuildEvent: (...a: unknown[]) => mockRecord(...a) };
});
import { BuildEventRefusedError } from '../../agentDomain/toolRequestBuildProgressService';
import { stageOf, toAllRequest } from '../boardAllRequests';
import { changeSentence, turnFor } from '../boardTrack';
import { closeRequest } from '../requestClose';

describe('closing an approved request (Basecamp 10604723940)', () => {
  beforeEach(() => mockRecord.mockReset());
  it('records one hand-over by the person who pressed it', async () => {
    mockRecord.mockResolvedValue({});
    expect(await closeRequest('r1', 'a@b.c', 'live')).toEqual({ kind: 'closed' });
    expect(mockRecord).toHaveBeenCalledWith({ changeRequestId: 'r1', event: 'handed_over', actorIdentity: 'a@b.c', note: 'live' });
  });
  it.each([['already_handed_over', 'already'], ['request_not_found', 'not_found'], ['not_approved', 'not_approved'], ['note_too_long', 'refused']])('%s -> %s', async (rule, kind) => {
    mockRecord.mockRejectedValue(new BuildEventRefusedError(rule, 'm'));
    expect((await closeRequest('r1', 'a@b.c', null)).kind).toBe(kind);
  });
  it('an unexpected failure is thrown, never reported as closed', async () => {
    mockRecord.mockRejectedValue(new Error('down'));
    await expect(closeRequest('r1', 'a@b.c', null)).rejects.toThrow('down');
  });
  it('once handed over it is closed on both boards; before that it is still being built', () => {
    const done = [{ event: 'handed_over', occurred_at: '2026-12-16T03:00:00.000Z', note: null }];
    expect(turnFor('approved', [], done)).toBe('nobody');
    expect(changeSentence('approved', null, done)).toBe('Done. Closed Dec 15, 2026.');
    expect(changeSentence('approved', null)).toMatch(/to make/);
    expect(stageOf('approved', null, false, false, true)).toBe('closed');
    expect(stageOf('approved', 'approve_to_build')).toBe('build');
    expect(stageOf('submitted', null, false, false, true)).toBe('you'); // never closes something nobody approved
    const row = { id: 'r', kind: 'change', title: 't', domain_key: 'd', status: 'approved', requested_by_identity: 'x', requested_at: null, updated_at: null, last_verb: null, approved_by_identity: 'ali', handed_over: true };
    expect(toAllRequest(row)).toMatchObject({ stage: 'closed' });
    expect(toAllRequest(row).owner).toBeUndefined();
  });
});
