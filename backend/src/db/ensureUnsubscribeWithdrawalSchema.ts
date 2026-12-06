import { sequelize } from '../config/database';

// Withdrawal columns on the existing `unsubscribe_events` table.
//
// WHY THIS EXISTS, measured 2026-12-06.
//
// `unsubscribe_events` is an append-only compliance audit table, and several
// suppression checks read the mere EXISTENCE of a row in it as "do not contact
// this person". The clearest is `nurtureExclusion()` in
// `services/maya/nurture/nurtureAudience.ts`:
//
//     if (c.leadStatus === 'unsubscribed' || c.hasUnsubscribeEvent) return 'unsubscribed';
//
// That makes the audit trail double as the suppression list, and the two jobs
// pull in opposite directions. A parser defect created rows for 6 people who
// never asked to be unsubscribed: two real prospects (one was trying to RSVP,
// one was asking about job openings) and four staff. Undoing that today would
// mean DELETING audit rows, which destroys the evidence that the mistake
// happened in order to correct it.
//
// So a row gains a way to be marked withdrawn instead. The row stays, carrying
// the reason it was withdrawn and who withdrew it, and suppression checks skip
// withdrawn rows. Nothing is ever deleted, and a future misfire is correctable
// rather than permanent.
//
// `withdrawn_at`     - NULL means the unsubscribe stands. This is the only
//                      column suppression logic needs to read.
// `withdrawn_reason` - why, in prose. Required by convention (the reinstatement
//                      script refuses to write a withdrawal without one) so a
//                      withdrawal can never be a bare unexplained flag.
// `withdrawn_by`     - the actor, e.g. a script name or an admin identifier,
//                      so the correction is as attributable as the original.
//
// Additive only and idempotent, following the ensureAdminUserIdentitySchema.ts
// template: every statement is an ALTER TABLE ... ADD COLUMN IF NOT EXISTS or a
// CREATE INDEX IF NOT EXISTS, individually try/caught so a partial database
// self-heals on the next boot. Never alters or drops an existing column, and
// never touches an existing row: every row already in the table reads as
// `withdrawn_at IS NULL`, which is exactly today's behaviour.
//
// Exported for the idempotency-shape unit test, which asserts every statement
// is a safe additive form before any of them is ever run.
export const UNSUBSCRIBE_WITHDRAWAL_STATEMENTS: string[] = [
  `ALTER TABLE unsubscribe_events ADD COLUMN IF NOT EXISTS withdrawn_at TIMESTAMPTZ`,
  `ALTER TABLE unsubscribe_events ADD COLUMN IF NOT EXISTS withdrawn_reason TEXT`,
  `ALTER TABLE unsubscribe_events ADD COLUMN IF NOT EXISTS withdrawn_by VARCHAR(120)`,
  // Partial index: the suppression check is "does this lead have a row that is
  // still standing", so the index covers only the rows that can suppress.
  `CREATE INDEX IF NOT EXISTS idx_unsub_events_lead_standing
     ON unsubscribe_events (lead_id)
     WHERE withdrawn_at IS NULL`,
];

export async function ensureUnsubscribeWithdrawalSchema(): Promise<void> {
  for (const sql of UNSUBSCRIBE_WITHDRAWAL_STATEMENTS) {
    try {
      await sequelize.query(sql);
    } catch (err: any) {
      console.warn('[DB] unsubscribe withdrawal schema stmt skipped:', err?.message);
    }
  }
  console.log('[DB] unsubscribe-event withdrawal schema ensured');
}
