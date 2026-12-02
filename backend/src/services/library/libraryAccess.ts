import type { Transaction } from 'sequelize';
import type { BoardIdentity } from '../board/boardIdentity';
import type { LinkedPeople, PeopleQuery } from './libraryPeople';
import type { Audience } from './libraryTypes';

/**
 * Who may use the Shared Library, and which versions they may see (LB2.3, CC-20261201-hn2n; spec sections 5.7 and 8;
 * execution contract C8, C14, the permission table, assumption 2, D1).
 *
 *   role             libraryApprover  on BOARD_LIBRARY_APPROVERS (default DEFAULT_TOOL_GRANT_APPROVERS) AND on the board's
 *                                     approver list (TOOL_GRANT_APPROVERS)
 *                    boardApprover    on the board's approver list only (Kes)
 *                    intern           any email in the linked group (D1) has an internship application in any state except
 *                                     `started`, even one that ended (C14); OR the linked group or the internship lookup
 *                                     failed or is unclear; OR the board knows them but their sign-in email has no
 *                                     management sections
 *                    employee         the sign-in email has management sections, the lookup is clear, and no such application
 *                    unknown          the board does not know the email
 *                    Approvers come first: being on the approver list is the only exception to the intern rule.
 *   canUse           the gate, BOARD_LIBRARY_AUDIENCE: approvers (default; also for a missing, misspelled or unknown value),
 *                    employees or everyone. Approvers pass at any value, employees at employees or everyone, interns at
 *                    everyone, unknown never.
 *   audiences        what the person may see, matched against each LIVE version's own approved_audience (C8):
 *                    approvers and employees both audiences, interns only employees_and_interns, nobody else nothing.
 *                    Someone who cannot use the Library sees nothing (their downloaded items' status is a separate read).
 *
 * The database filter (`liveAudienceFilter`) applies these audiences inside the query, before any data is read.
 * Management sections count only for the sign-in email: `identity.sections` is resolved for that email alone
 * (boardIdentity.ts), and a linked email's sections are never read here.
 *
 * This file imports nothing at run time (libraryImportRule.test.ts enforces it), so the production check runs it as is.
 */

export const LIBRARY_GATES = ['approvers', 'employees', 'everyone'] as const;
export type LibraryGate = (typeof LIBRARY_GATES)[number];
export const LIBRARY_ROLES = ['libraryApprover', 'boardApprover', 'employee', 'intern', 'unknown'] as const;
export type LibraryRole = (typeof LIBRARY_ROLES)[number];

/** Every audience a version can be approved for. Typed against libraryTypes.Audience; a unit test compares it to AUDIENCES. */
export const ALL_AUDIENCES: readonly Audience[] = ['employees', 'employees_and_interns'];
const INTERN_AUDIENCES: readonly Audience[] = ['employees_and_interns'];

/** The one internship state that does not make someone an intern (C14). Every other state does, including ended ones. */
export const NOT_YET_AN_INTERN = 'started';

/** BOARD_LIBRARY_AUDIENCE. Missing, blank, misspelled or unknown means approvers only (spec section 8). Case and spaces are ignored. */
export function parseLibraryGate(raw: unknown): LibraryGate {
  const v = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  return (LIBRARY_GATES as readonly string[]).includes(v) ? (v as LibraryGate) : 'approvers';
}

/**
 * BOARD_LIBRARY_APPROVERS (comma separated). Empty or blank uses `fallback` (the caller passes DEFAULT_TOOL_GRANT_APPROVERS,
 * assumption 2), never "nobody" and never "everyone". Being listed here is not enough: decideLibraryAccess also requires the
 * board approver list.
 */
export function parseLibraryApprovers(raw: unknown, fallback: readonly string[]): string[] {
  const norm = (s: unknown) => String(s ?? '').trim().toLowerCase();
  const parsed = (typeof raw === 'string' ? raw.split(',') : []).map(norm).filter((s) => s.length > 0);
  return [...new Set(parsed.length ? parsed : fallback.map(norm).filter((s) => s.length > 0))];
}

/** True when this set of application states makes someone an intern for the Library (C14). Unknown states count. */
export function countsAsIntern(states: readonly string[]): boolean {
  return states.some((s) => String(s ?? '').trim() !== NOT_YET_AN_INTERN);
}

export type InternshipLookup = { ok: true; states: string[] } | { ok: false; sqlCode: string };

/**
 * Reads every internship application on the linked group's enrollments (each application belongs to one enrollment, and
 * every enrollment whose email is in the group is in the group, D1 link 1). A failed query is `ok: false`, never a throw.
 */
