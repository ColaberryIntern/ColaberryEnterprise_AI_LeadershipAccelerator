/**
 * Brand Content Engine feature flag (BE1.1).
 *
 * One switch for the whole engine: BRAND_CONTENT_ENGINE_ENABLED=true. Anything else, including unset,
 * means OFF. Off means no brand-content routes are mounted and no brand-content crons are registered.
 * The tables are still created at boot, because they are additive, empty and harmless (R0 design note,
 * section 3). Turning it on in production is milestone M2 and needs Ali's yes.
 *
 * The variable is read at call time and never cached in a module-load constant, so tests can switch it
 * without jest.isolateModules (plan audit, cycle 3).
 */

export const BRAND_CONTENT_FLAG = 'BRAND_CONTENT_ENGINE_ENABLED';

/** True only when the env var is exactly 'true'. */
export const brandContentEnabled = (env: NodeJS.ProcessEnv = process.env): boolean =>
  env[BRAND_CONTENT_FLAG] === 'true';

export type GateLogger = (line: string) => void;

/**
 * Run `register` only when the engine is on. When it is off, write one structured log line naming the
 * surface that was skipped and return false. Production checks rely on this line: the boot log of a
 * flag-off release holds event "brand_content_engine" with outcome "disabled".
 */
export function whenBrandContentEnabled(
  surface: 'routes' | 'board_routes' | 'crons' | 'public_routes',
  register: () => void,
  env: NodeJS.ProcessEnv = process.env,
  log: GateLogger = (line) => console.log(line),
): boolean {
  if (!brandContentEnabled(env)) {
    log(JSON.stringify({
      timestamp: new Date().toISOString(),
      level: 'info',
      service: 'backend',
      event: 'brand_content_engine',
      outcome: 'disabled',
      context: { surface, flag: BRAND_CONTENT_FLAG },
    }));
    return false;
  }
  register();
  return true;
}
