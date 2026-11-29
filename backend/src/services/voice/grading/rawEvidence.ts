/**
 * VS4.4 raw evidence: every raw result file is listed in EVIDENCE.md with its sha256, and
 * `voice:grade --verify-raw` re-hashes each listed file and fails on any mismatch or missing file.
 * Also reads Jest's --json output for the synthetic lifecycle and safety suite. Pure except for the
 * injected file reader.
 */
import { createHash } from 'crypto';
import type { SyntheticSummary } from './scoreRun';

/** The suites that make up the synthetic lifecycle and safety cases (no network, no database). */
export const SYNTHETIC_SUITES = [
  'src/services/voice/engines/relay', 'src/services/voice/engines/realtime', 'src/services/voice/engines/__tests__/setupRaces',
  'src/services/voice/engines/__tests__/wsLimits', 'src/services/voice/security', 'src/services/voice/optout', 'src/services/voice/session',
  'src/services/voice/testlab', 'src/services/voice/gateway', 'src/services/voice/metering',
] as const;

/**
 * sha256 of a raw file with line endings normalized to LF, so the same committed file hashes the same on a
 * Windows checkout (CRLF) and a Linux one (LF).
 */
export const sha256 = (data: string | Buffer): string =>
  createHash('sha256').update(Buffer.from((typeof data === 'string' ? data : data.toString('utf-8')).replace(/\r\n/g, '\n'), 'utf-8')).digest('hex');

/** Jest --json output to a pass count. Anything unreadable is null, never a guess. */
export function summarizeJest(raw: string): SyntheticSummary | null {
  try {
    const j = JSON.parse(raw) as { numTotalTests?: number; numPassedTests?: number; numTotalTestSuites?: number; numPendingTests?: number };
    if (typeof j.numTotalTests !== 'number' || typeof j.numPassedTests !== 'number') return null;
    return { total: j.numTotalTests - (j.numPendingTests ?? 0), passed: j.numPassedTests, suites: j.numTotalTestSuites ?? 0 };
  } catch {
    return null; // not JSON: reported by the caller as a missing synthetic run
  }
}

/** EVIDENCE.md lines of the form `raw: <path> sha256:<64 hex>`. */
export function listedRaw(evidenceMd: string): Array<{ path: string; sha: string }> {
  const out: Array<{ path: string; sha: string }> = [];
  for (const m of evidenceMd.matchAll(/raw:\s*`?([^\s`]+)`?\s+sha256:([0-9a-f]{64})/g)) out.push({ path: m[1], sha: m[2] });
  return out;
}

export function verifyRaw(evidenceMd: string, read: (path: string) => Buffer | null): { ok: boolean; rows: Array<{ path: string; status: 'match' | 'mismatch' | 'missing' }> } {
  const listed = listedRaw(evidenceMd);
  const rows = listed.map(({ path, sha }) => {
    const data = read(path);
    return { path, status: data === null ? 'missing' as const : sha256(data) === sha ? 'match' as const : 'mismatch' as const };
  });
  return { ok: rows.length > 0 && rows.every((r) => r.status === 'match'), rows };
}
