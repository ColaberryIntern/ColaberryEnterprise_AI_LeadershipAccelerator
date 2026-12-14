jest.mock('../../../../config/database', () => ({ sequelize: { query: jest.fn() } }));

import { runHandoff, type HandoffDeps } from '../handoffJob';
import type { Candidate, Handoff, HandoffStatus } from '../handoffStore';
import { MAX_ATTEMPTS, type RoomRecording } from '../handoffRules';

/**
 * WL9.4 job with every dependency faked. The fake store follows the same status rules as the SQL
 * (claim only from waiting under the attempt cap, sent only from posting), so the idempotency checks
 * here are about the job's decisions, not about a mock that always says yes.
 */
const SESSION: Candidate = { id: '824f12eb-2a63-4b67-a872-f3d175b550e2', title: 'Agent Skills', session_date: '2026-11-30', start_time: '18:30:00', end_time: '19:30:00' };
const AFTER = new Date('2026-12-01T03:00:00Z'); // 9 PM Central, 90 minutes after class
const VTT = 'WEBVTT\n\n1\n00:00:01.000 --> 00:00:03.000\nAli: Welcome in.\n\n2\n00:00:04.000 --> 00:00:06.000\nJackie: Thanks.\n';
const RECORDING: RoomRecording = {
  id: 8563379136, uuid: 'u-ep2', start_time: '2026-12-01T00:28:00Z', duration: 64, share_url: 'https://zoom.us/rec/share/ep2',
  recording_files: [
    { file_type: 'MP4', recording_type: 'shared_screen_with_speaker_view', download_url: 'https://zoom/v', file_size: 300e6 },
    { file_type: 'TRANSCRIPT', download_url: 'https://zoom/t' },
  ],
};

function fakeStore() {
  const rows = new Map<string, Handoff>();
  const row = (id: string) => rows.get(id)!;
  const set = (id: string, patch: Partial<Handoff>) => rows.set(id, { ...row(id), ...patch });
  const s = {
    rows,
    getHandoff: jest.fn(async (id: string) => rows.get(id) ?? null),
    candidates: jest.fn(async () => [SESSION].filter((c) => !rows.has(c.id) || row(c.id).status === 'waiting')),
    ensureRow: jest.fn(async (id: string) => { if (!rows.has(id)) rows.set(id, { session_id: id, recording_uuid: null, status: 'waiting', video_mode: null, attempts: 0, todo_id: null, comment_id: null, last_error: null, sent_at: null, updated_at: '' }); }),
    noteWaiting: jest.fn(async (id: string, reason: string) => { if (row(id).status === 'waiting') set(id, { last_error: reason }); }),
    claim: jest.fn(async (id: string, uuid: string) => {
      const r = row(id);
      if (r.status !== 'waiting' || r.attempts >= MAX_ATTEMPTS) return false;
      set(id, { status: 'posting', attempts: r.attempts + 1, recording_uuid: uuid });
      return true;
    }),
    setTodo: jest.fn(async (id: string, todoId: number) => set(id, { todo_id: String(todoId) })),
    markSent: jest.fn(async (id: string, commentId: number, mode: 'attached' | 'link') => { if (row(id).status === 'posting') set(id, { status: 'sent', comment_id: String(commentId), video_mode: mode, last_error: null }); }),
    markRetry: jest.fn(async (id: string, error: string) => { const r = row(id); if (r.status === 'posting') set(id, { status: (r.attempts >= MAX_ATTEMPTS ? 'failed' : 'waiting') as HandoffStatus, last_error: error }); }),
    markFailed: jest.fn(async (id: string, error: string) => { if (['waiting', 'posting'].includes(row(id).status)) set(id, { status: 'failed', last_error: error }); }),
    failStaleClaims: jest.fn(async () => 0),
  };
  return s;
}

