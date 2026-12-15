import { handleSalesHubCory } from '../salesHubCoryController';
import * as helper from '../../intelligence/assistant/openaiHelper';

jest.mock('../../intelligence/assistant/openaiHelper');
jest.mock('../../services/salesHubPinnedFacts', () => ({
  getPinnedFacts: jest.fn().mockResolvedValue('Next Open House: Thu, Dec 17, 2026, 6:30 PM CT, live online.'),
}));
const mockedChat = helper.chatCompletion as jest.MockedFunction<typeof helper.chatCompletion>;

function mockRes() {
  const res: any = {};
  res.status = jest.fn((c: number) => { res.statusCode = c; return res; });
  res.json = jest.fn((b: any) => { res.body = b; return res; });
  return res;
}

describe('handleSalesHubCory', () => {
  beforeEach(() => jest.clearAllMocks());

  // failure path: malformed input never reaches the LLM
  it('returns 400 on invalid body', async () => {
    const req: any = { body: { question: '' } };
    const res = mockRes();
    await handleSalesHubCory(req, res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(mockedChat).not.toHaveBeenCalled();
  });

  // happy path: a generated reply is returned (not a canned KB entry)
  it('returns the generated reply on success', async () => {
    mockedChat.mockResolvedValue('Cory composes a human answer.');
    const req: any = { body: { question: 'What does it cost?', context: [{ q: 'Price?', a: '$149/mo annual.' }] } };
    const res = mockRes();
    await handleSalesHubCory(req, res);
    expect(res.json).toHaveBeenCalledWith({ reply: 'Cory composes a human answer.' });
  });

  // the facts Cory grounds on are the live ones, not a hard-coded July date
  it('grounds the prompt on the live pinned facts', async () => {
    mockedChat.mockResolvedValue('ok');
    const req: any = { body: { question: 'When is the next Open House?' } };
    await handleSalesHubCory(req, mockRes());
    const userPrompt = mockedChat.mock.calls[0][1] as string;
    expect(userPrompt).toContain('PINNED FACTS:\nNext Open House: Thu, Dec 17, 2026');
    expect(userPrompt).not.toContain('July 16');
  });

  // failure path: LLM unavailable -> 503 so the client falls back to local retrieval
  it('returns 503 when the assistant is unavailable', async () => {
    mockedChat.mockResolvedValue(null);
    const req: any = { body: { question: 'What does it cost?' } };
    const res = mockRes();
    await handleSalesHubCory(req, res);
    expect(res.status).toHaveBeenCalledWith(503);
  });
});
