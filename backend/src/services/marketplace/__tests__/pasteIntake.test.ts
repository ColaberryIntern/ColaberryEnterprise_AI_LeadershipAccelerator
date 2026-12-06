/** MK1.3 intake: a paste is stored with pulled_by = the person, and the same paste twice resolves to one row. */
const upsert = jest.fn();
jest.mock('../opportunityRepo', () => ({ upsertOpportunity: (...a: unknown[]) => upsert(...a) }));

import { intakePaste } from '../pasteIntake';
import { PasteParseError } from '../pasteParser';
import { NOW, FIXED_URL, FIXED_TEXT } from './fixtures/pastedJobs';

beforeEach(() => upsert.mockReset());

describe('intakePaste', () => {
  it('stores the parsed job with pulled_by = the person (lower-cased)', async () => {
    upsert.mockResolvedValueOnce({ opportunity: { id: 'o1' }, inserted: true });
    await expect(intakePaste({ url: FIXED_URL, text: FIXED_TEXT }, ' Approver@Example.com ', NOW)).resolves.toMatchObject({ inserted: true });
    expect(upsert).toHaveBeenCalledWith(expect.objectContaining({
      source: 'upwork', sourceJobId: '~01abc234def567', budgetMin: 5000, pulledBy: 'approver@example.com',
    }));
  });

  it('the same paste twice sends the same dedupe key both times (one row; the repo dedupes on it)', async () => {
    upsert.mockResolvedValue({ opportunity: { id: 'o1' }, inserted: false });
    await intakePaste({ text: 'Same job\nBudget: 1,000' }, 'a@example.com', NOW);
    await intakePaste({ text: 'Same   job\nBudget: 1,000\n' }, 'a@example.com', NOW);
    const [k1, k2] = upsert.mock.calls.map(([o]) => `${o.source}|${o.sourceJobId}`);
    expect(k1).toBe(k2);
  });

  it.each(['', 'not-an-email'])('refuses without a person email (%p) and writes nothing', async (email) => {
    await expect(intakePaste({ text: 'Job' }, email, NOW)).rejects.toThrow(PasteParseError);
    expect(upsert).not.toHaveBeenCalled();
  });

  it('an empty paste is a PasteParseError and writes nothing', async () => {
    await expect(intakePaste({ text: ' ' }, 'a@example.com', NOW)).rejects.toThrow(PasteParseError);
    expect(upsert).not.toHaveBeenCalled();
  });

  it('a database error propagates', async () => {
    upsert.mockRejectedValueOnce(new Error('db down'));
    await expect(intakePaste({ text: 'Job' }, 'a@example.com', NOW)).rejects.toThrow('db down');
  });
});
