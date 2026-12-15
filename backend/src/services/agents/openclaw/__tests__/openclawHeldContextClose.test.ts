import type { BrowserContext } from 'playwright';
import { closeContextAfterHold } from '../openclawHeldContextClose';

describe('closeContextAfterHold (stop-guard R3)', () => {
  let warn: jest.SpyInstance;
  beforeEach(() => { warn = jest.spyOn(console, 'warn').mockImplementation(() => {}); });
  afterEach(() => warn.mockRestore());

  it('closes the context and logs nothing', async () => {
    const close = jest.fn().mockResolvedValue(undefined);
    await closeContextAfterHold({ close } as unknown as BrowserContext, 'reddit');
    expect(close).toHaveBeenCalledTimes(1);
    expect(warn).not.toHaveBeenCalled();
  });

  it('a failed close does not throw; it logs one JSON warn with its error class', async () => {
    const err = Object.assign(new Error('Target closed'), { name: 'TimeoutError' });
    const close = jest.fn().mockRejectedValue(err);
    await expect(closeContextAfterHold({ close } as unknown as BrowserContext, 'facebook')).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
    const line = JSON.parse(String(warn.mock.calls[0][0]));
    expect(line).toMatchObject({ level: 'warn', event: 'openclaw_browser.held_context_close_failed', error_class: 'TimeoutError', context: { platform: 'facebook' } });
  });

  it('no context: nothing to close, nothing logged', async () => {
    await closeContextAfterHold(null, 'devto');
    expect(warn).not.toHaveBeenCalled();
  });
});
