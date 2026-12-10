// Shared by the board's Basecamp readers and posters (CC-20261205-sch1, EI4b): one time budget for a read, and one way to
// name an error for a warn line. Before this, govBcFeed.ts, govProgressStore.ts and intakeBcFeed.ts each had their own
// copy (CLAUDE.md: three copies is the threshold).
//   within(p, ms, onTimeout?)  p, or a rejection once ms have passed (a FeedTimeout, name 'TimeoutError', unless the
//                              caller names its own). The timer is cleared either way and never holds the process open.
//                              It does not cancel p: a late answer is ignored.
//   errorClassOf(err, opts)    a stable class for a log line, never the message (which may carry a URL or a name).
//                              Callers kept their exact former rules through opts:
//                                snake (default true): read error_class first (our services' SourceError shape);
//                                plainError (default true): a bare name 'Error' counts as a class;
//                                fallback (default 'UnknownError'): when nothing names it.
// Failure: neither function throws on its own; within only passes on p's rejection or its own timeout.

export class FeedTimeout extends Error {
  constructor(message = 'Basecamp read over budget') { super(message); this.name = 'TimeoutError'; }
}

export async function within<T>(p: Promise<T>, ms: number, onTimeout: () => Error = () => new FeedTimeout()): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const t = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(onTimeout()), ms); timer.unref?.(); });
  try { return await Promise.race([p, t]); } finally { if (timer) clearTimeout(timer); }
}

export interface ErrorClassOpts { snake?: boolean; plainError?: boolean; fallback?: string }

export function errorClassOf(err: unknown, opts: ErrorClassOpts = {}): string {
  const { snake = true, plainError = true, fallback = 'UnknownError' } = opts;
  const e = err as { error_class?: string; errorClass?: string; name?: string } | null | undefined;
  const name = e?.name && (plainError || e.name !== 'Error') ? e.name : '';
  return (snake ? e?.error_class : '') || e?.errorClass || name || fallback;
}
