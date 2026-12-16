/** One structured log line for the private-cohort module. Never pass a token or an email address. */
export function log(level: 'info' | 'warn' | 'error', event: string, outcome: string, context: Record<string, unknown>, err?: unknown): void {
  const line = JSON.stringify({
    timestamp: new Date().toISOString(), level, service: 'backend', event, outcome,
    ...(err ? { error_class: (err as Error)?.name || 'UnknownError', detail: String((err as Error)?.message || '').slice(0, 200) } : {}),
    context,
  });
  if (level === 'info') console.info(line); else if (level === 'warn') console.warn(line); else console.error(line);
}
