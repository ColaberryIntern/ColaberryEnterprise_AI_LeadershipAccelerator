const mockCreate = jest.fn(), mockClient = jest.fn();
jest.mock('../../openaiInstrumented', () => ({ getInstrumentedOpenAI: (...a: unknown[]) => { mockClient(...a); return { chat: { completions: { create: mockCreate } } }; } }));
jest.mock('../../components/costEstimationService', () => ({ DEFAULT_MODEL: 'gpt-4o-mini' }));

import { callDraftModel, MODEL_TIMEOUT_MS } from '../draftProposalIo';

/** MK2.4: the whole draft request must fit Cloudflare's 100 s edge limit, so two model calls must stay under it. */
describe('callDraftModel', () => {
  it('uses the default model, JSON mode, a bounded timeout and no client retry', async () => {
    mockCreate.mockResolvedValue({ choices: [{ message: { content: '{"coverLetter":"x"}' } }] });
    expect(await callDraftModel({ system: 's', user: 'u' })).toBe('{"coverLetter":"x"}');
    expect(mockClient).toHaveBeenCalledWith({ workflow_id: 'marketplace_proposal_draft' }, { timeout: MODEL_TIMEOUT_MS, maxRetries: 0 });
    expect(mockCreate.mock.calls[0][0]).toMatchObject({ model: 'gpt-4o-mini', response_format: { type: 'json_object' } });
    expect(2 * MODEL_TIMEOUT_MS).toBeLessThanOrEqual(80000);
  });
  it('an empty answer is an empty string (the drafter treats it as unusable and retries once)', async () => {
    mockCreate.mockResolvedValue({ choices: [] });
    expect(await callDraftModel({ system: 's', user: 'u' })).toBe('');
  });
});
