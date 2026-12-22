/**
 * BE3.1 ideas inbox: capture, dismiss, voice ok, voice failure and retry, the daily cap, and
 * duplicate capture within 1 s. All stores are in-memory fakes; no network, no database.
 */
import { randomUUID } from 'crypto';
import { TranscribeError } from '../../hire/hireVideoTranscribe';
import {
  IdeaError, MAX_ATTEMPTS, captureText, captureVoice, dismissIdea, listIdeas, retryTranscription, suggestableIdeas, titleOf,
} from '../ideasInbox';
import { TRANSCRIBE_USD_PER_MINUTE, transcribeCostUsd } from '../aiUsage';
import { BRAND, OTHER_BRAND, harness, program } from './fixtures/ideaFakes';

const ALI = { adminId: 'a1', email: 'ali@example.test' };
const voice = (capture_id?: string) => ({ bytes: Buffer.from('fake-audio'), ext: '.webm', capture_id: capture_id ?? null });

beforeEach(() => jest.spyOn(console, 'log').mockImplementation(() => undefined));
afterEach(() => jest.restoreAllMocks());

describe('typed capture', () => {
  it('saves a new idea that the next list shows, with the first line as its title', async () => {
    const h = harness();
    const out = await captureText(program(), ALI, { text: '  Most pilots stall at the hand-off\nmore detail  ', pillar: 'teardown' }, h.deps);
    expect(out.already).toBe(false);
    expect(out.idea).toMatchObject({ title: 'Most pilots stall at the hand-off', source: 'typed', state: 'new', pillar: 'teardown', transcription: null });
    expect((await listIdeas(BRAND, h.deps)).map((i) => i.id)).toEqual([out.idea.id]);
  });

  it('refuses empty text and never writes a row', async () => {
    const h = harness();
    await expect(captureText(program(), ALI, { text: '   ' }, h.deps)).rejects.toMatchObject({ status: 400, errorClass: 'ValidationError' });
    expect(h.ideas.rows).toHaveLength(0);
  });

  it('keeps brands apart', async () => {
    const h = harness();
    await captureText(program(5, OTHER_BRAND), ALI, { text: 'other brand idea' }, h.deps);
    expect(await listIdeas(BRAND, h.deps)).toEqual([]);
  });

  it('trims a very long first line to 120 characters', () => {
    expect(titleOf('x'.repeat(500))).toHaveLength(120);
    expect(titleOf('x'.repeat(500)).endsWith('...')).toBe(true);
  });
});

describe('duplicate capture within 1 s', () => {
  it('two simultaneous taps with the same capture_id make one idea', async () => {
    const h = harness();
    const id = randomUUID();
    const [a, b] = await Promise.all([
      captureText(program(), ALI, { text: 'one idea', capture_id: id }, h.deps),
      captureText(program(), ALI, { text: 'one idea', capture_id: id }, h.deps),
    ]);
    expect(h.ideas.rows).toHaveLength(1);
    expect([a.already, b.already].sort()).toEqual([false, true]);
    expect(a.idea.id).toBe(b.idea.id);
  });

  it('the same text with no capture_id inside the window is one idea; after the window it is a new one', async () => {
    const h = harness();
    await captureText(program(), ALI, { text: 'same words' }, h.deps);
    h.setNow(new Date('2026-12-11T18:00:00.900Z'));
    expect((await captureText(program(), ALI, { text: 'same words' }, h.deps)).already).toBe(true);
    h.setNow(new Date('2026-12-11T18:00:30.000Z'));
    expect((await captureText(program(), ALI, { text: 'same words' }, h.deps)).already).toBe(false);
    expect(h.ideas.rows).toHaveLength(2);
  });

  it('a repeated voice upload with the same capture_id transcribes once', async () => {
    const h = harness();
    const id = randomUUID();
    await Promise.all([captureVoice(program(), ALI, voice(id), h.deps), captureVoice(program(), ALI, voice(id), h.deps)]);
    expect(h.ideas.rows).toHaveLength(1);
    expect(h.calls).toHaveLength(1);
  });
});

