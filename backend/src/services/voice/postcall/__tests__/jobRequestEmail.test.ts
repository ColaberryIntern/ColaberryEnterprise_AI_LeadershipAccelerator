import fs from 'fs';
import path from 'path';
import {
  JOB_REQUEST_EMAIL_AGENTS, MAX_SEND_ATTEMPTS, MAX_FIELD_CHARS, MAX_TRANSCRIPT_CHARS,
  onJobRequestTranscript, parseJobDetails, recipientFor, renderJobRequestEmail, retryJobRequestEmails, sendJobRequestEmail,
  type JobRequestCall, type JobRequestDeps,
} from '../jobRequestEmail';

const DEMO = 'demo-auto-shop-front-desk';
const call = (over: Partial<JobRequestCall> = {}): JobRequestCall => ({
  id: 'call-1', tenant_id: 't-1', direction: 'inbound', profile_version_id: 'ver-1', agent_key: DEMO, ...over,
});
const GOOD = JSON.stringify({
  caller_name: 'Dana Smith', callback_number_spoken: 'two one four, five five five, one two three four', vehicle: '2017 Honda Civic',
  problem: 'Squealing brakes', preferred_time: 'Tuesday morning', wants_human: 'no',
});

/** In-memory stand-in for voice_job_request_emails with the same claim rules as the SQL. */
function fakeDeps(opts: { calls?: Record<string, JobRequestCall | null>; extract?: JobRequestDeps['extract']; send?: JobRequestDeps['send']; transcripts?: Record<string, string> } = {}) {
  const rows = new Map<string, { state: string; attempts: number; leaseFree: boolean; lastError?: string }>();
  const sent: Array<{ to: string; subject: string; text: string }> = [];
  const logs: Array<Record<string, unknown>> = [];
  const extractCalls: string[] = [];
  const d: JobRequestDeps = {
    loadCall: async (id) => (opts.calls ? opts.calls[id] ?? null : call({ id })),
    ensureRow: async (c) => { if (!rows.has(c.id)) rows.set(c.id, { state: 'claimed', attempts: 0, leaseFree: true }); },
    claim: async (id) => {
      const r = rows.get(id);
      if (!r || r.state !== 'claimed' || r.attempts >= MAX_SEND_ATTEMPTS || !r.leaseFree) return null;
      r.attempts += 1; r.leaseFree = false;
      return { attempts: r.attempts };
    },
    markSent: async (id) => { rows.get(id)!.state = 'sent'; },
    recordFailure: async (id, e) => { rows.get(id)!.lastError = e; },
    markDead: async (id, e) => { const r = rows.get(id)!; if (r.state !== 'sent') { r.state = 'dead'; r.lastError = e; } },
    dueRetries: async () => [...rows.entries()].filter(([, r]) => r.state === 'claimed' && r.attempts >= 1 && r.attempts < MAX_SEND_ATTEMPTS && r.leaseFree).map(([id]) => id),
    extract: opts.extract ?? (async (_v, _s, user) => { extractCalls.push(user); return GOOD; }),
    send: opts.send ?? (async (m) => { sent.push(m); }),
    transcriptFor: (id) => opts.transcripts?.[id] ?? 'Caller: hi',
    now: () => new Date('2026-12-30T21:04:00Z'),
    log: (l) => { logs.push(l); },
  };
  const expireLeases = () => rows.forEach((r) => { r.leaseFree = true; });
  return { d, rows, sent, logs, extractCalls, expireLeases };
}

describe('recipientFor', () => {
  it('sends only for an inbound call on a listed agent with a pinned version', () => {
    expect(recipientFor(call())).toBe('ali@colaberry.com');
    expect(recipientFor(call({ direction: 'outbound' }))).toBeNull();
    expect(recipientFor(call({ agent_key: 'edu-cory-outbound' }))).toBeNull();
    expect(recipientFor(call({ profile_version_id: null }))).toBeNull();
    expect(recipientFor(call({ agent_key: 'toString' }))).toBeNull(); // no prototype keys
    expect(recipientFor(null)).toBeNull();
  });

  it('every recipient is an internal @colaberry.com address (what makes the staff purpose exempt)', () => {
    for (const to of Object.values(JOB_REQUEST_EMAIL_AGENTS)) expect(to).toMatch(/^[^@\s]+@colaberry\.com$/);
  });
});

