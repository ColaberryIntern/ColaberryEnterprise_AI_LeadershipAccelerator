// automatedSendStop.js
//
// Host-script twin of services/automatedSendStop.ts (stop-guard plan X1, D18).
//
// Host cron runs plain .js from the repo checkout, outside the backend image,
// so it cannot import compiled TypeScript (schedulerService.ts explains this
// beside the host-cron list). It reads the SAME row, `system_kill_switch`, the
// way reportRunRecorder.js and vipSmsRouter.js already reach Postgres from the
// host: `docker exec accelerator-db psql`, with an 8 second timeout.
//
// Same contract as the TypeScript reader:
//   flag on                 -> { stopped: true,  cause: 'flag_on' }
//   cannot be read          -> { stopped: true,  cause: 'unreadable' } + one JSON log line
//   flag off / no row       -> { stopped: false, cause: 'clear' }
// "Cannot be read" = psql missing, non-zero exit, timeout, or output that is
// not one JSON value. The value is JSONB, so `value::text` prints `true`,
// `false` or `"true"`; it counts as on exactly when the TS reader would:
// `value === true || value === 'true'`.
//
// Never throws. A caller that gets `stopped: true` sends nothing, does not
// retry and does not count a failure; the next scheduled run asks again.

const { spawnSync } = require('child_process');

const SQL = "SELECT value::text FROM system_settings WHERE key = 'system_kill_switch'";

function defaultRunner() {
  return spawnSync(
    'docker',
    ['exec', 'accelerator-db', 'psql', '-U', 'accelerator', '-d', 'accelerator_prod', '-tA', '-c', SQL],
    { encoding: 'utf8', timeout: 8000 },
  );
}

/** Classify the psql result. Pure, so it is tested directly. */
function interpret(r) {
  if (!r || r.error) return { ok: false, error_class: r && r.error && r.error.code === 'ETIMEDOUT' ? 'TimeoutError' : 'UpstreamUnavailable' };
  if (r.signal) return { ok: false, error_class: 'TimeoutError' };
  if (r.status !== 0) return { ok: false, error_class: 'UpstreamUnavailable' };
  const out = String(r.stdout || '').trim();
  if (out === '') return { ok: true, on: false }; // no row: never set
  if (out.includes('\n')) return { ok: false, error_class: 'ContractViolation' };
  let value;
  try { value = JSON.parse(out); } catch (_e) { return { ok: false, error_class: 'ContractViolation' }; }
  return { ok: true, on: value === true || value === 'true' };
}

/**
 * @param {string} [source]  sender id for the log line only (never an address)
 * @param {{ run?: () => any, log?: (line: string) => void }} [deps]  for tests
 * @returns {Promise<{stopped: boolean, cause: 'flag_on'|'unreadable'|'clear'}>}
 */
async function readAutomatedSendStop(source = 'unspecified', deps = {}) {
  const run = deps.run || defaultRunner;
  const log = deps.log || ((line) => console.error(line));
  let result;
  try { result = interpret(run()); } catch (_e) { result = { ok: false, error_class: 'UnknownError' }; }
  if (!result.ok) {
    log(JSON.stringify({
      timestamp: new Date().toISOString(),
      level: 'error',
      service: 'host-script',
      event: 'automated_send_stop.unreadable',
      outcome: 'failure',
      error_class: result.error_class,
      context: { source },
    }));
    return { stopped: true, cause: 'unreadable' };
  }
  return result.on ? { stopped: true, cause: 'flag_on' } : { stopped: false, cause: 'clear' };
}

module.exports = { readAutomatedSendStop, interpret, SQL };
