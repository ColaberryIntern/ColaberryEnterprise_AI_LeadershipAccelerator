/**
 * Post the first Brief (PDF + HTML) on every existing Tab Board ticket that has not had one.
 *
 * Ali, 2026-12-02: "We should post the brief on the ticket for all internship projects". New tickets get their Brief the
 * moment they open (services/board/boardBriefTicket, key `brief:initial`); this backfills the ones opened before that.
 * Idempotent: the same `brief:initial` key, so a rerun (or a ticket opened from the board meanwhile) posts nothing twice.
 * One ticket at a time; a failure is reported and the run moves on (its claim is released, so a rerun retries it).
 *
 * Run (prod backend container): `node dist/scripts/postInitialBoardBriefs.js` (plan: lists what it would post)
 *                               `node dist/scripts/postInitialBoardBriefs.js --apply`
 */
import { connectDatabase } from '../config/database';
import '../models';

export async function main(argv: string[]): Promise<number> {
  const apply = argv.includes('--apply');
  await connectDatabase();
  const { listTickets, postedKeys } = await import('../services/board/ticketStore');
  const { postBrief } = await import('../services/board/boardBriefTicket');
  const tickets = await listTickets();
  let posted = 0, skipped = 0, failed = 0;
  for (const t of tickets) {
    if ((await postedKeys(t.id)).has('brief:initial')) { skipped += 1; continue; }
    if (!apply) { console.log(JSON.stringify({ event: 'would_post', type: t.subjectType, id: t.subjectId, url: t.url })); continue; }
    try {
      const out = await postBrief(t.subjectType, t.subjectId, 'initial', 'board-backfill');
      if (out === 'posted') posted += 1; else skipped += 1;
      console.log(JSON.stringify({ event: 'brief_backfill', type: t.subjectType, id: t.subjectId, outcome: out }));
    } catch (err) {
      failed += 1;
      console.error(JSON.stringify({ event: 'brief_backfill_failed', type: t.subjectType, id: t.subjectId, error_class: (err as Error)?.name ?? 'UnknownError', message: (err as Error)?.message?.slice(0, 200) }));
    }
  }
  console.log(JSON.stringify({ event: 'brief_backfill_done', mode: apply ? 'apply' : 'plan', tickets: tickets.length, posted, skipped, failed }));
  return failed ? 1 : 0;
}

if (require.main === module) {
  main(process.argv.slice(2)).then((code) => process.exit(code)).catch((err) => {
    console.error(JSON.stringify({ event: 'brief_backfill_crashed', error_class: (err as Error)?.name ?? 'UnknownError', message: (err as Error)?.message?.slice(0, 200) }));
    process.exit(1);
  });
}