describe('dismiss', () => {
  it('a dismissed idea is never listed or suggested again, and dismissing twice is a no-op', async () => {
    const h = harness();
    const keep = await captureText(program(), ALI, { text: 'keep me' }, h.deps);
    const drop = await captureText(program(), ALI, { text: 'drop me' }, h.deps);
    const first = await dismissIdea(program(), drop.idea.id, h.deps);
    const second = await dismissIdea(program(), drop.idea.id, h.deps);
    expect([first.already, second.already]).toEqual([false, true]);
    expect((await listIdeas(BRAND, h.deps)).map((i) => i.id)).toEqual([keep.idea.id]);
    expect((await suggestableIdeas(BRAND, h.deps)).map((i) => i.id)).toEqual([keep.idea.id]);
  });

  it('dismissing a voice note removes its audio', async () => {
    const h = harness(async () => { throw new TranscribeError('down', 'UpstreamUnavailable'); });
    const v = await captureVoice(program(), ALI, voice(), h.deps);
    expect(h.audio.files.size).toBe(1);
    await dismissIdea(program(), v.idea.id, h.deps);
    expect(h.audio.files.size).toBe(0);
  });

  it('an unknown idea is 404', async () => {
    const h = harness();
    await expect(dismissIdea(program(), randomUUID(), h.deps)).rejects.toMatchObject({ status: 404, errorClass: 'NoSuchIdea' });
  });
});

