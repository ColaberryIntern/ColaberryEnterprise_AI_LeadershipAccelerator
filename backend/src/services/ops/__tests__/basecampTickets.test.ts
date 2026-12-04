/**
 * BT1.1: the gate every backend service must go through to create or close a Basecamp to-do.
 * Rules ported from ~/.claude/hooks/bc-close.js: >= 2 distinct PDFs, none twice on a to-do, none > 3 times on a list.
 */
const mockGet = jest.fn();
const mockGetAll = jest.fn();
const mockPost = jest.fn();
const mockUpload = jest.fn();
jest.mock('../basecampClient', () => ({
  bcGet: (...a: unknown[]) => mockGet(...a),
  bcGetAll: (...a: unknown[]) => mockGetAll(...a),
  bcPost: (...a: unknown[]) => mockPost(...a),
  bcUploadAttachment: (...a: unknown[]) => mockUpload(...a),
}));

import {
  attachPdfs, closeTicket, createTicket, extractPdfAttachments, missingSections, pdfIdentity, renderTicketBody, TicketBody,
} from '../basecampTickets';

const P = '49670056';
const LIST = 101;
const att = (name: string, size = 1000) =>
  `<bc-attachment sgid="x" content-type="application/pdf" filename="${name}" filesize="${size}" url="https://bc/blobs/11111111-2222-3333-4444-555555555555/x"></bc-attachment>`;
const body: TicketBody = {
  what: 'Draft the proposal', why: 'Ali sends it', inputs: ['[Client page](https://enterprise.colaberry.ai/admin/enterprise-clients/1)'],
  doneWhen: ['A proposal is on the list'], howCloses: 'Two PDFs, then the gate closes it.',
};

