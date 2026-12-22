/**
 * Race a promise against a deadline. The rejection is named `TimeoutError`, which `classifyError`
 * reports as `TimeoutError`, so a caller logs a stable error_class without its own mapping.
 *
 * The timer is always cleared, so a settled promise never leaves a pending handle behind (which
 * would keep a jest worker or a shutting-down process alive).
 *
 * Three file-local copies of this exist (enterpriseIntakeSchedule, govAssignServer,
 * caseSourceAdapter), each throwing its own error class. They are left as they are; new code uses
 * this one.
 */
export class TimeoutError extends Error {
  constructor(what: string, ms: number) {
    super(`${what} timed out after ${ms} ms`);
    this.name = 'TimeoutError';
  }
}

export function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new TimeoutError(what, ms)), ms);
  });
  return Promise.race([p, deadline]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}