describe('sendJobRequestEmail', () => {
  it('happy path: one plain-text email with the caller details, then marked sent', async () => {
    const f = fakeDeps();
    expect(await sendJobRequestEmail('call-1', 'Agent: hello\nCaller: my number is 214 555 1234', f.d)).toBe('sent');
    expect(f.sent).toHaveLength(1);
    expect(f.sent[0].to).toBe('ali@colaberry.com');
    expect(f.sent[0].subject).toBe('New job request: 2017 Honda Civic (demo line)');
    expect(f.sent[0].text).toContain('Caller name: Dana Smith');
    expect(f.sent[0].text).toContain('Problem: Squealing brakes');
    expect(f.sent[0].text).toContain('Call id: call-1');
    expect(f.sent[0].text).toContain('Agent version: ver-1');
    expect(f.sent[0].text).not.toMatch(/<[a-z]/i); // plain text
    expect(f.rows.get('call-1')!.state).toBe('sent');
  });

  it('the spoken callback number reaches the model RAW and lands in the email', async () => {
    const f = fakeDeps();
    await sendJobRequestEmail('call-1', 'Caller: call me back at 214-555-1234 please', f.d);
    expect(f.extractCalls[0]).toContain('214-555-1234');
    expect(f.sent[0].text).toContain('Callback number (as spoken): two one four, five five five, one two three four');
  });

  it('filters: outbound, non-demo agent and no version send nothing and write no row', async () => {
    const f = fakeDeps({ calls: { a: call({ id: 'a', direction: 'outbound' }), b: call({ id: 'b', agent_key: 'other' }), c: call({ id: 'c', profile_version_id: null }) } });
    for (const id of ['a', 'b', 'c', 'missing']) expect(await sendJobRequestEmail(id, 'Caller: hi', f.d)).toBe('skipped');
    expect(f.sent).toHaveLength(0);
    expect(f.rows.size).toBe(0);
  });

  it('idempotent: two hand-offs for the same call send ONE email and spend ONE model call', async () => {
    const f = fakeDeps();
    expect(await sendJobRequestEmail('call-1', 'Caller: hi', f.d)).toBe('sent');
    expect(await sendJobRequestEmail('call-1', 'Caller: hi', f.d)).toBe('not_claimed');
    expect(f.sent).toHaveLength(1);
    expect(f.extractCalls).toHaveLength(1);
  });

  it('a concurrent second hand-off gets no claim while the first holds the lease', async () => {
    let release: () => void = () => undefined;
    const f = fakeDeps({ send: (m) => new Promise<void>((r) => { release = () => { f.sent.push(m); r(); }; }) });
    const first = sendJobRequestEmail('call-1', 'Caller: hi', f.d);
    await new Promise((r) => setImmediate(r));
    expect(await sendJobRequestEmail('call-1', 'Caller: hi', f.d)).toBe('not_claimed');
    release();
    expect(await first).toBe('sent');
    expect(f.sent).toHaveLength(1);
  });

  it('extraction fails (bad JSON): still sends, every field "(not captured)", excerpt with digits hidden', async () => {
    const f = fakeDeps({ extract: async () => 'not json at all' });
    await sendJobRequestEmail('call-1', 'Caller: reach me at 2145551234 about my truck', f.d);
    const t = f.sent[0].text;
    expect(t).toContain('Caller name: (not captured)');
    expect(t).toContain('Callback number (as spoken): (not captured)');
    expect(t).toContain('Transcript excerpt (numbers hidden)');
    expect(t).not.toContain('2145551234');
    expect(f.sent[0].subject).toBe('New job request: vehicle not captured (demo line)');
  });

  it('extraction throws (timeout): still sends, and logs only the error class', async () => {
    const f = fakeDeps({ extract: async () => { throw Object.assign(new Error('Request timed out'), { name: 'APIConnectionTimeoutError' }); } });
    expect(await sendJobRequestEmail('call-1', 'Caller: hi', f.d)).toBe('sent');
    expect(f.logs.find((l) => l.event === 'job_request_extract_failed')).toMatchObject({ error_class: 'APIConnectionTimeoutError', call_id: 'call-1' });
  });

  it('a send failure keeps the row claimed for the sweep; the 3rd failure goes dead', async () => {
    const f = fakeDeps({ send: async () => { throw Object.assign(new Error('smtp down'), { name: 'UpstreamUnavailable' }); } });
    expect(await sendJobRequestEmail('call-1', 'Caller: hi', f.d)).toBe('retry_later');
    expect(f.rows.get('call-1')).toMatchObject({ state: 'claimed', attempts: 1, lastError: 'UpstreamUnavailable' });
    f.expireLeases();
    expect(await sendJobRequestEmail('call-1', 'Caller: hi', f.d)).toBe('retry_later');
    f.expireLeases();
    expect(await sendJobRequestEmail('call-1', 'Caller: hi', f.d)).toBe('dead');
    expect(f.rows.get('call-1')!.state).toBe('dead');
    expect(f.logs.some((l) => l.event === 'job_request_email_dead' && l.error_class === 'UpstreamUnavailable')).toBe(true);
    f.expireLeases();
    expect(await sendJobRequestEmail('call-1', 'Caller: hi', f.d)).toBe('not_claimed');
  });

  it('logs never carry the transcript or the extracted details', async () => {
    const f = fakeDeps();
    await sendJobRequestEmail('call-1', 'Caller: Dana Smith, 214 555 1234', f.d);
    const all = JSON.stringify(f.logs);
    expect(all).not.toContain('Dana');
    expect(all).not.toContain('555');
  });
});

