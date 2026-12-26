/**
 * An Explorer who writes to us stops getting automated email (Ali, 2026-12-26: Maya emails "all
 * explorers every 3 days until they opt out and reach out").
 *
 * "Reached out" = any inbound message from them in the communication log since they became an
 * Explorer (their journey profile's created_at). Mandrill inbound replies land there
 * (`mandrillWebhookController` -> `logCommunication`, direction 'inbound'). Before this, a reply was
 * recorded and classified but did not pause the 3-day cadence: only an unsubscribe, a conversion or
 * an accepted admissions handoff did.
 *
 * The pause does not lift on its own. A person answers them; the automated cadence stays off for
 * that Explorer. Used in two places from the same SQL, so they cannot drift:
 *   - the send guard (`explorerSendGuards.ts`, block 'replied'): nothing leaves for them
 *   - the nightly draft selection (`explorerDailyBudget.ts`): no draft is paid for
 */

/** Lead ids are bound as `:leadId`. True when the lead wrote to us since joining Explorer. */
export const REPLIED_SINCE_JOINING_SQL = `EXISTS (
  SELECT 1 FROM communication_logs c
   WHERE c.lead_id = :leadId AND c.direction = 'inbound'
     AND c.created_at >= COALESCE(
       (SELECT MIN(p.created_at) FROM explorer_journey_profiles p WHERE p.lead_id = :leadId),
       'epoch'::timestamptz))`;

/** The same rule as a join predicate over a column holding the lead id, for set queries. */
export function repliedSinceJoiningFor(leadIdColumn: string): string {
  if (!/^[a-z_][a-z0-9_.]*$/i.test(leadIdColumn)) throw new Error('repliedSinceJoiningFor: bad column name');
  return REPLIED_SINCE_JOINING_SQL.split(':leadId').join(leadIdColumn);
}
