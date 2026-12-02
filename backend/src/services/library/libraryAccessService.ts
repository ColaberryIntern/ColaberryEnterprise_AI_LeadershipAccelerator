import { QueryTypes, type Sequelize, type Transaction } from 'sequelize';
import { sequelize as defaultDb } from '../../config/database';
import { DEFAULT_TOOL_GRANT_APPROVERS } from '../agentDomain/approverConfiguration';
import type { BoardIdentity } from '../board/boardIdentity';
import { createInternshipLookup, decideLibraryAccess, parseLibraryApprovers, parseLibraryGate, type LibraryAccess, type LibraryGate } from './libraryAccess';
import { createLinkedPeople, type LinkedPeople, type PeopleQuery } from './libraryPeople';

/**
 * The one server function every Library read uses (LB2.3, CC-20261201-hn2n): it places the signed-in person and returns
 * their role, whether they may use the Library, and the audiences they may see (libraryAccess.ts). It runs on every request,
 * with no cache (D1), and wires the two import-free files to the real database and settings:
 *
 *   identity            the board's own BoardIdentity for the sign-in email (requireBoard resolves it on every call)
 *   linked group        libraryPeople.linkedPeople(email, transaction)
 *   internship states   every application on the group's enrollments
 *   settings            BOARD_LIBRARY_AUDIENCE (gate) and BOARD_LIBRARY_APPROVERS (default DEFAULT_TOOL_GRANT_APPROVERS)
 *
 * Failure: a failed or unclear lookup never throws. The person is treated as an intern (unless a board approver), and one
 * structured warning names the reason, the link and an internal id, never an email.
 */

/** Adapts a Sequelize instance to the import-free files' query function (SELECT rows, optional transaction). */
export function sequelizePeopleQuery(db: Sequelize = defaultDb): PeopleQuery {
  return async <T extends object>(sql: string, replacements: Record<string, unknown>, transaction?: Transaction | null): Promise<T[]> =>
    db.query<T>(sql, { replacements, type: QueryTypes.SELECT, transaction: transaction ?? undefined });
}

export interface LibrarySettings { gate: LibraryGate; libraryApprovers: string[] }

export function librarySettings(env: NodeJS.ProcessEnv = process.env): LibrarySettings {
  return { gate: parseLibraryGate(env.BOARD_LIBRARY_AUDIENCE), libraryApprovers: parseLibraryApprovers(env.BOARD_LIBRARY_APPROVERS, DEFAULT_TOOL_GRANT_APPROVERS) };
}

export interface LibraryAccessResult extends LibraryAccess {
  /** The linked group (D1), for callers that compare identities (LB2.5) or need the group's records. */
  linked: LinkedPeople;
}

type Options = { db?: Sequelize; env?: NodeJS.ProcessEnv; transaction?: Transaction | null; log?: (line: string) => void };

export async function libraryAccessFor(identity: Pick<BoardIdentity, 'email' | 'known' | 'isApprover' | 'sections'>, opts: Options = {}): Promise<LibraryAccessResult> {
  const query = sequelizePeopleQuery(opts.db);
  const settings = librarySettings(opts.env);
  const linked = await createLinkedPeople(query)(identity.email, opts.transaction);
  const internship = linked.clear
    ? await createInternshipLookup(query)(linked.records.enrollment, opts.transaction)
    : { ok: false as const, sqlCode: 'skipped' };
  const access = decideLibraryAccess({ identity, libraryApprovers: settings.libraryApprovers, linked, internship, gate: settings.gate });
  if (!linked.clear || !internship.ok) {
    const context = !linked.clear ? { source: 'linked_people', reason: linked.reason, ...linked.detail } : { source: 'internship_lookup', sqlCode: internship.ok ? undefined : internship.sqlCode };
    (opts.log ?? ((l: string) => console.warn(l)))(JSON.stringify({ timestamp: new Date().toISOString(), level: 'warn', service: 'backend',
      event: 'library_identity_unclear', outcome: 'partial', error_class: 'IdentityUnclear', context: { role: access.role, ...context } }));
  }
  return { ...access, linked };
}
