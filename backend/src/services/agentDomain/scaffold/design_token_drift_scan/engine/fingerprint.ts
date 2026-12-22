/**
 * design_token_drift_scan: the line fingerprint a recorded decision is keyed on (CC-20261218-cd73).
 *
 * The line's text with outer and repeated whitespace removed, SHA-1, first 12 hex characters. Kept in
 * its own module so the ledger builder can use it without loading a ledger.
 *
 * A file can hold the same line twice (e.g. `critical: '#e53e3e',` in two maps), so a line's KEY is
 * its fingerprint plus its position among identical lines in that file: `<fingerprint>#<k>`. Moving
 * lines keeps the key; reordering two identical lines would swap their decisions, which is harmless
 * only when the decisions agree, and the acceptance comparison would show it otherwise.
 */
import { createHash } from 'crypto';

export function lineFingerprint(text: string): string {
  return createHash('sha1').update(text.trim().replace(/\s+/g, ' ')).digest('hex').slice(0, 12);
}

/** The key of every line of a file, in order. */
export function lineKeys(lines: readonly string[]): string[] {
  const seen = new Map<string, number>();
  return lines.map((l) => {
    const fp = lineFingerprint(l);
    const k = seen.get(fp) ?? 0;
    seen.set(fp, k + 1);
    return `${fp}#${k}`;
  });
}
