import { bcUploadAttachment } from '../../../ops/basecampClient';
import { contentTodoTitle } from '../../handoff/contentTodo';
import * as bc from '../../handoff/handoffBasecamp';
import { SHORT_ROLES, type PlannedShort, type Slot } from '../../shorts/shortMix';
import type { ContentPlan } from '../contentPlan';
import { contentFacts, deliverContentPlan } from '../contentDeliver';
import {
  MARKER_PREFIX,
  commentHtml,
  contentFingerprint,
  planMarker,
  REAL,
  sendContentPlan,
  slugFor,
  type ContentSendDeps,
} from '../contentSend';

const short = (slot: Slot, over: Partial<PlannedShort> = {}): PlannedShort => ({
  slot, role: SHORT_ROLES[slot], title: `${slot} title`, ending: 'come build with AI', usesClassTopic: slot === 'D', ...over,
});

const plan = (over: Partial<ContentPlan> = {}): ContentPlan => ({
  sessionId: 'abc-123',
  airDate: '2026-12-14',
  classTopic: 'Get Your Mondays Back',
  shorts: (['A', 'B', 'C', 'D'] as Slot[]).map((s) => short(s)),
  clips: [],
  // Required since the news rule landed: a plan carries the beats last week's roundup covered.
  priors: [],
  problems: [],
  toWrite: [],
  ready: true,
  builtAt: '2026-12-15T02:10:00.000Z',
  ...over,
});

const TARGET = { bucket: 49210714, list: 10496600129, assignee: 53082893, mentions: [47335940] };

interface Calls { order: string[]; uploaded: { name: string; type: string; bytes: number }[]; posted: string[] }

function deps(over: Partial<ContentSendDeps> = {}, comments: { id: number; content: string }[] = [], todoId: number | null = 55):
{ deps: ContentSendDeps; calls: Calls } {
  const calls: Calls = { order: [], uploaded: [], posted: [] };
  const base: ContentSendDeps = {
    pdf: async () => { calls.order.push('pdf'); return Buffer.from('%PDF-1.4 fake'); },
    target: () => TARGET,
    findTodoByTitle: async () => { calls.order.push('find'); return todoId; },
    listComments: async () => { calls.order.push('list'); return comments; },
    upload: async (name, bytes, type) => { calls.order.push(`upload:${name}`); calls.uploaded.push({ name, type, bytes: bytes.length }); return `sgid-${name}`; },
    postComment: async (_t, _id, html) => { calls.order.push('post'); calls.posted.push(html); return 900; },
  };
  return { deps: { ...base, ...over }, calls };
}

describe('contentFingerprint', () => {
  it('ignores builtAt, so re-rendering an unchanged plan is the same document', () => {
    expect(contentFingerprint(plan({ builtAt: '2026-12-15T02:10:00.000Z' })))
      .toBe(contentFingerprint(plan({ builtAt: '2027-01-01T00:00:00.000Z' })));
  });

  it('ignores ready, which is derived from problems and toWrite', () => {
    expect(contentFingerprint(plan({ ready: true }))).toBe(contentFingerprint(plan({ ready: false })));
  });

  it('changes when a title changes', () => {
    const revised = plan({ shorts: [short('A', { title: 'a better title' }), short('B'), short('C'), short('D')] });
    expect(contentFingerprint(revised)).not.toBe(contentFingerprint(plan()));
  });

  it('changes when what is owed changes', () => {
    expect(contentFingerprint(plan({ toWrite: ['A: a title'] }))).not.toBe(contentFingerprint(plan()));
  });

  it('changes when a problem is found or cleared', () => {
    expect(contentFingerprint(plan({ problems: ['C: no exciting story'] }))).not.toBe(contentFingerprint(plan()));
  });

  it('changes when the clips change', () => {
    const withClip = plan({ clips: [{ momentId: 'm1', kind: 'quote', startSeconds: 1, tapSeconds: 2, timecode: '0:01', tapTimecode: '0:02', slideIndex: null, slideTitle: null } as never] });
    expect(contentFingerprint(withClip)).not.toBe(contentFingerprint(plan()));
  });

  it('is a short stable hex string, not the whole plan', () => {
    expect(planMarker(plan())).toMatch(new RegExp(`^${MARKER_PREFIX} 2026-12-14 [0-9a-f]{12}$`));
  });

  it('names the file after the class, so two weeks never collide', () => {
    expect(slugFor(plan())).toBe('weekly-live-2026-12-14-content-plan');
    expect(slugFor(plan({ airDate: '2026-12-21' }))).toBe('weekly-live-2026-12-21-content-plan');
  });
});

