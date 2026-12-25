const mockQuery = jest.fn();
jest.mock('../../../config/database', () => ({ sequelize: { query: (...a: unknown[]) => mockQuery(...a) } }));
const mockJd = jest.fn();
jest.mock('../jdQuestions', () => ({ questionsFromJd: (...a: unknown[]) => mockJd(...a) }));

import { recordRoomOpen } from '../roomOpens';
import { PostingNotFoundError, setJobPosting } from '../jobPosting';

beforeEach(() => { mockQuery.mockReset().mockResolvedValue([[], 0]); mockJd.mockReset(); });

describe('recordRoomOpen', () => {
  it('upserts one row per student per Central date, only ever moving last_at forward', async () => {
    // 03:30 UTC on Dec 23 is still Dec 22 in Central.
    await recordRoomOpen('e1', new Date('2026-12-23T03:30:00Z'));
    const [sql, opts] = mockQuery.mock.calls[0];
    expect(sql).toContain('ON CONFLICT (enrollment_id, date) DO UPDATE SET last_at = GREATEST');
    expect(sql).not.toMatch(/SET[^;]*first_at/);
    expect(opts.replacements).toMatchObject({ e: 'e1', d: '2026-12-22' });
  });
  it('lets a database error reach the caller (the route logs it and carries on)', async () => {
    mockQuery.mockRejectedValue(new Error('down'));
    await expect(recordRoomOpen('e1')).rejects.toThrow('down');
  });
});

describe('setJobPosting', () => {
  const JD = '  Build and maintain Azure SQL tables and Power BI semantic models.  ';
  const row = { role: 'BI Developer', type: 'behavioral', jd_text: null, questions: null };

  it('saves the trimmed posting, writes its questions, scoped to the student', async () => {
    mockQuery.mockResolvedValueOnce([[row], 1]);
    mockJd.mockResolvedValue(['Tell me about an Azure SQL table you built.']);
    const r = await setJobPosting('e1', 'i1', JD);
    expect(r).toEqual({ questions: ['Tell me about an Azure SQL table you built.'], unchanged: false });
    expect(mockJd).toHaveBeenCalledWith(JD.trim(), 'BI Developer', 'behavioral', undefined);
    for (const [, o] of mockQuery.mock.calls) expect(o.replacements).toMatchObject({ e: 'e1', id: 'i1' });
    expect(String(mockQuery.mock.calls[2][0])).toContain('SET questions = CAST(:q AS JSONB)');
  });
  it('the same posting twice is a no-op: no write, no model call', async () => {
    mockQuery.mockResolvedValueOnce([[{ ...row, jd_text: JD.trim(), questions: ['Q?'] }], 1]);
    const r = await setJobPosting('e1', 'i1', JD);
    expect(r).toEqual({ questions: ['Q?'], unchanged: true });
    expect(mockQuery).toHaveBeenCalledTimes(1);
    expect(mockJd).not.toHaveBeenCalled();
  });
  it('a failed model call keeps the posting and returns no questions', async () => {
    mockQuery.mockResolvedValueOnce([[row], 1]);
    mockJd.mockResolvedValue(null);
    const r = await setJobPosting('e1', 'i1', JD);
    expect(r).toEqual({ questions: null, unchanged: false });
    expect(mockQuery).toHaveBeenCalledTimes(2); // read + save posting; no questions write
  });
  it('an interview that is not this student\'s is not found, and nothing is written', async () => {
    await expect(setJobPosting('e2', 'i1', JD)).rejects.toBeInstanceOf(PostingNotFoundError);
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });
});
