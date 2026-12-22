/**
 * design_token_drift_scan, operation 1 of 4: repo_read (CC-20261218-cd73).
 *
 * Reads the platform's frontend source at ONE fixed commit, and nothing else. Two sources share one
 * interface, so the audit cannot tell them apart:
 *
 *   directorySource   a folder already on disk (tests, the acceptance script, a local checkout)
 *   fetchCommitSource a throwaway clone of exactly one commit: shallow, blob-less, sparse to
 *                     frontend/src and frontend/public/index.html, deleted when the scan ends
 *
 * WHAT IT NEVER DOES: write to the repository, push, open a pull request, or use a credential. The
 * repository is public and is read anonymously over HTTPS; a private repository fails with
 * `UpstreamUnavailable`, never by reaching for a token.
 *
 * FAILURE MODES
 * - Not a full 40-character commit id: refused before anything runs (the caller validates).
 * - Git missing, network down, GitHub slow: each git call has a timeout (fetch 120 s, others 30 s).
 *   No retry: a scan is one attempt, and a person can ask for it again. Error class
 *   `UpstreamUnavailable`.
 * - The commit is not on the repository: `CommitNotFound`.
 * - After checkout HEAD is not the asked commit: `CommitMismatch` (never scan the wrong code).
 * - Every exit path deletes the temporary folder.
 */
import { execFile } from 'child_process';
import { promises as fsp, readFileSync, statSync } from 'fs';
import os from 'os';
import path from 'path';
import { promisify } from 'util';

const run = promisify(execFile);

/** One commit's files, read-only. Paths are repo-relative with forward slashes, e.g. frontend/src/index.tsx. */
export interface SourceTree {
  readonly commit: string;
  /** The file's text, or null when it does not exist or cannot be read. */
  readText(repoPath: string): string | null;
  isFile(repoPath: string): boolean;
}

export type RepoReadErrorClass = 'UpstreamUnavailable' | 'CommitNotFound' | 'CommitMismatch';
export class RepoReadError extends Error {
  constructor(readonly errorClass: RepoReadErrorClass, message: string) { super(message); this.name = errorClass; }
}

export const COMMIT_PATTERN = /^[0-9a-f]{40}$/;
const SPARSE_PATHS = ['/frontend/src/', '/frontend/public/index.html'];
const FETCH_TIMEOUT_MS = 120_000;
const GIT_TIMEOUT_MS = 30_000;

/** A folder on disk that already holds the commit's files (repo root, so frontend/src is under it). */
export function directorySource(root: string, commit: string): SourceTree {
  const abs = (p: string): string => path.join(root, ...p.split('/'));
  return {
    commit,
    readText: (p) => { try { return readFileSync(abs(p), 'utf8'); } catch { return null; } },
    isFile: (p) => { try { return statSync(abs(p)).isFile(); } catch { return false; } },
  };
}

async function git(cwd: string, args: string[], timeout = GIT_TIMEOUT_MS): Promise<string> {
  const { stdout } = await run('git', ['-C', cwd, ...args], { timeout, maxBuffer: 4 * 1024 * 1024 });
  return String(stdout).trim();
}

/**
 * Clone one commit into a temporary folder, hand it to `use`, then delete the folder whatever happens.
 * `repoUrl` comes from config (DESIGN_TOKEN_DRIFT_REPO_URL), never from the caller.
 */
export async function withFetchedCommit<T>(repoUrl: string, commit: string, use: (tree: SourceTree) => Promise<T> | T): Promise<T> {
  if (!COMMIT_PATTERN.test(commit)) throw new RepoReadError('CommitNotFound', 'A scan needs one full 40-character commit id.');
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'dtds-'));
  try {
    try {
      await git(dir, ['init', '-q']);
      await git(dir, ['remote', 'add', 'origin', repoUrl]);
      await git(dir, ['-c', 'protocol.version=2', 'fetch', '-q', '--depth', '1', '--filter=blob:none', 'origin', commit], FETCH_TIMEOUT_MS);
      await git(dir, ['sparse-checkout', 'set', '--no-cone', ...SPARSE_PATHS], FETCH_TIMEOUT_MS);
      await git(dir, ['-c', 'advice.detachedHead=false', 'checkout', '-q', 'FETCH_HEAD'], FETCH_TIMEOUT_MS);
    } catch (e: unknown) {
      const text = e instanceof Error ? e.message : String(e);
      if (/not our ref|couldn't find remote ref|no such remote ref|unadvertised object/i.test(text)) {
        throw new RepoReadError('CommitNotFound', `Commit ${commit} is not on the platform repository.`);
      }
      throw new RepoReadError('UpstreamUnavailable', 'The platform repository could not be read right now.');
    }
    const head = await git(dir, ['rev-parse', 'HEAD']);
    if (head !== commit) throw new RepoReadError('CommitMismatch', `Asked for ${commit} but read ${head}.`);
    return await use(directorySource(dir, commit));
  } finally {
    await fsp.rm(dir, { recursive: true, force: true }).catch((e: unknown) => {
      // The scan's answer stands; only the temp folder is left behind. Logged so it can be cleaned.
      console.warn(JSON.stringify({
        timestamp: new Date().toISOString(), level: 'warn', service: 'backend', event: 'design_token_drift_scan_cleanup_failed',
        outcome: 'partial', error_class: e instanceof Error ? e.constructor.name : 'UnknownError', context: { dir },
      }));
    });
  }
}
