/**
 * SYNAPSE staff onboarding (CC-20261201-4x3a, Ali 2026-12-03): "I want you to create a process for just my employees so I can
 * get them all onboarded." Ali chose: the roster is the @colaberry.com staff (Enterprise staff with a management role), the
 * tracker is a card on his own SYNAPSE, and he sends every invitation and nudge himself (the board only drafts them).
 *
 * Each person is at one of three stages, read from the board's own sign-in table (board_sessions), nothing new stored:
 *   not_signed_in   never finished the SYNAPSE email-code sign-in
 *   signed_in       signed in at some point, but no board check-in in the last LIVE_WEEK_MS
 *   live_this_week  their board checked in within LIVE_WEEK_MS (the "done" state of the process)
 * "Connect your tools" (Gmail, Basecamp) happens inside each person's own Claude account, so the server cannot see it and
 * does not claim to.
 *
 * Visibility: approvers only (the route gates it): names, emails and last-seen times of staff.
 * Failure: a database error propagates (the route answers 500, logged). Read-only, so safe to repeat.
 */
import type { Rows } from './ticketStore';

export const LIVE_WEEK_MS = 7 * 24 * 3_600_000;
export type OnboardStage = 'not_signed_in' | 'signed_in' | 'live_this_week';
/**
 * SYNAPSE 1.73.2 (Ali 2026-12-10: "see which edition they are on and even have a nudge button to get them on the latest
 * version"): version / edition are what the person's newest board said at its last check-in (board_sessions). null = their
 * board never said, i.e. it is older than 1.73.2 or they never signed in. upToDate: compared with `latest` (the published
 * staff build); null when either side is unknown, so the card never calls someone current or behind on a guess.
 */
export interface StaffMember { name: string; email: string; role: string; stage: OnboardStage; lastSeenAt: string | null;
  version: string | null; edition: string | null; upToDate: boolean | null }
export interface StaffOnboarding { people: StaffMember[]; counts: Record<OnboardStage, number>; latest: string | null }

const SEMVER = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
/** Pure. -1 / 0 / 1 for two x.y.z versions, or null when either is not one. */
export function compareVersions(a: string | null | undefined, b: string | null | undefined): -1 | 0 | 1 | null {
  const x = SEMVER.exec(String(a ?? '')), y = SEMVER.exec(String(b ?? ''));
  if (!x || !y) return null;
  for (let i = 1; i <= 3; i++) { const d = Number(x[i]) - Number(y[i]); if (d) return d < 0 ? -1 : 1; }
  return 0;
}

const ORDER: Record<OnboardStage, number> = { not_signed_in: 0, signed_in: 1, live_this_week: 2 };

/** Pure. Only company accounts are on the roster (Ali: "Only @colaberry.com staff"). */
export function isCompanyEmail(email: string | null | undefined): boolean {
  return /^[^@\s]+@colaberry\.com$/i.test(String(email ?? '').trim());
}

/** Pure. Where one person is, from their newest board sign-in and check-in. */
export function stageOf(signedInAt: Date | string | null, lastSeenAt: Date | string | null, now = Date.now()): OnboardStage {
  const seen = lastSeenAt ? new Date(lastSeenAt).getTime() : NaN;
  if (Number.isFinite(seen) && now - seen <= LIVE_WEEK_MS) return 'live_this_week';
  return signedInAt ? 'signed_in' : 'not_signed_in';
}

const defaultRows: Rows = async <T>(sql: string, replacements: Record<string, unknown>) => {
  const { sequelize } = await import('../../config/database');
  const { QueryTypes } = await import('sequelize');
  const out: unknown = await sequelize.query(sql, { replacements, type: QueryTypes.SELECT });
  return out as T[];
};

const iso = (v: Date | string | null) => (v == null ? null : v instanceof Date ? v.toISOString() : new Date(v).toISOString());

/** The roster with each person's stage, not-yet-onboarded first. `viewer` (the approver reading it) is left out. */
export async function loadStaffOnboarding(viewer: string, rows: Rows = defaultRows, now = Date.now(), latest: string | null = null): Promise<StaffOnboarding> {
  const found = await rows<{ email: string; name: string | null; role: string; signed_in_at: Date | string | null; last_seen_at: Date | string | null;
    board_version?: string | null; board_edition?: string | null }>(
    `WITH staff AS (
       SELECT lower(e.email) AS email, max(e.full_name) AS name, max(cm.mgmt_role) AS role
         FROM community_members cm JOIN enrollments e ON e.id = cm.enrollment_id
        WHERE cm.role = 'staff' AND cm.mgmt_role IS NOT NULL AND lower(e.email) LIKE '%@colaberry.com'
        GROUP BY 1)
     SELECT s.email, s.name, s.role, min(b.created_at) AS signed_in_at, max(b.last_seen_at) AS last_seen_at,
            (array_agg(b.board_version ORDER BY b.last_seen_at DESC NULLS LAST) FILTER (WHERE b.board_version IS NOT NULL))[1] AS board_version,
            (array_agg(b.board_edition ORDER BY b.last_seen_at DESC NULLS LAST) FILTER (WHERE b.board_edition IS NOT NULL))[1] AS board_edition
       FROM staff s LEFT JOIN board_sessions b ON lower(b.email) = s.email
      GROUP BY s.email, s.name, s.role`, {});
  const me = viewer.trim().toLowerCase();
  const people = found
    .filter((r) => isCompanyEmail(r.email) && r.email.toLowerCase() !== me)
    .map((r) => ({ name: (r.name || r.email.split('@')[0]).trim(), email: r.email.toLowerCase(), role: r.role,
      stage: stageOf(r.signed_in_at, r.last_seen_at, now), lastSeenAt: iso(r.last_seen_at),
      version: r.board_version ?? null, edition: r.board_edition ?? null,
      upToDate: ((c) => (c === null ? null : c >= 0))(compareVersions(r.board_version, latest)) }))
    .sort((a, b) => ORDER[a.stage] - ORDER[b.stage] || a.name.localeCompare(b.name));
  const counts: Record<OnboardStage, number> = { not_signed_in: 0, signed_in: 0, live_this_week: 0 };
  for (const p of people) counts[p.stage] += 1;
  return { people, counts, latest: SEMVER.test(String(latest ?? '')) ? latest : null };
}
