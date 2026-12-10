import type { Audience } from './onlineNow';

/**
 * Work Connect office audience (WC2.1, CC-20261205-sch1; plan A2). In the office, every Colaberry employee sees (and can
 * message) every other employee. Interns keep the rules they already had (their manager, the approvers, their gov team):
 * this audience admits a pair only when BOTH sides are staff, so it never widens what an intern sees or who sees an intern.
 * Audiences OR together (onlineNow.canSeePerson), and canSeePerson already refuses unknown people and yourself.
 * Pure: identities in, yes or no out. Registered once in boardRoutes.ts beside the gov audience.
 */
export const officeAudience: Audience = (viewer, person) => viewer.staff === true && person.staff === true;
