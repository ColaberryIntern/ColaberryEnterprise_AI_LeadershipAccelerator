/**
 * The JS twin of the close gate (scripts/lib/bcCloseGate.js, used by host scripts and skill scripts) must give exactly
 * the verdicts of basecampTickets.closeTicket. Same fake Basecamp, every rule, both gates: any drift fails here.
 * BC_CLOSE_RULE_OVERRIDE: this test exercises the close gate itself against a fake Basecamp; nothing real is closed.
 */
jest.mock('../basecampClient', () => ({ bcGet: jest.fn(), bcGetAll: jest.fn(), bcPost: jest.fn(), bcUploadAttachment: jest.fn() }));

import path from 'path';
import { closeTicket } from '../basecampTickets';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const js = require(path.resolve(__dirname, '../../../../../scripts/lib/bcCloseGate.js'));

const P = '49670056';
const pdf = (name: string, size = 1000, blob = '') =>
  `<bc-attachment content-type="application/pdf" filename="${name}" filesize="${size}"${blob ? ` url="https://x/blobs/${blob}/f"` : ''}></bc-attachment>`;

interface Todo { id: number; completed?: boolean; description?: string; comments: string[]; parent?: number | null }

/** A fake Basecamp over a list of to-dos; records every write. */
function fake(todos: Todo[]) {
  const posts: string[] = [];
  const byId = new Map(todos.map((t) => [t.id, t]));
  const shape = (t: Todo) => ({ id: t.id, completed: !!t.completed, description: t.description || '', comments_count: t.comments.length, ...(t.parent === null ? {} : { parent: { id: t.parent ?? 900 } }) });
  const get = async (p: string): Promise<any> => {
    let m = p.match(/\/todos\/(\d+)\.json$/);
    if (m) return shape(byId.get(Number(m[1]))!);
    m = p.match(/\/recordings\/(\d+)\/comments\.json$/);
    if (m) return byId.get(Number(m[1]))!.comments.map((content) => ({ content }));
    m = p.match(/\/todolists\/\d+\/todos\.json(\?completed=true)?$/);
    if (m) return todos.filter((t) => !!t.completed === !!m![1]).map(shape);
    throw new Error(`unexpected GET ${p}`);
  };
  return { posts, api: { get, getAll: get, post: async (p: string) => { posts.push(p); return null; } } };
}

const CASES: [string, Todo[], number][] = [
  ['no PDFs (rule 1)', [{ id: 1, comments: ['<div>done</div>'] }], 1],
  ['two distinct PDFs closes', [{ id: 1, comments: [pdf('a-visual.pdf') + pdf('a-document.pdf')] }], 1],
  ['one PDF twice on the to-do (rule 2)', [{ id: 1, comments: [pdf('a.pdf'), pdf('A.pdf'), pdf('b.pdf')] }], 1],
  ['two attachments, one distinct PDF (rule 1)', [{ id: 1, description: pdf('a.pdf', 0, '0b6c2f0e-1d2a-4c3b-9e8f-123456789abc'), comments: [pdf('c.pdf', 0, '0b6c2f0e-1d2a-4c3b-9e8f-123456789abc')] }], 1],
  ['unidentifiable attachment', [{ id: 1, comments: [pdf('', 0) + pdf('b.pdf')] }], 1],
  ['already closed', [{ id: 1, completed: true, comments: [] }], 1],
  ['no list (rule 3 cannot be checked)', [{ id: 1, parent: null, comments: [pdf('a.pdf') + pdf('b.pdf')] }], 1],
  ['a PDF used 4 times across the list (rule 3)', [
    { id: 1, comments: [pdf('shared.pdf') + pdf('own.pdf')] },
    { id: 2, completed: true, comments: [pdf('shared.pdf')] },
    { id: 3, completed: true, comments: [pdf('shared.pdf')] },
    { id: 4, comments: [pdf('shared.pdf')] },
  ], 1],
  ['a PDF used 3 times across the list is fine', [
    { id: 1, comments: [pdf('shared.pdf') + pdf('own.pdf')] },
    { id: 2, completed: true, comments: [pdf('shared.pdf')] },
    { id: 3, comments: [pdf('shared.pdf')] },
  ], 1],
];

it.each(CASES)('%s: the TS gate and the JS twin agree, verdict and writes', async (_name, todos, id) => {
  const a = fake(todos);
  const b = fake(todos);
  const ts = await closeTicket(P, id, a.api);
  const jsv = await js.closeWithGate(b.api, P, id);
  expect(jsv).toEqual(ts);
  expect(b.posts).toEqual(a.posts);
});

it('the cases cover every verdict the gate can give', async () => {
  const seen = new Set<string>();
  for (const [, todos, id] of CASES) {
    const r = await closeTicket(P, id, fake(todos).api);
    seen.add(r.ok ? (r.already ? 'already' : 'closed') : String(r.rule));
  }
  expect([...seen].sort()).toEqual(['1', '2', '3', 'already', 'closed', 'no_list', 'unidentified']);
});

it('only a passing verdict writes, and the write is the completion', async () => {
  const ok = fake(CASES[1][1]);
  await js.closeWithGate(ok.api, P, 1);
  expect(ok.posts).toEqual([`/buckets/${P}/todos/1/` + 'completion.json']);
  const no = fake(CASES[0][1]);
  expect((await js.checkClose(no.api, P, 1)).ok).toBe(false);
  await js.closeWithGate(no.api, P, 1);
  expect(no.posts).toEqual([]);
});
