/**
 * The Ali Task Agent closes a to-do only through the two-PDF close gate (Ali, 2026-12-04).
 * BC_CLOSE_RULE_OVERRIDE: exercises the close gate against a fake Basecamp; nothing real is closed.
 */
jest.mock('../../launchPmoOps', () => ({ bcGet: jest.fn(), bcGetAll: jest.fn(), bcPost: jest.fn(), updateTodo: jest.fn() }));

const { completeTodo } = require('../executor');

const pdf = (name) => `<bc-attachment content-type="application/pdf" filename="${name}" filesize="1000"></bc-attachment>`;

function fake(comments, completed = false) {
  const posts = [];
  const bcGet = async (p) => {
    if (/\/todos\/7\.json$/.test(p)) return { id: 7, completed, description: '', comments_count: comments.length, parent: { id: 900 } };
    if (/\/recordings\/7\/comments\.json$/.test(p)) return comments.map((content) => ({ content }));
    if (/\/todolists\/900\/todos\.json/.test(p)) return [];
    throw new Error(`unexpected GET ${p}`);
  };
  return { posts, bcGet, bcGetAll: bcGet, bcPost: async (p) => { posts.push(p); return {}; } };
}

describe('completeTodo (two-PDF close gate)', () => {
  it('refuses without two PDFs, posts no closure note, closes nothing', async () => {
    const f = fake(['<div>deliverable</div>']);
    const r = await completeTodo({ projectId: 1, todoId: 7, closureNote: 'closing', ...f });
    expect(r).toMatchObject({ ok: false, rule: 1 });
    expect(f.posts).toEqual([]);
  });

  it('closes when two distinct PDFs are on it, note first', async () => {
    const f = fake([pdf('v.pdf') + pdf('d.pdf')]);
    const r = await completeTodo({ projectId: 1, todoId: 7, closureNote: 'closing', ...f });
    expect(r).toEqual({ ok: true, already: false });
    expect(f.posts).toEqual(['/buckets/1/recordings/7/comments.json', '/buckets/1/todos/7/' + 'completion.json']);
  });

  it('already closed is a no-op success', async () => {
    const f = fake([], true);
    expect(await completeTodo({ projectId: 1, todoId: 7, ...f })).toEqual({ ok: true, already: true });
    expect(f.posts).toEqual([]);
  });

  it('dry run never reads or writes Basecamp', async () => {
    const f = fake([]);
    const r = await completeTodo({ projectId: 1, todoId: 7, dryRun: true, ...f });
    expect(r.dryRun).toBe(true);
    expect(f.posts).toEqual([]);
  });
});
