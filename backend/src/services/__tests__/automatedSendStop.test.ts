/**
 * Stop-guard X1: the shared automated-send stop reader.
 * Happy path, every failure path, value shapes, idempotency, and the
 * missing-mock rule (a launchSafety mock without the strict reader must fail
 * CLOSED, never pass silently).
 */
const strict = jest.fn();
jest.mock('../launchSafety', () => ({ isKillSwitchActiveStrict: () => strict() }));

import {
  readAutomatedSendStop,
  AutomatedSendBlockedError,
  isAutomatedSendBlocked,
  assertAutomatedSendAllowed,
} from '../automatedSendStop';

describe('readAutomatedSendStop', () => {
  let errSpy: jest.SpyInstance;
  beforeEach(() => {
    strict.mockReset();
    errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => errSpy.mockRestore());

  it('flag off reads as clear and logs nothing', async () => {
    strict.mockResolvedValue(false);
    await expect(readAutomatedSendStop('t')).resolves.toEqual({ stopped: false, cause: 'clear' });
    expect(errSpy).not.toHaveBeenCalled();
  });

  it('flag on reads as stopped/flag_on', async () => {
    strict.mockResolvedValue(true);
    await expect(readAutomatedSendStop('t')).resolves.toEqual({ stopped: true, cause: 'flag_on' });
    expect(errSpy).not.toHaveBeenCalled();
  });

  it('a read error fails closed with exactly one structured log line', async () => {
    strict.mockRejectedValue(Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }));
    await expect(readAutomatedSendStop('dara_reply')).resolves.toEqual({ stopped: true, cause: 'unreadable' });
    expect(errSpy).toHaveBeenCalledTimes(1);
    const line = JSON.parse(errSpy.mock.calls[0][0]);
    expect(line).toMatchObject({ event: 'automated_send_stop.unreadable', outcome: 'failure', context: { source: 'dara_reply' } });
    expect(typeof line.error_class).toBe('string');
    expect(line.error_class).not.toBe('Error');
  });

  it('a synchronous throw (e.g. a mock missing the strict reader) also fails closed', async () => {
    strict.mockImplementation(() => { throw new TypeError('isKillSwitchActiveStrict is not a function'); });
    await expect(readAutomatedSendStop()).resolves.toEqual({ stopped: true, cause: 'unreadable' });
  });

  it('never throws, whatever the reader does', async () => {
    strict.mockRejectedValue(undefined);
    await expect(readAutomatedSendStop()).resolves.toMatchObject({ stopped: true });
  });

  it('is idempotent: the same flag state gives the same verdict twice', async () => {
    strict.mockResolvedValue(true);
    const a = await readAutomatedSendStop('x');
    const b = await readAutomatedSendStop('x');
    expect(a).toEqual(b);
  });
});

describe('AutomatedSendBlockedError', () => {
  it('carries the stable error_class and cause', () => {
    const e = new AutomatedSendBlockedError('maya_reply', 'unreadable');
    expect(e.error_class).toBe('AutomatedSendBlocked');
    expect(e.cause_code).toBe('unreadable');
    expect(e.name).toBe('AutomatedSendBlockedError');
    expect(e).toBeInstanceOf(Error);
  });

  it('isAutomatedSendBlocked matches by class and by error_class, and nothing else', () => {
    expect(isAutomatedSendBlocked(new AutomatedSendBlockedError('s', 'flag_on'))).toBe(true);
    expect(isAutomatedSendBlocked({ error_class: 'AutomatedSendBlocked' })).toBe(true);
    expect(isAutomatedSendBlocked(new Error('x'))).toBe(false);
    expect(isAutomatedSendBlocked(null)).toBe(false);
    expect(isAutomatedSendBlocked('AutomatedSendBlocked')).toBe(false);
  });
});

describe('assertAutomatedSendAllowed', () => {
  beforeEach(() => { strict.mockReset(); jest.spyOn(console, 'error').mockImplementation(() => undefined); });

  it('resolves when clear', async () => {
    strict.mockResolvedValue(false);
    await expect(assertAutomatedSendAllowed('s')).resolves.toBeUndefined();
  });

  it('throws AutomatedSendBlockedError when on or unreadable', async () => {
    strict.mockResolvedValue(true);
    await expect(assertAutomatedSendAllowed('s')).rejects.toMatchObject({ error_class: 'AutomatedSendBlocked', cause_code: 'flag_on' });
    strict.mockRejectedValue(new Error('down'));
    await expect(assertAutomatedSendAllowed('s')).rejects.toMatchObject({ cause_code: 'unreadable' });
  });
});
