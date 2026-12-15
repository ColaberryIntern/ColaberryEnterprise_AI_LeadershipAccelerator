/**
 * Stop guard rule 8 (plan D16) for `scripts/finalActivation.ts`.
 *
 * finalActivation re-activates every campaign, turns Maya live and re-enables
 * the agent fleet. While the kill switch is on (or cannot be read) that would
 * undo the stop, so the script refuses at the start, before it reads or writes
 * anything else. It never writes `system_kill_switch`: only
 * POST /api/admin/system/kill-switch can turn the switch off.
 *
 * Kept in its own module because finalActivation.ts runs `main()` on import
 * and cannot be loaded by a test.
 */
import { readAutomatedSendStop, type AutomatedSendStopVerdict } from '../../services/automatedSendStop';

export const FINAL_ACTIVATION_REFUSED_EXIT_CODE = 2;

export interface FinalActivationGateResult {
  allowed: boolean;
  verdict: AutomatedSendStopVerdict;
}

/**
 * Ask the shared reader. On a stop, print the refusal and set the exit code;
 * the caller returns without doing anything else.
 */
export async function checkFinalActivationAllowed(
  read: (source: string) => Promise<AutomatedSendStopVerdict> = readAutomatedSendStop,
  log: (line: string) => void = (line) => console.error(line),
): Promise<FinalActivationGateResult> {
  const verdict = await read('final_activation');
  if (!verdict.stopped) return { allowed: true, verdict };
  log(`  REFUSED: the kill switch is ${verdict.cause === 'flag_on' ? 'on' : 'unreadable'}. `
    + 'finalActivation does not run during a stop. Turn the switch off at POST /api/admin/system/kill-switch first.');
  process.exitCode = FINAL_ACTIVATION_REFUSED_EXIT_CODE;
  return { allowed: false, verdict };
}