export function createInternshipLookup(query: PeopleQuery): (enrollmentIds: readonly string[], transaction?: Transaction | null) => Promise<InternshipLookup> {
  return async (enrollmentIds, transaction) => {
    const ids = [...new Set(enrollmentIds.map((i) => String(i ?? '').trim().toLowerCase()).filter(Boolean))];
    if (!ids.length) return { ok: true, states: [] };
    try {
      const rows = await query<{ state: string }>('SELECT state FROM internship_applications WHERE enrollment_id::text IN (:ids)', { ids }, transaction);
      return { ok: true, states: rows.map((r) => String(r.state)) };
    } catch (err) {
      const e = (typeof err === 'object' && err !== null ? err : {}) as { code?: unknown; parent?: { code?: unknown } };
      return { ok: false, sqlCode: String(e.parent?.code ?? e.code ?? 'unknown').slice(0, 8) };
    }
  };
}

export interface LibraryAccessInput {
  identity: Pick<BoardIdentity, 'email' | 'known' | 'isApprover' | 'sections'>;
  /** parseLibraryApprovers(BOARD_LIBRARY_APPROVERS, DEFAULT_TOOL_GRANT_APPROVERS). */
  libraryApprovers: readonly string[];
  linked: LinkedPeople;
  /** The internship lookup on the group's enrollments. Ignored (treated as unclear) when `linked` is unclear. */
  internship: InternshipLookup;
  gate: LibraryGate;
}

export type UnclearSource = 'linked_people' | 'internship_lookup';
export interface LibraryAccess {
  role: LibraryRole;
  canUse: boolean;
  /** The audiences this person may see now; empty when canUse is false. */
  audiences: Audience[];
  /** Set when the person is an intern only because a lookup failed or was unclear (logged without an email). */
  unclear: UnclearSource | null;
}

function roleOf(input: LibraryAccessInput): { role: LibraryRole; unclear: UnclearSource | null } {
  const { identity } = input;
  const email = String(identity.email ?? '').trim().toLowerCase();
  if (identity.isApprover) {
    return { role: input.libraryApprovers.map((a) => a.trim().toLowerCase()).includes(email) ? 'libraryApprover' : 'boardApprover', unclear: null };
  }
  if (!identity.known) return { role: 'unknown', unclear: null };
  if (!input.linked.clear) return { role: 'intern', unclear: 'linked_people' };
  if (!input.internship.ok) return { role: 'intern', unclear: 'internship_lookup' };
  if (countsAsIntern(input.internship.states)) return { role: 'intern', unclear: null };
  return { role: identity.sections.length > 0 ? 'employee' : 'intern', unclear: null };
}

export function passesGate(role: LibraryRole, gate: LibraryGate): boolean {
  if (role === 'libraryApprover' || role === 'boardApprover') return true;
  if (role === 'employee') return gate === 'employees' || gate === 'everyone';
  if (role === 'intern') return gate === 'everyone';
  return false;
}

export function audiencesFor(role: LibraryRole): Audience[] {
  if (role === 'libraryApprover' || role === 'boardApprover' || role === 'employee') return [...ALL_AUDIENCES];
  if (role === 'intern') return [...INTERN_AUDIENCES];
  return [];
}

/** Pure: the role, the gate and what may be seen. Same input, same answer; it reads and writes nothing. */
export function decideLibraryAccess(input: LibraryAccessInput): LibraryAccess {
  const { role, unclear } = roleOf(input);
  const canUse = passesGate(role, input.gate);
  return { role, canUse, audiences: canUse ? audiencesFor(role) : [], unclear };
}

const ALIAS = /^[a-z_][a-z0-9_]{0,30}$/;

/**
 * The SQL condition that lets a row through only when it is an item's LIVE, approved version and its approved audience is
 * one this person may see (C8). Put it in the WHERE clause of every list, read, install, replacement and "used by" query, so
 * the filter runs before any data is read. No audiences means `FALSE`: nothing is read. Values are bound, never inlined.
 */
export function liveAudienceFilter(audiences: readonly string[], alias: { item?: string; version?: string } = {}):
  { sql: string; replacements: { libraryAudiences?: Audience[] } } {
  const i = alias.item ?? 'i';
  const v = alias.version ?? 'v';
  if (!ALIAS.test(i) || !ALIAS.test(v)) throw new Error('liveAudienceFilter: a table alias must be a plain SQL name');
  const allowed = ALL_AUDIENCES.filter((a) => audiences.includes(a));
  if (!allowed.length) return { sql: '(FALSE)', replacements: {} };
  return {
    sql: `(${v}.id = ${i}.live_version_id AND ${v}.status = 'approved' AND ${v}.approved_audience IN (:libraryAudiences))`,
    replacements: { libraryAudiences: allowed },
  };
}
