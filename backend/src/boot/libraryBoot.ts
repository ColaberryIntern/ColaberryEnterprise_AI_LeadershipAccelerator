import { ensureLibrarySchema, libraryReadiness } from '../db/ensureLibrarySchema';

/**
 * Shared Library at boot (LB2.1, CC-20261201-hn2n): create its tables, then check every table, index, CHECK rule and
 * trigger (C17). Called from boardBoot.ts after the board's own tables. Never throws, and never touches the board's own
 * readiness: a missing or weakened Library object makes ONLY the Library routes answer 503 (LB2.4 builds them), and the rest
 * of the board keeps working. Logs name what is wrong, never any data.
 */
let ready = false;
let problems: string[] = ['the Library has not started yet'];

export const libraryReady = (): boolean => ready;
export const libraryProblemsNow = (): string[] => [...problems];

/** For tests and for a later re-check: set what readiness found. */
export function setLibraryReady(value: boolean, found: string[] = []): void { ready = value; problems = value ? [] : found; }

export async function startLibrary(deps: { ensure?: () => Promise<void>; check?: () => Promise<{ ready: boolean; problems: string[] }> } = {}): Promise<void> {
  const ensure = deps.ensure || (() => ensureLibrarySchema());
  const check = deps.check || (() => libraryReadiness());
  try {
    await ensure();
    const r = await check();
    setLibraryReady(r.ready, r.problems);
    if (!r.ready) {
      console.error(JSON.stringify({ timestamp: new Date().toISOString(), level: 'error', service: 'backend', event: 'library_schema_not_ready',
        outcome: 'failure', error_class: 'SchemaNotReady', context: { problems: r.problems.slice(0, 20) } }));
    }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    setLibraryReady(false, ['the Library could not start: ' + message.slice(0, 160)]);
    console.error(JSON.stringify({ timestamp: new Date().toISOString(), level: 'error', service: 'backend', event: 'library_boot_failed',
      outcome: 'failure', error_class: err instanceof Error ? err.name : 'UnknownError', context: { message: message.slice(0, 200) } }));
  }
}