describe('sendContentPlan: finding the to-do', () => {
  it('looks for the to-do the handoff creates, by its exact title', async () => {
    let asked = '';
    const d = deps({ findTodoByTitle: async (_t, title) => { asked = title; return 55; } });
    await sendContentPlan({ plan: plan(), html: '<html></html>' }, d.deps);
    expect(asked).toBe(contentTodoTitle('2026-12-14'));
  });

  it('stops rather than creating a second to-do when the handoff has not run', async () => {
    const d = deps({}, [], null);
    const out = await sendContentPlan({ plan: plan(), html: '<html></html>' }, d.deps);
    expect(out).toEqual({ posted: false, reason: 'no_content_todo', detail: contentTodoTitle('2026-12-14') });
    expect(d.calls.order).toEqual(['find']);
    expect(d.calls.uploaded).toHaveLength(0);
  });
});

describe('sendContentPlan: idempotency', () => {
  it('posts nothing the second time the same plan is delivered', async () => {
    const p = plan();
    const already = [{ id: 1, content: `<div>whatever</div><div><em>${planMarker(p)}</em></div>` }];
    const d = deps({}, already);
    const out = await sendContentPlan({ plan: p, html: '<html></html>' }, d.deps);
    expect(out).toEqual({ posted: false, reason: 'already_posted', detail: planMarker(p) });
    expect(d.calls.order).toEqual(['find', 'list']);
    expect(d.calls.uploaded).toHaveLength(0);
    expect(d.calls.posted).toHaveLength(0);
  });

  it('treats a plan that only differs by builtAt as already posted', async () => {
    const first = plan({ builtAt: '2026-12-15T02:10:00.000Z' });
    const rebuilt = plan({ builtAt: '2026-12-15T09:00:00.000Z' });
    const d = deps({}, [{ id: 1, content: planMarker(first) }]);
    const out = await sendContentPlan({ plan: rebuilt, html: '<html></html>' }, d.deps);
    expect(out.posted).toBe(false);
  });

  it('posts a revised plan as a new comment and says it is a revision', async () => {
    const first = plan();
    const revised = plan({ shorts: [short('A', { title: 'a better title' }), short('B'), short('C'), short('D')] });
    const d = deps({}, [{ id: 1, content: planMarker(first) }]);
    const out = await sendContentPlan({ plan: revised, html: '<html></html>' }, d.deps);
    expect(out).toMatchObject({ posted: true, todoId: 55, commentId: 900, revision: true });
    expect(d.calls.posted[0]).toContain('Revised plan.');
    expect(d.calls.posted[0]).toContain('This replaces the earlier plan');
  });

  it('does not call a first delivery a revision', async () => {
    const d = deps({}, [{ id: 1, content: 'Posting week for the next class' }]);
    const out = await sendContentPlan({ plan: plan(), html: '<html></html>' }, d.deps);
    expect(out).toMatchObject({ posted: true, revision: false });
    expect(d.calls.posted[0]).not.toContain('Revised plan.');
  });
});

describe('sendContentPlan: the failure path', () => {
  it('uploads both files before it writes the comment', async () => {
    const d = deps();
    await sendContentPlan({ plan: plan(), html: '<html></html>' }, d.deps);
    const post = d.calls.order.indexOf('post');
    const uploads = d.calls.order.filter((c) => c.startsWith('upload:'));
    expect(uploads).toHaveLength(2);
    for (const u of uploads) expect(d.calls.order.indexOf(u)).toBeLessThan(post);
  });

  it('writes no comment at all when an upload fails', async () => {
    const d = deps({ upload: async (name) => { if (name.endsWith('.html')) throw new Error('upload died'); return `sgid-${name}`; } });
    await expect(sendContentPlan({ plan: plan(), html: '<html></html>' }, d.deps)).rejects.toThrow('upload died');
    expect(d.calls.posted).toHaveLength(0);
  });

  it('writes no comment when the PDF render fails', async () => {
    const d = deps({ pdf: async () => { throw Object.assign(new Error('too slow'), { name: 'TimeoutError' }); } });
    await expect(sendContentPlan({ plan: plan(), html: '<html></html>' }, d.deps)).rejects.toThrow('too slow');
    expect(d.calls.uploaded).toHaveLength(0);
    expect(d.calls.posted).toHaveLength(0);
  });

  it('sends the PDF as bytes and the HTML as text, both named for the class', async () => {
    const d = deps();
    await sendContentPlan({ plan: plan(), html: '<html>hi</html>' }, d.deps);
    expect(d.calls.uploaded).toEqual([
      { name: 'weekly-live-2026-12-14-content-plan.pdf', type: 'application/pdf', bytes: 13 },
      { name: 'weekly-live-2026-12-14-content-plan.html', type: 'text/html', bytes: 15 },
    ]);
  });

  it('attaches both uploads to the comment and stamps the marker', async () => {
    const p = plan();
    const d = deps();
    await sendContentPlan({ plan: p, html: '<html></html>' }, d.deps);
    const html = d.calls.posted[0];
    expect(html).toContain('sgid="sgid-weekly-live-2026-12-14-content-plan.pdf"');
    expect(html).toContain('sgid="sgid-weekly-live-2026-12-14-content-plan.html"');
    expect(html).toContain(planMarker(p));
  });
});

