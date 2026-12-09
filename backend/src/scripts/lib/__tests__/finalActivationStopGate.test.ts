/**
 * Stop guard rule 8 (plan D16): finalActivation refuses at the start while the
 * kill switch is on or unreadable, and never writes the switch.
 */
import fs from 'fs';
import path from 'path';
import { checkFinalActivationAllowed, FINAL_ACTIVATION_REFUSED_EXIT_CODE } from '../finalActivationStopGate';
import type { AutomatedSendStopVerdict } from '../../../services/automatedSendStop';

const SCRIPT = fs.readFileSync(path.join(__dirname, '..', '..', 'finalActivation.ts'), 'utf8');

describe('checkFinalActivationAllowed', () => {
  const original = process.exitCode;
  afterEach(() => { process.exitCode = original; });

  it.each<[string, AutomatedSendStopVerdict]>([
    ['on', { stopped: true, cause: 'flag_on' }],
    ['unreadable', { stopped: true, cause: 'unreadable' }],
  ])('switch %s: refuses with exit code 2 and says so', async (_l, verdict) => {
    const log = jest.fn();
    const out = await checkFinalActivationAllowed(async () => verdict, log);
    expect(out.allowed).toBe(false);
    expect(process.exitCode).toBe(FINAL_ACTIVATION_REFUSED_EXIT_CODE);
    expect(log.mock.calls[0][0]).toMatch(/REFUSED/);
  });

  it('switch off: allowed, nothing printed, exit code untouched', async () => {
    const log = jest.fn();
    const out = await checkFinalActivationAllowed(async () => ({ stopped: false, cause: 'clear' }), log);
    expect(out.allowed).toBe(true);
    expect(log).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(original);
  });

  it('asks the shared reader with the final_activation source', async () => {
    const read = jest.fn(async () => ({ stopped: false, cause: 'clear' } as AutomatedSendStopVerdict));
    await checkFinalActivationAllowed(read, jest.fn());
    expect(read).toHaveBeenCalledWith('final_activation');
  });
});

describe('finalActivation.ts wiring (static)', () => {
  it('never writes system_kill_switch', () => {
    expect(SCRIPT).not.toMatch(/setSetting\(\s*['"]system_kill_switch/);
  });

  it('checks the gate in main() before the first event and before any phase runs', () => {
    const main = SCRIPT.slice(SCRIPT.indexOf('async function main()'));
    const gate = main.indexOf('checkFinalActivationAllowed()');
    expect(gate).toBeGreaterThan(-1);
    expect(gate).toBeLessThan(main.indexOf("'FINAL_ACTIVATION_STARTED'"));
    expect(gate).toBeLessThan(main.indexOf('verifyAndClearSystemModes()'));
    expect(main.slice(gate, main.indexOf("'FINAL_ACTIVATION_STARTED'"))).toMatch(/if \(!gate\.allowed\)[\s\S]*return;/);
  });

  it('no longer uses the lenient reader', () => {
    expect(SCRIPT).not.toMatch(/isKillSwitchActive\(/);
  });
});
