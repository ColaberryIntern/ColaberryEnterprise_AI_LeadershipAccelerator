/**
 * IC1.2 backfill (CC-20261205-sch1): open the Basecamp ticket for every OPEN intern request (submitted or approved) that
 * has none yet, so requests filed before tickets opened at filing also show the Ticket link in SYNAPSE.
 *
 *   node dist/scripts/backfillRequestTickets.js --dry     counts and request ids only; writes nothing
 *   node dist/scripts/backfillRequestTickets.js --apply   opens them, one at a time, through openTicketOnFiling
 *
 * Idempotent: it only picks requests with no board_tickets row, and each open goes through ensureRequestTicket (stored
 * ticket, then a legacy ticket found by request id, then a new one), so a second run opens nothing. A failed open is
 * counted and logged; the rest continue. Prints totals and ids only (never titles or names).
 */
import { QueryTypes } from 'sequelize';
import { sequelize } from '../config/database';
import { openTicketOnFiling } from '../services/board/requestTicketOnFiling';

interface Row { id: string; kind: string }

async function main(): Promise<void> {
  const apply = process.argv.includes('--apply');
  if (!apply && !process.argv.includes('--dry')) { console.error('Pass --dry or --apply.'); process.exit(2); }
  const rows = await sequelize.query<Row>(
    `SELECT r.id::text AS id, r.kind FROM agent_domain_change_requests r
      LEFT JOIN board_tickets t ON t.subject_type = 'request' AND t.subject_id = r.id::text
      WHERE r.status IN ('submitted', 'approved') AND t.id IS NULL ORDER BY r.created_at`,
    { type: QueryTypes.SELECT });
  console.log(JSON.stringify({ event: 'backfill_request_tickets', mode: apply ? 'apply' : 'dry', without_ticket: rows.length, ids: rows.map((r) => r.id) }));
  if (!apply) return;
  const tally: Record<string, number> = {};
  for (const r of rows) {
    const out = await openTicketOnFiling({ id: r.id, kind: r.kind });
    const k = out ? out.kind : 'error';
    tally[k] = (tally[k] ?? 0) + 1;
    await new Promise((res) => setTimeout(res, 500)); // gentle on Basecamp's rate limit
  }
  console.log(JSON.stringify({ event: 'backfill_request_tickets_done', tally }));
}

main().then(() => sequelize.close()).catch(async (err) => {
  console.error(JSON.stringify({ event: 'backfill_request_tickets_failed', error_class: (err as Error)?.constructor?.name ?? 'UnknownError', message: (err as Error)?.message }));
  await sequelize.close().catch((e) => console.error(JSON.stringify({ event: 'backfill_close_failed', error_class: (e as Error)?.constructor?.name ?? 'UnknownError' })));
  process.exit(1);
});