describe('voice', () => {
  it('a voice note becomes the transcript, the audio is removed, and the spend is recorded', async () => {
    const h = harness();
    const out = await captureVoice(program(), ALI, voice(), h.deps);
    expect(out.idea).toMatchObject({ title: 'Split the intake form first', body: 'Split the intake form first', source: 'voice', state: 'new' });
    expect(out.idea.transcription).toMatchObject({ status: 'done', error_class: null, attempts: 1 });
    expect(h.audio.files.size).toBe(0);
    expect([...h.usage.spend.values()].reduce((a, b) => a + b, 0)).toBeCloseTo(transcribeCostUsd(30), 6);
    expect(transcribeCostUsd(60)).toBeCloseTo(TRANSCRIBE_USD_PER_MINUTE, 6);
  });

  it('a note dismissed while it is being transcribed stays dismissed, and its audio key is not restored', async () => {
    let h: ReturnType<typeof harness>;
    h = harness(async () => {
      await dismissIdea(program(), h.ideas.rows[0].id, h.deps); // Ali dismisses it mid-transcription
      return { text: 'late transcript', duration: 10 };
    });
    const out = await captureVoice(program(), ALI, voice(), h.deps);
    expect(out.idea.state).toBe('dismissed');
    expect(h.ideas.rows[0].meta.state).toBe('dismissed');
    expect(h.ideas.rows[0].meta.audio_key).toBeNull();
    expect(await listIdeas(BRAND, h.deps)).toEqual([]);
  });

  it('a note dismissed during a FAILED transcription stays dismissed with no audio key', async () => {
    let h: ReturnType<typeof harness>;
    h = harness(async () => {
      await dismissIdea(program(), h.ideas.rows[0].id, h.deps);
      throw new TranscribeError('rate', 'RateLimitError');
    });
    const out = await captureVoice(program(), ALI, voice(), h.deps);
    expect(out.idea.state).toBe('dismissed');
    expect(h.ideas.rows[0].meta.audio_key).toBeNull(); // the file was removed by the dismiss; no key may point at it
  });

  it('a failed transcription is visible with its error class, keeps the audio, and retry fixes it', async () => {
    let fail = true;
    const h = harness(async () => { if (fail) throw new TranscribeError('rate', 'RateLimitError'); return { text: 'second try worked', duration: 12 }; });
    const out = await captureVoice(program(), ALI, voice(), h.deps);
    expect(out.idea.title).toBe('Voice note (transcription failed: retry)');
    expect(out.idea.transcription).toMatchObject({ status: 'failed', error_class: 'RateLimitError', attempts: 1 });
    expect(h.audio.files.size).toBe(1);
    expect((await listIdeas(BRAND, h.deps)).map((i) => i.id)).toEqual([out.idea.id]);
    fail = false;
    const retried = await retryTranscription(program(), out.idea.id, h.deps);
    expect(retried).toMatchObject({ body: 'second try worked', transcription: { status: 'done', attempts: 2 } });
  });

  it('a voice note with no speech is failed with EmptyTranscript, not saved as an empty idea', async () => {
    const h = harness(async () => ({ text: '   ', duration: 4 }));
    const out = await captureVoice(program(), ALI, voice(), h.deps);
    expect(out.idea.transcription).toMatchObject({ status: 'failed', error_class: 'EmptyTranscript' });
    expect(await suggestableIdeas(BRAND, h.deps)).toEqual([]);
  });

  it('an unexpected error is classed UpstreamUnavailable', async () => {
    const h = harness(async () => { throw new Error('socket hang up'); });
    expect((await captureVoice(program(), ALI, voice(), h.deps)).idea.transcription?.error_class).toBe('UpstreamUnavailable');
  });

  it('an empty upload is refused before anything is written', async () => {
    const h = harness();
    await expect(captureVoice(program(), ALI, { bytes: Buffer.alloc(0), ext: '.webm' }, h.deps)).rejects.toBeInstanceOf(IdeaError);
    expect(h.ideas.rows).toHaveLength(0);
  });

  it('retry stops after MAX_ATTEMPTS, and a done note has nothing to retry', async () => {
    const h = harness(async () => { throw new TranscribeError('down', 'UpstreamUnavailable'); });
    const out = await captureVoice(program(), ALI, voice(), h.deps);
    for (let i = 1; i < MAX_ATTEMPTS; i += 1) await retryTranscription(program(), out.idea.id, h.deps);
    await expect(retryTranscription(program(), out.idea.id, h.deps)).rejects.toMatchObject({ status: 409, errorClass: 'TooManyAttempts' });
    const typed = await captureText(program(), ALI, { text: 'typed' }, h.deps);
    await expect(retryTranscription(program(), typed.idea.id, h.deps)).rejects.toMatchObject({ errorClass: 'NothingToRetry' });
  });

  it('a double-tapped retry transcribes once', async () => {
    let fail = true;
    const h = harness(async () => { if (fail) throw new TranscribeError('x', 'UpstreamUnavailable'); return { text: 'ok', duration: 3 }; });
    const out = await captureVoice(program(), ALI, voice(), h.deps);
    fail = false;
    const results = await Promise.allSettled([retryTranscription(program(), out.idea.id, h.deps), retryTranscription(program(), out.idea.id, h.deps)]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(h.calls).toHaveLength(2); // the failed first try + one retry
  });

  it('a note whose audio is gone fails with AudioMissing', async () => {
    const h = harness(async () => { throw new TranscribeError('x', 'UpstreamUnavailable'); });
    const out = await captureVoice(program(), ALI, voice(), h.deps);
    h.audio.files.clear();
    expect((await retryTranscription(program(), out.idea.id, h.deps)).transcription?.error_class).toBe('AudioMissing');
  });
});

describe('daily AI cap', () => {
  it('at the cap a typed idea still saves, and a voice note is saved with transcription paused', async () => {
    const h = harness();
    await h.usage.add(BRAND, '2026-12-11', 'draft', 5);
    expect((await captureText(program(5), ALI, { text: 'still saved' }, h.deps)).already).toBe(false);
    const v = await captureVoice(program(5), ALI, voice(), h.deps);
    expect(v.idea.title).toBe('Voice note (transcription paused: daily AI cap reached)');
    expect(v.idea.transcription).toMatchObject({ status: 'paused_cap', error_class: 'DailyCapReached', attempts: 0 });
    expect(h.calls).toHaveLength(0);
    expect(h.audio.files.size).toBe(1);
  });

  it('the cap is per Central day: the next day the paused note transcribes on retry', async () => {
    const h = harness();
    await h.usage.add(BRAND, '2026-12-11', 'draft', 5);
    const v = await captureVoice(program(5), ALI, voice(), h.deps);
    h.setNow(new Date('2026-12-12T07:00:00.000Z')); // 1:00 AM Central on Dec 12
    expect((await retryTranscription(program(5), v.idea.id, h.deps)).transcription?.status).toBe('done');
  });

  it('an unreadable usage table counts as the cap reached (fail closed)', async () => {
    const h = harness();
    h.usage.failRead = true;
    expect((await captureVoice(program(5), ALI, voice(), h.deps)).idea.transcription?.status).toBe('paused_cap');
    expect(h.calls).toHaveLength(0);
  });

  it('a cap of 0 pauses every transcription', async () => {
    const h = harness();
    expect((await captureVoice(program(0), ALI, voice(), h.deps)).idea.transcription?.status).toBe('paused_cap');
  });
});