function fakeBc() {
  return {
    liveTarget: jest.fn(() => ({ bucket: 49210714, list: 10496600129, assignee: 53082893, mentions: [47335940] })),
    findOrCreateTodo: jest.fn(async () => ({ id: 777, created: true })),
    findOrCreateTodoWith: jest.fn(async () => ({ id: 888, created: true })),
    contentAssignees: jest.fn(() => [53082893, 47335940]),
    personSgid: jest.fn(async (id: number) => `sg-${id}`),
    uploadText: jest.fn(async (name: string) => `att-${name}`),
    uploadStream: jest.fn(async () => 'att-video'),
    postComment: jest.fn(async () => 999),
  };
}

function deps(over: Partial<Record<string, unknown>> = {}) {
  const store = fakeStore();
  const bc = fakeBc();
  const d = {
    now: AFTER,
    isEnabled: () => true,
    listRecordings: jest.fn(async () => [RECORDING]),
    downloadTranscript: jest.fn(async () => VTT),
    openVideo: jest.fn(async () => new ReadableStream<Uint8Array>()),
    bc, store, ...over,
  };
  return { d: d as unknown as Partial<HandoffDeps>, store, bc };
}

beforeEach(() => { jest.spyOn(console, 'log').mockImplementation(() => undefined); jest.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => jest.restoreAllMocks());

describe('flag and timing', () => {
  it('does nothing at all while the flag is off', async () => {
    const { d, store } = deps({ isEnabled: () => false });
    expect(await runHandoff({}, d)).toEqual({ ran: false, outcomes: [] });
    expect(store.candidates).not.toHaveBeenCalled();
  });
  it('waits until 15 minutes after class, writing nothing', async () => {
    const { d, store, bc } = deps({ now: new Date('2026-12-01T01:40:00Z') });
    expect((await runHandoff({}, d)).outcomes).toEqual([{ session: SESSION.id, outcome: 'too_early' }]);
    expect(store.rows.size).toBe(0);
    expect(bc.postComment).not.toHaveBeenCalled();
  });
});

describe('happy path and idempotency', () => {
  it('posts one comment with the video and both transcripts, tagging the assignee and the mention', async () => {
    const { d, store, bc } = deps();
    const r = await runHandoff({}, d);
    expect(r.outcomes).toEqual([{ session: SESSION.id, outcome: 'sent', todoId: 777, commentId: 999, video: 'attached' }]);
    expect(bc.findOrCreateTodo).toHaveBeenCalledWith(expect.anything(), 'Weekly Live Ep Nov 30, 2026: class video and transcript', '2026-12-02');
    expect(bc.uploadText.mock.calls.map((c) => c[0])).toEqual(['weekly-live-2026-11-30-transcript.vtt', 'weekly-live-2026-11-30-transcript.txt']);
    const html = (bc.postComment.mock.calls[0] as unknown[])[2] as string;
    expect(html).toContain('sg-47335940');
    expect(html).toContain('sg-53082893');
    expect(html).toContain('2 speakers named');
    expect(store.rows.get(SESSION.id)).toMatchObject({ status: 'sent', comment_id: '999', video_mode: 'attached', attempts: 1, todo_id: '777' });
  });
  it('a second run posts nothing more', async () => {
    const { d, bc } = deps();
    await runHandoff({}, d);
    const again = await runHandoff({}, d);
    expect(again.outcomes).toEqual([]);
    expect(bc.postComment).toHaveBeenCalledTimes(1);
    expect(bc.findOrCreateTodo).toHaveBeenCalledTimes(1);
  });
  it('a retry reuses the stored to-do instead of looking it up again', async () => {
    const { d, store, bc } = deps();
    bc.uploadText.mockRejectedValueOnce(new Error('Basecamp 503'));
    expect((await runHandoff({}, d)).outcomes[0]).toMatchObject({ outcome: 'retry' });
    expect(store.rows.get(SESSION.id)).toMatchObject({ status: 'waiting', attempts: 1, todo_id: '777' });
    expect((await runHandoff({}, d)).outcomes[0]).toMatchObject({ outcome: 'sent' });
    expect(bc.findOrCreateTodo).toHaveBeenCalledTimes(1);
    expect(bc.postComment).toHaveBeenCalledTimes(1);
  });
});

/**
 * WL9.6. Before this, the video arrived the same night and the work order did not arrive at all:
 * Ep 1 and Ep 2 were written by hand and the Dec 7 class had none until someone noticed a day later.
 */
describe('the content work order', () => {
  it('creates it after the video post, assigned to both people, due a week after class', async () => {
    const { d, bc } = deps();
    await runHandoff({}, d);
    expect(bc.findOrCreateTodoWith).toHaveBeenCalledTimes(1);
    const arg = (bc.findOrCreateTodoWith.mock.calls[0] as unknown[])[1] as { title: string; due: string; description: string; assigneeIds: number[] };
    expect(arg.title).toBe('Weekly Live content Nov 30, 2026: long video, Shorts, quote cards and LinkedIn post');
    expect(arg.due).toBe('2026-12-07');
    expect(arg.assigneeIds).toEqual([53082893, 47335940]);
    expect(arg.description).toContain('Weekly Live Ep Nov 30, 2026: class video and transcript');
  });

  it('only after the video is sent, never before', async () => {
    const { d, bc } = deps();
    const order: string[] = [];
    bc.postComment.mockImplementation(async () => { order.push('comment'); return 999; });
    bc.findOrCreateTodoWith.mockImplementation(async () => { order.push('content'); return { id: 888, created: true }; });
    await runHandoff({}, d);
    expect(order).toEqual(['comment', 'content']);
  });

  it('a second sweep makes no second work order', async () => {
    const { d, bc } = deps();
    await runHandoff({}, d);
    await runHandoff({}, d);
    expect(bc.findOrCreateTodoWith).toHaveBeenCalledTimes(1);
  });

  /** The load-bearing one: a delivered video must never be recorded as failed over this. */
  it('a Basecamp failure on it leaves the handoff sent, so the video is not posted twice', async () => {
    const { d, store, bc } = deps();
    bc.findOrCreateTodoWith.mockRejectedValue(new Error('Basecamp 503'));
    const r = await runHandoff({}, d);
    expect(r.outcomes).toEqual([{ session: SESSION.id, outcome: 'sent', todoId: 777, commentId: 999, video: 'attached' }]);
    expect(store.rows.get(SESSION.id)).toMatchObject({ status: 'sent' });
    const again = await runHandoff({}, d);
    expect(again.outcomes).toEqual([]);
    expect(bc.postComment).toHaveBeenCalledTimes(1);
  });

  it('the production sandbox check creates nothing', async () => {
    const { d, bc } = deps();
    await runHandoff({ sandbox: { bucket: 1, todoId: 2 } }, d);
    expect(bc.findOrCreateTodoWith).not.toHaveBeenCalled();
  });

  it('a dry run creates nothing', async () => {
    const { d, bc } = deps();
    await runHandoff({ dry: true }, d);
    expect(bc.findOrCreateTodoWith).not.toHaveBeenCalled();
  });
});

describe('failure paths', () => {
  it('stops after 3 failed attempts before the comment, with the reason kept', async () => {
    const { d, store, bc } = deps();
    bc.personSgid.mockRejectedValue(new Error('Basecamp person 47335940 has no mention sgid'));
    for (let i = 0; i < 3; i++) await runHandoff({}, d);
    expect(store.rows.get(SESSION.id)).toMatchObject({ status: 'failed', attempts: 3 });
    expect(store.rows.get(SESSION.id)?.last_error).toContain('no mention sgid');
    expect((await runHandoff({}, d)).outcomes).toEqual([]);
    expect(bc.postComment).not.toHaveBeenCalled();
  });
  it('a failed comment POST is never retried, because the comment may exist', async () => {
    const { d, store, bc } = deps();
    bc.postComment.mockRejectedValueOnce(new Error('socket hang up'));
    expect((await runHandoff({}, d)).outcomes[0]).toMatchObject({ outcome: 'failed' });
    expect(store.rows.get(SESSION.id)?.status).toBe('failed');
    expect(store.rows.get(SESSION.id)?.last_error).toContain('Check the to-do before posting by hand');
    await runHandoff({}, d);
    expect(bc.postComment).toHaveBeenCalledTimes(1);
  });
  it('a failed video upload falls back to the Zoom link and still sends', async () => {
    const { d, store, bc } = deps();
    bc.uploadStream.mockRejectedValueOnce(new Error('timeout'));
    expect((await runHandoff({}, d)).outcomes[0]).toMatchObject({ outcome: 'sent', video: 'link' });
    expect((bc.postComment.mock.calls[0] as unknown[])[2]).toContain('href="https://zoom.us/rec/share/ep2"');
    expect(store.rows.get(SESSION.id)?.video_mode).toBe('link');
  });
  it('no recording yet: waits without spending an attempt; after 48 hours, fails', async () => {
    const { d, store } = deps({ listRecordings: jest.fn(async () => []) });
    expect((await runHandoff({}, d)).outcomes[0]).toMatchObject({ outcome: 'no_recording' });
    expect(store.rows.get(SESSION.id)).toMatchObject({ status: 'waiting', attempts: 0, last_error: 'Waiting for the Zoom recording.' });
    const late = { ...d, now: new Date('2026-12-03T03:00:00Z') };
    expect((await runHandoff({}, late)).outcomes[0]).toMatchObject({ outcome: 'gave_up' });
    expect(store.rows.get(SESSION.id)?.status).toBe('failed');
  });
  it('transcript not ready: waits, then after 6 hours posts the video alone', async () => {
    const noTranscript = { ...RECORDING, recording_files: RECORDING.recording_files!.filter((f) => f.file_type === 'MP4') };
    const { d, bc } = deps({ listRecordings: jest.fn(async () => [noTranscript]) });
    expect((await runHandoff({}, d)).outcomes[0]).toMatchObject({ outcome: 'waiting_for_transcript' });
    expect(bc.postComment).not.toHaveBeenCalled();
    const later = { ...d, now: new Date('2026-12-01T08:00:00Z') };
    expect((await runHandoff({}, later)).outcomes[0]).toMatchObject({ outcome: 'sent' });
    expect(bc.uploadText).not.toHaveBeenCalled();
    expect((bc.postComment.mock.calls[0] as unknown[])[2]).toContain('video only');
  });
});

describe('dry and sandbox runs write nothing', () => {
  it('dry: reports what it would post, no store writes, no Basecamp calls', async () => {
    const { d, store, bc } = deps({ isEnabled: () => false });
    const r = await runHandoff({ dry: true }, d);
    expect(r.outcomes[0]).toMatchObject({ outcome: 'would_post', transcript: true, video: '300 MB shared_screen_with_speaker_view' });
    expect(store.ensureRow).not.toHaveBeenCalled();
    expect(store.claim).not.toHaveBeenCalled();
    expect(bc.postComment).not.toHaveBeenCalled();
    expect(bc.findOrCreateTodo).not.toHaveBeenCalled();
  });
  it('sandbox: posts to the given to-do with nobody tagged, and records nothing', async () => {
    const { d, store, bc } = deps({ isEnabled: () => false });
    const r = await runHandoff({ sessionId: SESSION.id, sandbox: { bucket: 7463955, todoId: 4242 } }, d);
    expect(r.outcomes[0]).toMatchObject({ outcome: 'sent', todoId: 4242 });
    expect(bc.findOrCreateTodo).not.toHaveBeenCalled();
    expect(bc.personSgid).not.toHaveBeenCalled();
    expect(bc.postComment).toHaveBeenCalledWith(expect.objectContaining({ bucket: 7463955, mentions: [], assignee: null }), 4242, expect.any(String));
    expect(store.rows.size).toBe(0);
    expect(store.claim).not.toHaveBeenCalled();
  });
});
