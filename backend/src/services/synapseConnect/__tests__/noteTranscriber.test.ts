const logs: Array<Record<string, unknown>> = [];
jest.mock('../connectLog', () => ({ logConnect: (e: Record<string, unknown>) => { logs.push(e); } }));
const emitted: Array<Record<string, unknown>> = [];
jest.mock('../../aiEventService', () => ({ emitAiEvent: async (row: Record<string, unknown>) => { emitted.push(row); } }));

import { TranscribeError } from '../../hire/hireVideoTranscribe';
import {
  DEFAULT_USD_PER_MINUTE, MAX_TYPED_NOTE, RESERVE_MINUTES, VOICE_WORKFLOW_ID, defaultNoteDeps, transcribeNote, transcriptionCostUsd, typedNote, usdPerMinute,
  type NoteTranscriberDeps,
} from '../noteTranscriber';

/** SC5.3. Invented speech only (public repo). */

type Row = Parameters<NoteTranscriberDeps['recordCost']>[0];
function deps(over: Partial<NoteTranscriberDeps> = {}) {
  const rows: Row[] = [];
  let calls = 0;
  const inner = over.transcribe ?? (async () => ({ text: 'Met Priya Raman at the expo. Wants a pilot in March.', duration: 30 }));
  const d: NoteTranscriberDeps = {
    spentToday: async () => 0, capUsd: 10, rate: DEFAULT_USD_PER_MINUTE, now: () => 1000,
    recordCost: async (r) => { rows.push(r); },
    ...over,
    transcribe: async (p) => { calls += 1; return inner(p); },
  };
  return { d, rows, calls: () => calls };
}

beforeEach(() => { logs.length = 0; emitted.length = 0; });

describe('transcribeNote', () => {
  it('transcript ok: editable text, one cost row at minutes x rate', async () => {
    const { d, rows, calls } = deps();
    const r = await transcribeNote('/a/note.webm', 'cid', d);
    expect(r).toEqual({ kind: 'transcript', text: 'Met Priya Raman at the expo. Wants a pilot in March.', seconds: 30, editable: true });
    expect(calls()).toBe(1);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ outcome: 'success', costUsd: 0.003, seconds: 30, errorClass: null, correlationId: 'cid' });
    expect(logs.find((l) => l.event === 'synapse_connect_note_transcribed')).toMatchObject({ outcome: 'success', context: { seconds: 30, chars: 52 } });
    expect(JSON.stringify(logs)).not.toContain('Priya');
  });

  it('transcription fails: the audio is kept, a text box with the reason, one failure row at no cost', async () => {
    const { d, rows } = deps({ transcribe: async () => { throw new TranscribeError('Transcription failed (503)', 'UpstreamUnavailable'); } });
    const r = await transcribeNote('/a/note.webm', 'cid', d);
    expect(r).toEqual({ kind: 'text_box', reason: 'transcription_failed', audioKept: true });
    expect(rows).toEqual([expect.objectContaining({ outcome: 'failure', costUsd: 0, errorClass: 'UpstreamUnavailable' })]);
  });

  it('an unexpected throw is classified, still one row', async () => {
    const { d, rows } = deps({ transcribe: async () => { throw Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }); } });
    const r = await transcribeNote('/a/note.webm', 'cid', d);
    expect(r.kind).toBe('text_box');
    expect(rows).toHaveLength(1);
    expect(typeof rows[0].errorClass).toBe('string');
  });

  it('cap reached: a text box instead of a call, no cost row', async () => {
    const { d, rows, calls } = deps({ spentToday: async () => 9.99 });
    const r = await transcribeNote('/a/note.webm', 'cid', d);
    expect(r).toEqual({ kind: 'text_box', reason: 'daily_cap', audioKept: true });
    expect(calls()).toBe(0);
    expect(rows).toHaveLength(0);
    expect(logs.some((l) => l.event === 'synapse_connect_daily_cap_reached')).toBe(true);
  });

  it('the reservation is RESERVE_MINUTES at the rate: just under the cap still calls, at it does not', async () => {
    const reserve = transcriptionCostUsd(RESERVE_MINUTES * 60, DEFAULT_USD_PER_MINUTE);
    expect(reserve).toBe(0.06);
    expect((await transcribeNote('/a', 'c', deps({ spentToday: async () => 10 - reserve - 0.0001 }).d)).kind).toBe('transcript');
    expect((await transcribeNote('/a', 'c', deps({ spentToday: async () => 10 - reserve + 0.0001 }).d)).kind).toBe('text_box');
  });

  it('spend cannot be read: fail closed, no call', async () => {
    const { d, calls } = deps({ spentToday: async () => { throw new Error('db down'); } });
    expect(await transcribeNote('/a', 'c', d)).toMatchObject({ reason: 'spend_unknown' });
    expect(calls()).toBe(0);
  });

  it('an empty transcript is billed once and gives a text box', async () => {
    const { d, rows } = deps({ transcribe: async () => ({ text: '   ', duration: 4 }) });
    expect(await transcribeNote('/a', 'c', d)).toMatchObject({ kind: 'text_box', reason: 'empty_transcript' });
    expect(rows).toEqual([expect.objectContaining({ outcome: 'success', costUsd: 0.0004 })]);
  });

  it('the same note twice: the same result and one row each time', async () => {
    const one = deps(); const two = deps();
    expect(await transcribeNote('/a', 'c', two.d)).toEqual(await transcribeNote('/a', 'c', one.d));
    expect(one.rows).toHaveLength(1); expect(two.rows).toHaveLength(1);
  });
});

describe('cost and typed note (pure)', () => {
  it('costs by the second and ignores bad durations', () => {
    expect(transcriptionCostUsd(60)).toBe(0.006);
    expect(transcriptionCostUsd(90, 0.01)).toBe(0.015);
    expect(transcriptionCostUsd(-5)).toBe(0);
    expect(transcriptionCostUsd(NaN)).toBe(0);
  });
  it('rate from the env, else the published default', () => {
    expect(usdPerMinute('0.004')).toBe(0.004);
    expect(usdPerMinute('')).toBe(DEFAULT_USD_PER_MINUTE);
    expect(usdPerMinute('-1')).toBe(DEFAULT_USD_PER_MINUTE);
    expect(usdPerMinute('abc')).toBe(DEFAULT_USD_PER_MINUTE);
  });
  it('typed note tidied, capped, empty is none', () => {
    expect(typedNote('  Follow up   on\r\n\r\n\r\n\r\nthe pilot ')).toBe('Follow up on\n\nthe pilot');
    expect(typedNote('   ')).toBeNull();
    expect(typedNote(undefined)).toBeNull();
    expect(typedNote('x'.repeat(MAX_TYPED_NOTE + 10))).toHaveLength(MAX_TYPED_NOTE);
  });
});

describe('defaultNoteDeps (production wiring)', () => {
  it('writes the cost row to ai_events under synapse_connect_voice', async () => {
    await defaultNoteDeps().recordCost({ outcome: 'success', costUsd: 0.003, seconds: 30, durationMs: 1200, errorClass: null, correlationId: 'cid-9' });
    expect(emitted).toHaveLength(1);
    expect(emitted[0]).toMatchObject({ event_type: 'transcription', outcome: 'success', workflow_id: VOICE_WORKFLOW_ID, trace_id: 'cid-9', cost_usd: 0.003, duration_ms: 1200, metadata: { audio_seconds: 30 } });
    expect(VOICE_WORKFLOW_ID.startsWith('synapse_connect')).toBe(true);
  });
});
