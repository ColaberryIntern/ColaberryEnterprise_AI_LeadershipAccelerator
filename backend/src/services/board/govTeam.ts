/**
 * The gov team on the Tab Board (CC-20261201-4x3a, Ali 2026-12-02): "Allow Ram, myself, Kes, Sharath to see Gov Contracts. The
 * Brief to see where things stand will be open to them and if they click on the project, they can open up their own tab ...
 * we should all share the same Basecamp once it's been assigned so our different perspectives all meet in one place."
 *
 * So: every approver plus BOARD_GOV_TEAM_EMAILS (comma list; default Ali, Ram, Kes and the gov lead) sees every live gov
 * contract and every vetted bid, opens their Briefs (with the bid decision), opens their own tab (tabs live on each person's
 * own machine, so nobody's tab is tied to anyone else's) and is assigned on the contract's ONE shared Basecamp list.
 * Not widened: intern-request approvals stay with the approvers (TOOL_GRANT_APPROVERS), and pricing/approval answers on a
 * contract's needs stay approver-only.
 */
export const DEFAULT_GOV_LEAD = 'sharath@colaberry.com';
export const DEFAULT_GOV_TEAM = ['ali@colaberry.com', 'ram@colaberry.com', 'kes@colaberry.com'];
const norm = (e: unknown): string => String(e ?? '').trim().toLowerCase();

/** The gov lead (BOARD_GOV_LEAD_EMAIL, default Sharath). */
export function govLeadEmail(): string { return norm(process.env.BOARD_GOV_LEAD_EMAIL || DEFAULT_GOV_LEAD); }

/** The configured team, lower-case, each once; the gov lead is always on it. */
export function govTeamEmails(env: NodeJS.ProcessEnv = process.env): string[] {
  const raw = String(env.BOARD_GOV_TEAM_EMAILS ?? '').split(',').map(norm).filter((e) => e.includes('@'));
  return [...new Set([...(raw.length ? raw : DEFAULT_GOV_TEAM), govLeadEmail()])];
}

/**
 * GV1.4 (Ali, 2026-12-08: "I don't want Kes to decide the bids. Leave Kes out of this right now"). Who may assign a gov bid
 * or record bid / pass: GOV_DECIDERS (comma separated, trimmed, lower-cased), ali@colaberry.com when unset or empty.
 * Deliberately NOT the approver list (which admits Kes). Moved here from boardRouteKit in GP1 so the board identity can
 * carry isGovDecider; boardRouteKit re-exports it and requireGovDecider uses it unchanged.
 */
export function govDeciders(raw: string | undefined = process.env.GOV_DECIDERS): string[] {
  const list = (raw || '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
  return list.length ? list : ['ali@colaberry.com'];
}

/** Pure given the list. An approver is always on the gov team. */
export function isGovTeam(email: string, isApprover: boolean, team: readonly string[] = govTeamEmails()): boolean {
  return isApprover || team.includes(norm(email));
}
