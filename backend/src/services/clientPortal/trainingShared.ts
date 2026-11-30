/**
 * AI training seats (EP3.2), pieces staff and client code share.
 *
 * Sending an invite reuses the quiet business-account invite (clientTeamWrites.inviteColleague: a sign-in link, never a
 * password; the colleague joins the training roster with the portal role asked for). inviteMembers only emails on the
 * FIRST roster insert, so a repeated send can never email twice. If the send throws (account or roster creation failed)
 * the caller puts the invite back to pending. A mail-server failure does not throw: inviteMembers logs it as non-fatal.
 * No automatic retry: staff or the client try again.
 */
export class TrainingRefused extends Error {
  readonly name = 'TrainingRefused';
  constructor(message: string, readonly status: 400 | 404 | 409 | 503) { super(message); }
}

export const TRAINING_URL = '/portal/today';

/** Lower-case, trimmed: invites and roster rows are compared this way (the unique index is on lower(email)). */
export const normEmail = (e: string): string => e.trim().toLowerCase();

/** A seat is free when the people already learning plus invites already sent (and not yet on the roster) are below the count. */
export function hasFreeSeat(seats: number, learners: number, sentNotYetLearning: number): boolean {
  return learners + sentNotYetLearning < seats;
}

export type InviteRole = 'contributor' | 'viewer';

export async function sendTrainingInvite(orgId: string, inviterEnrollmentId: string, email: string, role: InviteRole = 'viewer'): Promise<void> {
  const { inviteColleague } = await import('./clientTeamWrites');
  await inviteColleague(orgId, inviterEnrollmentId, { email, role });
}

export function logTraining(event: string, outcome: 'success' | 'failure', context: Record<string, unknown>, errorClass?: string): void {
  const line = JSON.stringify({ timestamp: new Date().toISOString(), level: outcome === 'success' ? 'info' : 'error', service: 'client-portal', event, outcome, ...(errorClass ? { error_class: errorClass } : {}), context });
  if (outcome === 'failure') console.error(line); else console.log(line);
}
