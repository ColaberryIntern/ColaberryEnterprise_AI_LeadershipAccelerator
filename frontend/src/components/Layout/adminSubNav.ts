import type { NavSubListSource } from './adminNav';
import type { GovContractCard } from '../../services/adminGovContractsApi';
import type { AgentFactoryCard } from '../../services/agentFactoryApi';
import { adminGovContractNavEntries, adminGovContractInactiveEntries } from './useAdminGovContractsNav';
import { adminAgentNavEntries } from './useAdminAgentsNav';

/**
 * C92: the entries of a live sidebar sub-list (adminNav.ts `subLists`), from the raw cards its feed returns. The admin sidebar
 * (cards from /api/admin/...) and the Campus HQ building (the same cards from /api/portal/campus/hq-subnav, computed by the same
 * server functions for the same person) both go through THIS mapping, so a sub-item cannot differ between the two.
 */
export interface NavSubEntry { key: string; label: string; to: string; owner?: string; daysLeft?: number | null }
export interface NavSubCards { gov?: GovContractCard[]; agents?: AgentFactoryCard[] }

export function subNavEntries(source: NavSubListSource, cards: NavSubCards): NavSubEntry[] {
  if (source === 'gov') return adminGovContractNavEntries(cards.gov ?? []);
  if (source === 'agents') return adminAgentNavEntries(cards.agents ?? []).map(({ key, label, to, owner }) => ({ key, label, to, owner }));
  // A source this build does not know yet shows nothing (never a guessed list); the compiler flags it here first.
  const unknown: never = source;
  return unknown;
}

/** The entries a live list keeps out of its main rows, for the admin sidebar's collapsed "Inactive" sub-list only.
 *  Gov contracts have them (closed, or no active builder); the Agents list has none. Campus HQ never reads this. */
export function inactiveSubNavEntries(source: NavSubListSource, cards: NavSubCards): NavSubEntry[] {
  return source === 'gov' ? adminGovContractInactiveEntries(cards.gov ?? []) : [];
}
