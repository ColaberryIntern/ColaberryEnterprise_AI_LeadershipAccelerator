import { useEffect, useState } from 'react';
import { fetchGovContracts, GovContractCard, GovContractAssignedIntern } from '../../services/adminGovContractsApi';
import { parseDeadline, countdownTo } from '../../pages/admin/govDeadline';

/**
 * The gov contracts to show as per-contract sub-items under the admin left-nav "Interns → Gov
 * Contracts" node. Backed by GET /api/admin/gov-contracts (fetchGovContracts), which is already
 * row-scoped server-side: an owner/admin (broad) gets every pursuit, a scoped caller only their own.
 *
 * `enabled` is the caller's `canSection('gov_contracts')` — the hook fetches ONLY for a viewer who
 * holds the section, so the one extra request never fires for a role that cannot see the node anyway.
 * Fail-soft: any error (no access, offline, 503) leaves the list empty and the node is dropped.
 */
export function useAdminGovContractsNav(enabled: boolean): GovContractCard[] {
  const [cards, setCards] = useState<GovContractCard[]>([]);
  useEffect(() => {
    if (!enabled) { setCards([]); return; }
    let live = true;
    fetchGovContracts()
      .then((r) => { if (live) setCards(r.projects); })
      .catch(() => { /* no gov access / offline — leave the node hidden */ });
    return () => { live = false; };
  }, [enabled]);
  return cards;
}

/** One left-nav sub-item per contract that has a build. `owner` is the assigned active intern; `daysLeft` is the
 *  whole days to the close date (the always-visible KPI badge), or null when no close date is resolvable yet. */
export interface AdminGovNavEntry { key: string; label: string; to: string; owner?: string; daysLeft: number | null; }

/** Whole days remaining to the contract's close date, or null when there is no resolvable date. Past dates are
 *  already filtered out of the nav (closeDatePast), so a shown entry's daysLeft is >= 0. */
function daysLeftOf(closeDate: string | null): number | null {
  if (!closeDate) return null;
  const parsed = parseDeadline(closeDate);
  if (!parsed) return null;
  const cd = countdownTo(parsed.ms, Date.now());
  return cd.past ? null : cd.days;
}

/** True when a contract's close date has passed. Unknown (null) ≠ expired, so a contract with no
 *  resolvable date stays visible rather than being silently hidden. */
function closeDatePast(closeDate: string | null): boolean {
  if (!closeDate) return false;
  const parsed = parseDeadline(closeDate);
  return parsed ? countdownTo(parsed.ms, Date.now()).past : false;
}

/** An active intern, or a staff member building it themselves. */
function hasBuilder(c: GovContractCard): boolean {
  return c.hasActiveIntern || (c.staffBuilders?.length ?? 0) > 0;
}

/** The owner line: the assigned active intern, or "First +N" when more than one is assigned. */
function ownerLabel(interns: GovContractAssignedIntern[]): string | undefined {
  if (!interns || interns.length === 0) return undefined;
  const first = interns[0].name;
  return interns.length > 1 ? `${first} +${interns.length - 1}` : first;
}

/**
 * Map the admin gov-contract cards to nav sub-items, showing ONLY contracts that (1) have a build
 * (`deliveryProjectId` — an early-stage pursuit has no intern cockpit, so a sub-item would 404), (2) have
 * at least one ACTIVE intern assigned (`hasActiveIntern`) OR a staff member building it themselves
 * (`staffBuilders`, so a contract Ali takes on does not vanish from his sidebar; the server sends none on a passed-on
 * no_bid pursuit, so "Not bidding" removes a staff-built contract too), and (3) have not passed their close date. Each
 * links to the admin read-only cockpit at /admin/internship/gov-contract/:deliveryProjectId (a child of
 * /admin/internship, so it inherits the `internship` route gate; the backend endpoint is the real
 * `gov_contracts` gate). The owner (the assigned active intern) rides on the entry so the nav makes clear
 * who owns the tasks. Label falls back to the pursuit key when there is no title.
 */
export function adminGovContractNavEntries(cards: GovContractCard[]): AdminGovNavEntry[] {
  return cards
    .filter((c) => !!c.deliveryProjectId && hasBuilder(c) && !closeDatePast(c.closeDate))
    .map((c) => ({
      key: c.deliveryProjectId as string,
      label: c.title || c.key,
      to: `/admin/internship/gov-contract/${c.deliveryProjectId}`,
      // Interns own the tasks when there are any; otherwise the staff member building it is the owner.
      owner: ownerLabel(c.assignedInterns?.length ? c.assignedInterns : (c.staffBuilders ?? [])),
      daysLeft: daysLeftOf(c.closeDate),
    }));
}

/**
 * The contracts the list above leaves out, shown under a collapsed "Inactive" sub-list in the sidebar only (Ali,
 * 2026-12-23: "also show inactive"). Same cockpit link, so only contracts with a build qualify (an early pursuit has
 * no cockpit and would 404). The second line says why it is inactive: "Closed" when the close date has passed,
 * otherwise "No active builder". No days-left badge: a closed contract has none and an unbuilt one is not racing it.
 * Campus HQ does not read this; it keeps the active list only (adminSubNav.ts subNavEntries).
 */
export function adminGovContractInactiveEntries(cards: GovContractCard[]): AdminGovNavEntry[] {
  return cards
    .filter((c) => !!c.deliveryProjectId && (!hasBuilder(c) || closeDatePast(c.closeDate)))
    .map((c) => ({
      key: c.deliveryProjectId as string,
      label: c.title || c.key,
      to: `/admin/internship/gov-contract/${c.deliveryProjectId}`,
      owner: closeDatePast(c.closeDate) ? 'Closed' : 'No active builder',
      daysLeft: null,
    }));
}