describe('REAL: how it is actually wired', () => {
  it('uploads raw bytes, because a PDF through UTF-8 is a corrupt PDF', () => {
    // handoff's uploadText takes a string. Wiring it here would have shipped a broken attachment that
    // Basecamp accepts and no reader can open, which no injected-dependency test would ever notice.
    expect(REAL.upload).toBe(bcUploadAttachment);
    expect(REAL.upload).not.toBe(bc.uploadText);
  });

  it('finds the to-do and never creates one', () => {
    expect(REAL.findTodoByTitle).toBe(bc.findTodoByTitle);
    expect(Object.values(REAL)).not.toContain(bc.findOrCreateTodo);
    expect(Object.values(REAL)).not.toContain(bc.findOrCreateTodoWith);
  });

  it('posts to the Colaberry Live board the handoff uses', () => {
    expect(REAL.target).toBe(bc.liveTarget);
  });
});

describe('commentHtml', () => {
  it('leads with nothing outstanding when the plan is ready', () => {
    const html = commentHtml({ plan: plan(), attachments: [], marker: 'm', revision: false });
    expect(html).toContain('nothing is outstanding');
  });

  it('says how much is owed when something is', () => {
    const html = commentHtml({ plan: plan({ toWrite: ['A: a title', 'B: a title'], ready: false }), attachments: [], marker: 'm', revision: false });
    expect(html).toContain('2 things still to write');
    expect(html).toContain('left blank rather than invented');
  });

  it('warns not to shoot a piece whose problem is open', () => {
    const html = commentHtml({ plan: plan({ problems: ['C: no exciting story'], ready: false }), attachments: [], marker: 'm', revision: false });
    expect(html).toContain('Do not shoot a piece whose problem is still open');
  });

  it('escapes the class topic', () => {
    const html = commentHtml({ plan: plan({ classTopic: '<b>x</b> & y' }), attachments: [], marker: 'm', revision: false });
    expect(html).toContain('&lt;b&gt;x&lt;/b&gt; &amp; y');
  });
});

describe('contentFacts', () => {
  it('falls back to the class date when the episode is not numbered', () => {
    expect(contentFacts({ plan: plan() }).episodeLabel).toBe('Dec 14, 2026');
  });

  it('falls back to the plan topic when no class title is given', () => {
    expect(contentFacts({ plan: plan() }).classTitle).toBe('Get Your Mondays Back');
  });

  it('puts the pieces a week after the class, matching the to-do', () => {
    expect(contentFacts({ plan: plan() }).dueLabel).toBe('Mon, Dec 21, 2026');
  });

  it('names Piyush and Sohail by default, rather than leaving the reader implied', () => {
    expect(contentFacts({ plan: plan() }).forWhom).toBe('Piyush and Sohail');
  });

  it('takes the words it is given, and ignores blank ones', () => {
    const f = contentFacts({ plan: plan(), episodeLabel: 'Ep 4', classTitle: '  ', forWhom: 'Piyush' });
    expect(f).toMatchObject({ episodeLabel: 'Ep 4', classTitle: 'Get Your Mondays Back', forWhom: 'Piyush' });
  });
});

describe('deliverContentPlan', () => {
  it('renders the document and returns it even when nothing was posted', async () => {
    const d = deps({}, [], null);
    const out = await deliverContentPlan({ plan: plan(), episodeLabel: 'Ep 4' }, d.deps);
    expect(out.outcome.posted).toBe(false);
    expect(out.html).toContain('Ep 4');
    expect(out.html.startsWith('<!doctype html>')).toBe(true);
  });

  it('sends the same html it returns', async () => {
    const d = deps();
    const out = await deliverContentPlan({ plan: plan() }, d.deps);
    expect(out.outcome.posted).toBe(true);
    expect(d.calls.uploaded[1].bytes).toBe(Buffer.byteLength(out.html, 'utf8'));
  });
});
