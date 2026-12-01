// AO10.3c requester-first matching: an unlinked Zendesk requester whose email is exactly ONE platform enrollment is
// resolved through the normal identity rules; none or several is skipped; one run at a time, capped, retried only
// after RETRY_MS once answered, and straight away after a failure; no email ever reaches a log line.
import { makeRequesterMatcher, MAX_PER_RUN, RETRY_MS, type MatchDeps } from '../requesterMatch';

const person = (id: string) => ({ system: 'app_colaberry' as const, system_id: id, email: null, phone: null, display_name: '' });
const deps = (byEmail: Record<string, string[] | Error>) => {
  const resolve = jest.fn(async () => undefined);
  const platformByEmail = jest.fn(async (email: string) => {
    const v = byEmail[email];
    if (v instanceof Error) throw v;
    return (v ?? []).map(person);
  });
  return { resolve, platformByEmail, d: { resolve, platformByEmail } as MatchDeps };
};
const quiet = () => [jest.spyOn(console, 'info').mockImplementation(() => undefined), jest.spyOn(console, 'warn').mockImplementation(() => undefined)];
afterEach(() => jest.restoreAllMocks());

describe('AO10.3c requester matching', () => {
  it('resolves exactly-one matches, skips none and several, ignores missing or malformed emails, de-duplicates', async () => {
    quiet();
    const { resolve, platformByEmail, d } = deps({ 'one@x.test': ['e-1'], 'two@x.test': ['e-2', 'e-3'] });
    const sum = await makeRequesterMatcher(d)([
      { requester_id: '1', email: 'One@X.test ' }, { requester_id: '1b', email: 'one@x.test' },
      { requester_id: '2', email: 'two@x.test' }, { requester_id: '3', email: 'nobody@x.test' },
      { requester_id: '4', email: null }, { requester_id: '5', email: 'not-an-email' },
    ]);
    expect(sum).toEqual({ checked: 3, resolved: 1, no_student: 1, several: 1, failed: 0 });
    expect(platformByEmail.mock.calls.map((c) => c[0])).toEqual(['one@x.test', 'two@x.test', 'nobody@x.test']);
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(resolve).toHaveBeenCalledWith('e-1');
  });

  it('caps a run, and the next run picks up the rest', async () => {
    quiet();
    const emails = Array.from({ length: MAX_PER_RUN + 3 }, (_, i) => `p${i}@x.test`);
    const { platformByEmail, d } = deps({});
    const m = makeRequesterMatcher(d);
    const all = emails.map((email, i) => ({ requester_id: String(i), email }));
    expect((await m(all)).checked).toBe(MAX_PER_RUN);
    expect((await m(all)).checked).toBe(3);
    expect(new Set(platformByEmail.mock.calls.map((c) => c[0])).size).toBe(MAX_PER_RUN + 3);
  });

  it('an answered email waits RETRY_MS; a failed one is retried on the next read, logged by class without the email', async () => {
    const [, warn] = quiet();
    let clock = 0;
    const byEmail: Record<string, string[] | Error> = { 'a@x.test': [], 'b@x.test': Object.assign(new Error('db down'), { error_class: 'UpstreamUnavailable' }) };
    const { platformByEmail, d } = deps(byEmail);
    const m = makeRequesterMatcher(d, () => clock);
    const req = [{ requester_id: '1', email: 'a@x.test' }, { requester_id: '2', email: 'b@x.test' }];
    expect(await m(req)).toMatchObject({ checked: 2, no_student: 1, failed: 1 });
    expect(JSON.parse(String(warn.mock.calls[0][0]))).toMatchObject({ event: 'admissions_ops_zendesk_requester_match_failed', error_class: 'UpstreamUnavailable' });
    expect(warn.mock.calls.map((c) => String(c[0])).join('')).not.toContain('b@x.test');
    byEmail['b@x.test'] = ['e-9'];
    clock = 1_000;
    expect(await m(req)).toMatchObject({ checked: 1, resolved: 1 });
    clock = RETRY_MS + 1_000;
    expect(await m(req)).toMatchObject({ checked: 2 });
    expect(platformByEmail).toHaveBeenCalledTimes(5);
  });

  it('a resolve failure is counted, never thrown; overlapping calls share one run', async () => {
    quiet();
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const d: MatchDeps = { platformByEmail: async () => { await gate; return [person('e-1')]; }, resolve: async () => { throw new Error('boom'); } };
    const m = makeRequesterMatcher(d);
    const a = m([{ requester_id: '1', email: 'a@x.test' }]);
    const b = m([{ requester_id: '2', email: 'b@x.test' }]);
    expect(b).toBe(a);
    release();
    expect(await a).toEqual({ checked: 1, resolved: 0, no_student: 0, several: 0, failed: 1 });
  });

  it('nothing to check means no lookups and no log line', async () => {
    const [info] = quiet();
    const { platformByEmail, d } = deps({});
    expect(await makeRequesterMatcher(d)([])).toEqual({ checked: 0, resolved: 0, no_student: 0, several: 0, failed: 0 });
    expect(platformByEmail).not.toHaveBeenCalled();
    expect(info).not.toHaveBeenCalled();
  });
});
