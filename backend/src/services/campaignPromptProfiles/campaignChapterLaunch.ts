/**
 * Launch rules for chained chapter campaigns (2026-12-07, session CC-20261125-k4vd).
 *
 * Ali: "Ok go ahead and set it up". A chapter campaign goes live only through the activation
 * gate (campaignActivationGate): approved on the record, a sender profile, a send limit, a
 * numeric stop rule, governance limits, a tracking link, and two human sign-offs. This module
 * holds the pure decisions the setup script makes; the script does the writes.
 *
 * Order matters: a person who finishes chapter N is moved only into an ACTIVE chapter N+1
 * (campaignMembership.resolveTarget), so chapters are activated last-first.
 */
import { z } from 'zod';

const rate = z.number().positive().max(100);

export const launchSchema = z.object({
  /** Sender profile, matched on both address and display name (several profiles share ali@). */
  sender_email: z.string().email(),
  sender_name: z.string().trim().min(1).max(120),
  objective: z.string().trim().min(3).max(300),
  destination_path: z.string().regex(/^\/[a-z0-9\-/]*$/),
  governance: z.object({
    max_unsubscribe_rate: rate,
    max_bounce_rate: rate,
    max_sms_failure_rate: rate,
    min_open_rate: rate,
    min_reply_rate: rate,
    ramp_profile: z.object({
      phase_sizes: z.array(z.number().int()).min(1).max(10),
      advance_threshold: z.number().min(0).max(100),
      hold_threshold: z.number().min(0).max(100),
      evaluation_window_hours: z.number().positive(),
    }),
  }),
});
export type LaunchSpec = z.infer<typeof launchSchema>;

/** The two gate checks only a person can sign. */
export const ATTESTABLE = ['claims_approved', 'dry_run_reviewed'] as const;
export type Attestable = typeof ATTESTABLE[number];

export function parseAttestations(raw: string | undefined): Attestable[] {
  const ids = (raw || '').split(',').map((s) => s.trim()).filter(Boolean);
  const bad = ids.filter((id) => !(ATTESTABLE as readonly string[]).includes(id));
  if (bad.length) throw new Error(`cannot attest ${bad.join(', ')}: only ${ATTESTABLE.join(', ')}`);
  return ids as Attestable[];
}

/** What to do about approval for a campaign in this approval state. */
export function approvalStep(approvalStatus: string | null | undefined, approving: boolean): 'submit' | 'approve' | 'none' {
  const s = approvalStatus || 'draft';
  if (s === 'draft') return 'submit';
  if (s === 'pending_approval' && approving) return 'approve';
  return 'none';
}

/** Activation order: the last chapter first, so every move target is already active. */
export function activationOrder<T extends { campaign_key: string }>(chapters: T[]): T[] {
  return [...chapters].reverse();
}

/** The stored sign-off: who, when, and the words that authorized it. */
export function attestationValue(by: string, note: string, now: Date): { by: string; at: string; note: string } {
  if (!by.includes('@')) throw new Error('--by must be the approver email');
  if (note.trim().length < 5) throw new Error('--note must say what authorized the sign-off');
  return { by, at: now.toISOString(), note: note.trim().slice(0, 500) };
}
