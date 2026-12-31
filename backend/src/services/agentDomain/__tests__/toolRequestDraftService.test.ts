/**
 * The drafter's I/O half, with the model and the rosters mocked. No network, no database.
 */
import type { Sequelize } from 'sequelize';

const create = jest.fn();
jest.mock('../../openaiInstrumented', () => ({
  getInstrumentedOpenAI: () => ({ chat: { completions: { create } } }),
}));
jest.mock('../datasetCatalog', () => ({
  loadDatasetCatalog: jest.fn(async () => ({ datasets: [], catalog_absent: false })),
  datasetNames: () => ['timeline_cards'],
}));
jest.mock('../actorRoster', () => ({
  loadActorRoster: jest.fn(async () => ({})),
  actorEmails: () => ['someone@example.com'],
}));

import { draftToolRequest, ToolRequestDraftUnavailableError } from '../toolRequestDraftService';

const ARGS = {
  sequelize: {} as Sequelize,
  domainKey: 'curriculum',
  agentId: 'agent-1',
  agentDisplayName: 'Dara',
  mode: 'from_intent' as const,
  intent: 'Read one week of Learn cards from timeline_cards.',
};
const reply = (content: string) => ({ choices: [{ message: { content } }] });

describe('draftToolRequest', () => {
  beforeEach(() => create.mockReset());

  it('names the dataset when the model listed a catalogued table only under reads', async () => {
    create.mockResolvedValue(reply(JSON.stringify({
      tool_request: { reads: ['timeline_cards'], read_datasets: [], environment: 'production' },
    })));
    const { detail } = await draftToolRequest(ARGS);
    expect(detail.read_datasets).toEqual(['timeline_cards']);
    expect(detail.agent_id).toBe('agent-1');
  });

  it('answers with a readable error when the model fails or returns something that is not JSON', async () => {
    create.mockRejectedValueOnce(new Error('timeout'));
    await expect(draftToolRequest(ARGS)).rejects.toBeInstanceOf(ToolRequestDraftUnavailableError);
    create.mockResolvedValueOnce(reply('not json'));
    await expect(draftToolRequest(ARGS)).rejects.toBeInstanceOf(ToolRequestDraftUnavailableError);
  });
});