describe('retryJobRequestEmails (sweep step)', () => {
  it('retries a failed send whose lease ran out, while the transcript is held', async () => {
    let fail = true;
    const f = fakeDeps({ send: async (m) => { if (fail) throw Object.assign(new Error('x'), { name: 'UpstreamUnavailable' }); f.sent.push(m); } });
    await sendJobRequestEmail('call-1', 'Caller: hi', f.d);
    fail = false;
    f.expireLeases();
    expect(await retryJobRequestEmails(f.d)).toBe(1);
    expect(f.sent).toHaveLength(1);
    expect(f.rows.get('call-1')!.state).toBe('sent');
  });

  it('a row whose transcript is gone goes dead instead of sending an empty email', async () => {
    const f = fakeDeps({ send: async () => { throw Object.assign(new Error('x'), { name: 'UpstreamUnavailable' }); }, transcripts: { 'call-1': '' } });
    await sendJobRequestEmail('call-1', 'Caller: hi', f.d);
    f.expireLeases();
    await retryJobRequestEmails(f.d);
    expect(f.rows.get('call-1')).toMatchObject({ state: 'dead', lastError: 'TranscriptGone' });
  });

  it('nothing due: a no-op', async () => {
    const f = fakeDeps();
    expect(await retryJobRequestEmails(f.d)).toBe(0);
  });
});

describe('onJobRequestTranscript', () => {
  it('never throws, even when the database fails', async () => {
    const f = fakeDeps();
    f.d.loadCall = async () => { throw Object.assign(new Error('db gone'), { name: 'SequelizeConnectionError' }); };
    await expect(onJobRequestTranscript('call-1', 'Caller: hi', f.d)).resolves.toBeUndefined();
    expect(f.logs.find((l) => l.event === 'job_request_email_error')).toMatchObject({ error_class: 'SequelizeConnectionError' });
  });
});

describe('boundaries', () => {
  it('an empty transcript skips the model and still sends the "(not captured)" email', async () => {
    const f = fakeDeps();
    expect(await sendJobRequestEmail('call-1', '', f.d)).toBe('sent');
    expect(f.extractCalls).toHaveLength(0);
    expect(f.sent[0].text).toContain('Caller name: (not captured)');
    expect(f.sent[0].text).toContain('(empty)');
  });

  it('a 50,000-character transcript is capped before the model call', async () => {
    const f = fakeDeps();
    await sendJobRequestEmail('call-1', 'x'.repeat(50_000), f.d);
    expect(f.extractCalls[0].length).toBeLessThanOrEqual(MAX_TRANSCRIPT_CHARS + 20);
  });

  it('fields are trimmed, collapsed and capped; booleans become yes/no; missing fields are null', () => {
    const p = parseJobDetails(JSON.stringify({ caller_name: `  ${'a'.repeat(500)}  `, wants_human: true, vehicle: null }))!;
    expect(p.caller_name).toHaveLength(MAX_FIELD_CHARS);
    expect(p.wants_human).toBe('yes');
    expect(p.vehicle).toBeNull();
    expect(p.problem).toBeNull();
    expect(parseJobDetails('```json\n' + GOOD + '\n```')?.vehicle).toBe('2017 Honda Civic');
    expect(parseJobDetails(null)).toBeNull();
    expect(parseJobDetails('[1,2')).toBeNull();
  });

  it('the email shows the call time in Central', () => {
    const { text } = renderJobRequestEmail(call(), parseJobDetails(GOOD), '', new Date('2026-12-30T21:04:00Z'));
    expect(text).toContain('Call ended: Dec 30, 2026, 3:04 PM CT');
  });
});

describe('wiring (source)', () => {
  const runtime = fs.readFileSync(path.join(__dirname, '../../engines/voiceRuntime.ts'), 'utf8');
  it('the relay transcript hand-off calls the job-request hook', () => {
    expect(runtime).toMatch(/onTranscript: \(callId, transcript\) => \{[^\n]*void onJobRequestTranscript\(callId, transcript\);/);
  });
  it('the 5-minute voice sweep retries failed sends, guarded by .catch like its siblings', () => {
    const sweep = runtime.slice(runtime.indexOf('export async function sweepOnce'));
    expect(sweep).toMatch(/await retryJobRequestEmails\(\)\.catch\(/);
  });
  it('no file in this feature carries the test line digits', () => {
    const src = fs.readFileSync(path.join(__dirname, '../jobRequestEmail.ts'), 'utf8') + fs.readFileSync(__filename, 'utf8');
    expect(src).not.toMatch(new RegExp(['70', '90'].join('')));
  });
});
