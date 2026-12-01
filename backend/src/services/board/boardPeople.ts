/**
 * Who asked, by name (Ali, 2026-11-30: "name is important to me"; CC-20261130-u0st). A request row keeps only the
 * requester's email. The name comes from what the platform already holds, first match wins: their enrollment, then
 * their admin login, then their platform identity.
 *
 * Failure: a name is a label, never a gate. If the lookup fails it is logged without the emails and the caller gets no
 * names, so the queue still loads and the board shows the email instead. No retry: the board asks again in a minute.
 */
type NameRow = { email: string; name: string };
export type NameQuery = (emails: string[]) => Promise<NameRow[]>;

export const NAMES_SQL = `
  SELECT email, name FROM (
    SELECT lower(email) AS email, full_name AS name, 1 AS rank, created_at FROM enrollments WHERE lower(email) IN (:emails)
    UNION ALL
    SELECT lower(email), display_name, 2, NULL FROM admin_users WHERE lower(email) IN (:emails)
    UNION ALL
    SELECT lower(primary_email), display_name, 3, NULL FROM platform_identities WHERE lower(primary_email) IN (:emails)
  ) n
  WHERE trim(coalesce(name, '')) <> ''
  ORDER BY rank, created_at DESC NULLS LAST`;

const sqlNames: NameQuery = async (emails) => {
  const { sequelize } = await import('../../config/database');
  const [rows] = await sequelize.query(NAMES_SQL, { replacements: { emails } });
  return rows as NameRow[];
};

const key = (identity: unknown): string => String(identity ?? '').trim().toLowerCase();

/** A lookup from a requester identity (any case) to their name, or undefined when there is none on record. */
export async function requesterNames(identities: readonly unknown[], query: NameQuery = sqlNames): Promise<(identity: unknown) => string | undefined> {
  const emails = [...new Set(identities.map(key).filter((e) => e.includes('@')))];
  const names = new Map<string, string>();
  if (emails.length > 0) {
    try {
      for (const row of await query(emails)) {
        const name = String(row.name ?? '').replace(/\s+/g, ' ').trim();
        if (name && !names.has(key(row.email))) names.set(key(row.email), name);
      }
    } catch (err) {
      console.warn(JSON.stringify({ timestamp: new Date().toISOString(), level: 'warn', service: 'backend', event: 'board_requester_names_failed',
        outcome: 'failure', error_class: (err as Error)?.name ?? 'UnknownError', context: { people: emails.length } }));
    }
  }
  return (identity) => names.get(key(identity));
}
