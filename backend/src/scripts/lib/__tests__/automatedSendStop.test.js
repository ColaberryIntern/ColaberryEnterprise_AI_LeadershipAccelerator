/* eslint-disable */
// Stop-guard X1 host twin: same verdicts as the TypeScript reader, read via psql.
const { readAutomatedSendStop, interpret, SQL } = require('../automatedSendStop');

const ok = (stdout) => ({ status: 0, stdout, stderr: '' });

describe('interpret (psql result -> flag)', () => {
  test.each([
    ['true\n', true],
    ['"true"', true],
    ['false', false],
    ['"false"', false],
    ['null', false],
    ['', false],          // no row = never set = clear
    ['1', false],         // the TS reader treats any other value as off
    ['"yes"', false],
  ])('stdout %p -> on=%p', (stdout, on) => {
    expect(interpret(ok(stdout))).toEqual({ ok: true, on });
  });

  test('non-zero exit, spawn error, timeout signal and garbage are unreadable', () => {
    expect(interpret({ status: 1, stdout: '', stderr: 'no container' }).ok).toBe(false);
    expect(interpret({ error: Object.assign(new Error('spawn docker ENOENT'), { code: 'ENOENT' }) })).toEqual({ ok: false, error_class: 'UpstreamUnavailable' });
    expect(interpret({ error: Object.assign(new Error('t'), { code: 'ETIMEDOUT' }) })).toEqual({ ok: false, error_class: 'TimeoutError' });
    expect(interpret({ status: null, signal: 'SIGTERM', stdout: '' })).toEqual({ ok: false, error_class: 'TimeoutError' });
    expect(interpret(ok('ERROR: relation'))).toEqual({ ok: false, error_class: 'ContractViolation' });
    expect(interpret(ok('true\nfalse'))).toEqual({ ok: false, error_class: 'ContractViolation' });
    expect(interpret(null).ok).toBe(false);
  });

  test('the query reads exactly the switch row', () => {
    expect(SQL).toContain("key = 'system_kill_switch'");
    expect(SQL).toMatch(/^SELECT value::text FROM system_settings/);
  });
});

describe('readAutomatedSendStop (host)', () => {
  test('clear, flag_on, unreadable', async () => {
    const log = jest.fn();
    await expect(readAutomatedSendStop('s', { run: () => ok('false'), log })).resolves.toEqual({ stopped: false, cause: 'clear' });
    await expect(readAutomatedSendStop('s', { run: () => ok('true'), log })).resolves.toEqual({ stopped: true, cause: 'flag_on' });
    expect(log).not.toHaveBeenCalled();
    await expect(readAutomatedSendStop('interview_prep_nudge', { run: () => ({ status: 2, stdout: '' }), log }))
      .resolves.toEqual({ stopped: true, cause: 'unreadable' });
    expect(log).toHaveBeenCalledTimes(1);
    expect(JSON.parse(log.mock.calls[0][0])).toMatchObject({
      event: 'automated_send_stop.unreadable', error_class: 'UpstreamUnavailable', context: { source: 'interview_prep_nudge' },
    });
  });

  test('a runner that throws fails closed and never throws', async () => {
    const log = jest.fn();
    await expect(readAutomatedSendStop('s', { run: () => { throw new Error('boom'); }, log }))
      .resolves.toEqual({ stopped: true, cause: 'unreadable' });
    expect(JSON.parse(log.mock.calls[0][0]).error_class).toBe('UnknownError');
  });

  test('idempotent: same row, same verdict', async () => {
    const run = () => ok('"true"');
    const a = await readAutomatedSendStop('s', { run });
    const b = await readAutomatedSendStop('s', { run });
    expect(a).toEqual(b);
  });
});
