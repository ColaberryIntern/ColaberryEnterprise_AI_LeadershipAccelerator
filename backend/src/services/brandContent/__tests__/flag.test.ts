import { BRAND_CONTENT_FLAG, brandContentEnabled, whenBrandContentEnabled } from '../flag';

/** BE1.1: the one switch for the Brand Content Engine. Off unless the env var is exactly 'true'. */
describe('BE1.1 brand content flag', () => {
  it.each([
    [undefined, false], ['', false], ['false', false], ['TRUE', false], ['1', false], [' true', false], ['true', true],
  ])('%p means enabled=%p', (value, expected) => {
    const env: NodeJS.ProcessEnv = value === undefined ? {} : { [BRAND_CONTENT_FLAG]: value };
    expect(brandContentEnabled(env)).toBe(expected);
  });

  it('flag off: registers nothing and logs exactly one structured disabled line per surface', () => {
    const register = jest.fn();
    const lines: string[] = [];
    expect(whenBrandContentEnabled('routes', register, {}, (l) => lines.push(l))).toBe(false);
    expect(whenBrandContentEnabled('crons', register, {}, (l) => lines.push(l))).toBe(false);
    expect(register).not.toHaveBeenCalled();
    expect(lines).toHaveLength(2);
    const parsed = lines.map((l) => JSON.parse(l));
    expect(parsed[0]).toMatchObject({ event: 'brand_content_engine', outcome: 'disabled', context: { surface: 'routes', flag: BRAND_CONTENT_FLAG } });
    expect(parsed[1].context.surface).toBe('crons');
  });

  it('flag on: registers once and logs nothing', () => {
    const register = jest.fn();
    const log = jest.fn();
    expect(whenBrandContentEnabled('routes', register, { [BRAND_CONTENT_FLAG]: 'true' }, log)).toBe(true);
    expect(register).toHaveBeenCalledTimes(1);
    expect(log).not.toHaveBeenCalled();
  });

  it('reads the env at call time, so switching it needs no module reload', () => {
    const prev = process.env[BRAND_CONTENT_FLAG];
    try {
      delete process.env[BRAND_CONTENT_FLAG];
      expect(brandContentEnabled()).toBe(false);
      process.env[BRAND_CONTENT_FLAG] = 'true';
      expect(brandContentEnabled()).toBe(true);
    } finally {
      if (prev === undefined) delete process.env[BRAND_CONTENT_FLAG]; else process.env[BRAND_CONTENT_FLAG] = prev;
    }
  });
});
