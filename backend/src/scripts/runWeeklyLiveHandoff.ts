/**
 * Run the Weekly Live same-night handoff (WL9.4) by hand.
 *
 *   node dist/scripts/runWeeklyLiveHandoff.js --dry [--session <uuid>]
 *       What it would post, for each class still waiting. Writes nothing anywhere.
 *   node dist/scripts/runWeeklyLiveHandoff.js --session <uuid> --sandbox <bucket>:<todoId>
 *       Posts the real comment to a sandbox to-do with nobody tagged, and records nothing, so the
 *       class's real handoff still happens. The production check uses this, then trashes the comment.
 *   node dist/scripts/runWeeklyLiveHandoff.js --once
 *       One normal sweep (needs WEEKLY_LIVE_HANDOFF_ENABLED=true).
 */
import { runHandoff, type RunOptions } from '../services/weeklyLive/handoff/handoffJob';

function parse(argv: string[]): RunOptions & { ok: boolean } {
  const at = (flag: string) => { const i = argv.indexOf(flag); return i >= 0 ? argv[i + 1] : undefined; };
  const o: RunOptions & { ok: boolean } = { ok: true, dry: argv.includes('--dry') };
  const session = at('--session');
  if (session) { if (!/^[0-9a-f-]{36}$/i.test(session)) o.ok = false; o.sessionId = session; }
  const sb = at('--sandbox');
  if (sb) {
    const m = sb.match(/^(\d+):(\d+)$/);
    if (!m || !session) o.ok = false; else o.sandbox = { bucket: Number(m[1]), todoId: Number(m[2]) };
  }
  if (!o.dry && !o.sandbox && !argv.includes('--once')) o.ok = false;
  return o;
}

async function main(): Promise<void> {
  const o = parse(process.argv.slice(2));
  if (!o.ok) { console.error('usage: --dry [--session <uuid>] | --session <uuid> --sandbox <bucket>:<todoId> | --once'); process.exit(2); }
  const { sequelize } = await import('../config/database');
  try {
    console.log(JSON.stringify(await runHandoff(o), null, 2));
  } finally {
    await sequelize.close();
  }
}

main().catch((e) => { console.error(`handoff run failed: ${e instanceof Error ? e.name : 'Unknown'}`); process.exit(1); });