/** A fake Basecamp: to-dos by id with their comments' HTML; `onList` = ids on LIST (open + completed). */
function fake(todos: Record<number, { completed?: boolean; description?: string; comments: string[] }>) {
  mockGet.mockImplementation(async (u: string) => {
    const id = Number(u.match(/todos\/(\d+)\.json/)![1]);
    const t = todos[id];
    return { id, completed: !!t.completed, description: t.description || '', comments_count: t.comments.length, parent: { id: LIST } };
  });
  mockGetAll.mockImplementation(async (u: string) => {
    if (u.includes('/comments.json')) return todos[Number(u.match(/recordings\/(\d+)\//)![1])].comments.map((content) => ({ content }));
    const done = u.includes('completed=true');
    return Object.entries(todos)
      .filter(([, t]) => !!t.completed === done)
      .map(([id, t]) => ({ id: Number(id), completed: !!t.completed, description: t.description || '', comments_count: t.comments.length }));
  });
}

beforeEach(() => {
  jest.resetAllMocks();
  mockPost.mockResolvedValue({ id: 7 });
});

const closes = () => mockPost.mock.calls.filter(([u]) => String(u).includes('/completion'));

describe('createTicket', () => {
  it('posts a to-do whose description carries every section, links included', async () => {
    expect(await createTicket({ project: P, listId: '101', title: 'AI: Draft', body, assigneeIds: [1], dueOn: '2026-12-08' })).toEqual({ ok: true, id: 7 });
    const [url, payload] = mockPost.mock.calls[0];
    expect(url).toBe(`/buckets/${P}/todolists/101/todos.json`);
    for (const h of ['What', 'Why', 'Inputs', 'Done when', 'How this closes']) expect(payload.description).toContain(h);
    expect(payload.description).toContain('<a href="https://enterprise.colaberry.ai/admin/enterprise-clients/1">Client page</a>');
    expect(payload).toMatchObject({ content: 'AI: Draft', assignee_ids: [1], due_on: '2026-12-08', notify: false });
  });

  it('refuses a bare to-do, names what is missing, and posts nothing', async () => {
    const r = await createTicket({ project: P, listId: '101', title: '', body: { ...body, why: ' ', doneWhen: [''] }, assigneeIds: [], dueOn: '2026-12-08' });
    expect(r).toEqual({ ok: false, reason: 'missing_sections', missing: ['Title', 'Why', 'Done when'] });
    expect(mockPost).not.toHaveBeenCalled();
  });

  it('escapes hostile text and only turns https markdown into links', () => {
    const h = renderTicketBody({ ...body, what: '<script>x</script> [bad](javascript:alert(1))' });
    expect(h).not.toContain('<script>');
    expect(h).not.toContain('href="javascript');
    expect(missingSections(body)).toEqual([]);
  });
});

describe('PDF identity (same as the Claude hook)', () => {
  it('reads PDFs out of rich text and identifies them by name and size', () => {
    const p = extractPdfAttachments(att('A.pdf', 10) + '<bc-attachment content-type="image/png" filename="x.png"></bc-attachment>');
    expect(p).toHaveLength(1);
    expect(pdfIdentity(p[0])).toBe('a.pdf:10');
    expect(pdfIdentity({ filename: '', filesize: 0, blob: 'b' })).toBe('blob:b');
    expect(pdfIdentity({ filename: '', filesize: 0, blob: '' })).toBeNull();
  });
});

describe('attachPdfs', () => {
  const files = [
    { name: 'mx-form-visual.pdf', bytes: Buffer.from('v'), caption: 'Visual' },
    { name: 'mx-form-document.pdf', bytes: Buffer.from('d'), caption: 'Document' },
  ];

  it('uploads each PDF and posts one comment embedding both', async () => {
    fake({ 5: { comments: [] } });
    mockUpload.mockResolvedValueOnce('S1').mockResolvedValueOnce('S2');
    expect(await attachPdfs(P, 5, files)).toEqual({ attached: ['mx-form-visual.pdf', 'mx-form-document.pdf'], skipped: [], commentId: 7 });
    const [url, { content }] = mockPost.mock.calls[0];
    expect(url).toBe(`/buckets/${P}/recordings/5/comments.json`);
    expect(content).toContain('sgid="S1"');
    expect(content).toContain('sgid="S2"');
  });

  it('a retry after a partial upload attaches only what is missing; a full retry posts nothing', async () => {
    fake({ 5: { comments: [att('MX-form-visual.pdf')] } });
    mockUpload.mockResolvedValue('S2');
    expect(await attachPdfs(P, 5, files)).toEqual({ attached: ['mx-form-document.pdf'], skipped: ['mx-form-visual.pdf'], commentId: 7 });
    expect(mockUpload).toHaveBeenCalledTimes(1);
    jest.clearAllMocks();
    fake({ 5: { comments: [att('mx-form-visual.pdf'), att('mx-form-document.pdf')] } });
    expect((await attachPdfs(P, 5, files)).attached).toEqual([]);
    expect(mockPost).not.toHaveBeenCalled();
  });

  it('an upload failure throws and posts no comment', async () => {
    fake({ 5: { comments: [] } });
    mockUpload.mockRejectedValue(new Error('BC POST -> 503'));
    await expect(attachPdfs(P, 5, files)).rejects.toThrow('503');
    expect(mockPost).not.toHaveBeenCalled();
  });
});

describe('closeTicket', () => {
  it('closes a to-do with two different PDFs', async () => {
    fake({ 5: { comments: [att('a.pdf'), att('b.pdf')] } });
    expect(await closeTicket(P, 5)).toEqual({ ok: true, already: false });
    expect(closes()).toEqual([[`/buckets/${P}/todos/5/completion.json`, {}]]);
  });

  it('rule 1: zero or one PDF is refused and nothing closes', async () => {
    for (const comments of [[], [att('a.pdf')]]) {
      fake({ 5: { comments } });
      const r = await closeTicket(P, 5);
      expect(r).toMatchObject({ ok: false, rule: 1 });
    }
    expect(closes()).toHaveLength(0);
  });

  it('rule 2: the same PDF twice on one to-do is refused', async () => {
    fake({ 5: { comments: [att('a.pdf'), att('A.pdf')] } });
    expect(await closeTicket(P, 5)).toMatchObject({ ok: false, rule: 2 });
    expect(closes()).toHaveLength(0);
  });

  it('rule 3 boundary: a PDF used 3 times on the list passes, a 4th use is refused', async () => {
    fake({ 5: { comments: [att('shared.pdf'), att('b.pdf')] }, 6: { completed: true, comments: [att('shared.pdf')] }, 7: { comments: [att('shared.pdf')] } });
    expect(await closeTicket(P, 5)).toEqual({ ok: true, already: false });
    jest.clearAllMocks();
    fake({ 5: { comments: [att('shared.pdf'), att('b.pdf')] }, 6: { completed: true, comments: [att('shared.pdf')] }, 7: { comments: [att('shared.pdf')] }, 8: { description: att('shared.pdf'), comments: [] } });
    const r = await closeTicket(P, 5);
    expect(r).toMatchObject({ ok: false, rule: 3 });
    expect(closes()).toHaveLength(0);
  });

  it('a same-name PDF of a different size is a different artifact', async () => {
    fake({ 5: { comments: [att('v.pdf', 10), att('v.pdf', 20)] } });
    expect(await closeTicket(P, 5)).toEqual({ ok: true, already: false });
  });

  it('idempotent: an already closed to-do is a success with no second completion', async () => {
    fake({ 5: { completed: true, comments: [] } });
    expect(await closeTicket(P, 5)).toEqual({ ok: true, already: true });
    expect(closes()).toHaveLength(0);
  });

  it('a Basecamp error while counting throws and nothing closes', async () => {
    fake({ 5: { comments: [att('a.pdf'), att('b.pdf')] } });
    mockGetAll.mockRejectedValueOnce(new Error('BC GET -> 500'));
    await expect(closeTicket(P, 5)).rejects.toThrow('500');
    expect(closes()).toHaveLength(0);
  });
});
