/**
 * Compliance rules (AO7.3, kit demo/Compliance.html). PURE.
 *
 *   mayOpenDocuments  compliance documents open ONLY for named staff (the admissions_ops_compliance_staff setting, an
 *                     email list owner/admin edit) and for the owner, who keeps the list. Never the agent. Holding the
 *                     admissions_ops section is not enough.
 *   daysUntil         a deadline counted in Central calendar days, so a DST change never moves a due date by a day
 *   invoiceView       an invoiced enrollment's age and whether a payment was found
 *   renderLetter      a verification letter from a Knowledge template: every {{field}} it uses fills from records. A
 *                     field with no record value REFUSES the letter, naming the field; nothing is blanked or guessed.
 */
export const LETTER_FIELDS = ['student_name', 'program', 'attended', 'sessions', 'start_date', 'end_date', 'completion_pct', 'today'] as const;
export type LetterField = typeof LETTER_FIELDS[number];
export type LetterValues = Partial<Record<LetterField, string | null>>;

export function mayOpenDocuments(caller: { actor: 'agent' | 'person'; email: string | null; mgmtRole?: string }, named: string[]): boolean {
  if (caller.actor === 'agent' || !caller.email) return false;
  if (caller.mgmtRole === 'owner') return true;
  return named.map((n) => n.trim().toLowerCase()).includes(caller.email.trim().toLowerCase());
}

/** Calendar days from today (Central, YYYY-MM-DD) to a due DATE. Negative = overdue. UTC midnights, so DST cannot skew. */
export function daysUntil(due: string, todayCentral: string): number {
  return Math.round((Date.parse(`${due}T00:00:00Z`) - Date.parse(`${todayCentral}T00:00:00Z`)) / 86_400_000);
}

export function dueLabel(days: number): string {
  if (days < 0) return `${-days} day${days === -1 ? '' : 's'} overdue`;
  if (days === 0) return 'Due today';
  return `Due in ${days} day${days === 1 ? '' : 's'}`;
}

export function invoiceView(i: { payment_status: string; invoiced_on: string }, todayCentral: string) {
  const age = Math.max(0, -daysUntil(i.invoiced_on, todayCentral));
  const found = i.payment_status === 'paid';
  return { age_days: age, payment_found: found, step: found ? 'Nothing to do' : age > 45 ? 'Escalate' : 'Draft a reminder' };
}

export type LetterResult = { ok: true; text: string; fields: LetterField[] } | { ok: false; reason: 'no_template' } | { ok: false; reason: 'missing_fields'; missing: string[] };

/** Fill a template. Unknown placeholders and placeholders with no record value both refuse the letter. */
export function renderLetter(template: string | null, values: LetterValues): LetterResult {
  if (!template || !template.trim()) return { ok: false, reason: 'no_template' };
  const used = [...new Set([...template.matchAll(/\{\{\s*([a-z_]+)\s*\}\}/g)].map((m) => m[1]))];
  const missing = used.filter((f) => !(LETTER_FIELDS as readonly string[]).includes(f) || values[f as LetterField] === null || values[f as LetterField] === undefined || values[f as LetterField] === '');
  if (missing.length) return { ok: false, reason: 'missing_fields', missing };
  const text = template.replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (_m, f: string) => String(values[f as LetterField]));
  return { ok: true, text, fields: used as LetterField[] };
}
