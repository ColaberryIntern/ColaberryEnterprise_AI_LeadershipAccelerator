/**
 * READ-ONLY shadow report for Maya's 3-day nurture audience (Ali, 2026-12-01).
 *
 * Ali chose "build exclusion, run in shadow first" from three options, so this answers the volume
 * question with data instead of an estimate. It SELECTs, prints a funnel, and exits. It composes
 * nothing, queues nothing, writes nothing and sends nothing - there is no write statement and no
 * transport import in this file, which is the point of it existing separately from any send path.
 *
 * Usage (prod container, read-only):
 *   docker exec accelerator-backend node dist/scripts/previewMayaNurture.js
 *   docker exec accelerator-backend node dist/scripts/previewMayaNurture.js --cadence 7 --sample 20
 *
 * ── WHY THE RULE IS APPLIED IN TYPESCRIPT AND NOT IN SQL ────────────────────
 *
 * The exclusions could all be WHERE clauses. They are not, because then the rule that decides who
 * gets mail would live in a string in a script, be untestable at its boundaries, and drift from
 * whatever the eventual send path uses. `nurtureAudience.ts` is the one statement of the rule, it
 * is unit-tested at the 2-day / 3-day boundary, and this script is only the reader that feeds it.
 * The SQL below therefore fetches FACTS, never verdicts.
 *
 * ── ADDRESSES ARE MASKED ────────────────────────────────────────────────────
 *
 * The sample prints `ab***@domain`, because a report pasted into chat or a ticket must not carry
 * contact details. The counts are the deliverable; the sample exists only to show the rule picked
 * plausible people.
 */

import { QueryTypes } from 'sequelize';
import { connectDatabase, sequelize } from '../config/database';
import {
  NURTURE_CADENCE_DAYS, NURTURE_EXCLUSIONS, daysSinceContact, nurtureExclusion, nurtureFunnel,
  type NurtureCandidate, type NurtureExclusion,
} from '../services/maya/nurture/nurtureAudience';

interface Row {
  lead_id: number;
  email: string | null;
  lead_status: string | null;
  has_unsubscribe_event: boolean;
  has_active_enrollment: boolean;
  has_active_subscription: boolean;
  in_running_campaign: boolean;
  last_contacted_at: Date | null;
}

/**
 * Facts only. Every join is an EXISTS so one lead stays one row however many enrollments,
 * subscriptions or campaign memberships they have - a plain JOIN here would multiply people and
 * silently inflate every count in the report.
 */
const AUDIENCE_SQL = `
  SELECT l.id AS lead_id,
         l.email,
         l.status AS lead_status,
         EXISTS (SELECT 1 FROM unsubscribe_events u WHERE u.lead_id = l.id) AS has_unsubscribe_event,
         EXISTS (
           SELECT 1 FROM enrollments e
            WHERE (e.lead_id = l.id OR lower(e.email) = lower(l.email))
              AND e.status = 'active'
         ) AS has_active_enrollment,
         EXISTS (
           SELECT 1 FROM subscriptions s
             JOIN enrollments e2 ON e2.id = s.enrollment_id
            WHERE (e2.lead_id = l.id OR lower(e2.email) = lower(l.email))
              AND s.status = 'active'
         ) AS has_active_subscription,
         EXISTS (
           SELECT 1 FROM campaign_leads cl
             JOIN campaigns c ON c.id = cl.campaign_id
            WHERE cl.lead_id = l.id AND cl.status = 'active' AND c.status = 'active'
         ) AS in_running_campaign,
         p.last_contacted_at
    FROM leads l
    LEFT JOIN explorer_journey_profiles p ON p.lead_id = l.id
`;

const maskEmail = (email: string | null): string => {
  const e = String(email ?? '').trim();
  if (!e || !e.includes('@')) return '(no address)';
  const [user, domain] = e.split('@');
  return `${user.slice(0, 2)}***@${domain}`;
};

function argInt(flag: string, fallback: number): number {
  const i = process.argv.indexOf(flag);
  if (i === -1) return fallback;
  const n = Number(process.argv[i + 1]);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

const LABELS: Record<NurtureExclusion, string> = {
  no_email: 'no email address',
  unsubscribed: 'unsubscribed',
  has_account: 'holds an account (active enrollment or subscription)',
  in_running_campaign: 'in a RUNNING campaign',
  contacted_recently: 'contacted inside the cadence',
};

async function run(): Promise<void> {
  const cadence = argInt('--cadence', NURTURE_CADENCE_DAYS);
  const sampleSize = argInt('--sample', 10);
  const now = new Date();

  await connectDatabase();

  const rows = await sequelize.query<Row>(AUDIENCE_SQL, { type: QueryTypes.SELECT });
  const people: NurtureCandidate[] = rows.map((r) => ({
    leadId: r.lead_id,
    email: r.email,
    leadStatus: r.lead_status,
    hasUnsubscribeEvent: !!r.has_unsubscribe_event,
    hasActiveEnrollment: !!r.has_active_enrollment,
    hasActiveSubscription: !!r.has_active_subscription,
    inRunningCampaign: !!r.in_running_campaign,
    lastContactedAt: r.last_contacted_at ? new Date(r.last_contacted_at) : null,
  }));

  const f = nurtureFunnel(people, now, cadence);

  console.log('');
  console.log(`MAYA NURTURE - SHADOW AUDIENCE REPORT   cadence ${cadence} days   ${now.toISOString()}`);
  console.log('NOTHING IS SENT, QUEUED OR WRITTEN BY THIS SCRIPT.');
  console.log('');
  console.log(`  leads read                        ${String(f.total).padStart(7)}`);
  for (const reason of NURTURE_EXCLUSIONS) {
    console.log(`  minus ${LABELS[reason].padEnd(50)} ${String(f.excluded[reason]).padStart(7)}`);
  }
  console.log(`  ${'='.repeat(58)}`);
  console.log(`  WOULD BE CONTACTED THIS RUN       ${String(f.due).padStart(7)}`);
  console.log('');

  const sum = Object.values(f.excluded).reduce((a, b) => a + b, 0) + f.due;
  console.log(`  parts sum to the whole: ${sum === f.total ? 'YES' : `NO (${sum} vs ${f.total})`}`);
  console.log(`  per-day average at this cadence:  ${Math.round(f.due / cadence)} emails/day`);
  console.log('');

  const due = people.filter((p) => nurtureExclusion(p, now, cadence) === null);
  console.log(`  SAMPLE of the due list (${Math.min(sampleSize, due.length)} of ${due.length}), addresses masked:`);
  for (const p of due.slice(0, sampleSize)) {
    const d = daysSinceContact(p, now);
    console.log(`    lead ${String(p.leadId).padEnd(8)} ${maskEmail(p.email).padEnd(28)} ` +
      `status=${String(p.leadStatus ?? '-').padEnd(12)} last contact ${d === null ? 'never' : `${d}d ago`}`);
  }
  console.log('');
  console.log('  NO COPY EXISTS FOR THIS PROGRAMME YET. The only Maya email template is');
  console.log('  `explorer_welcome`. What these people would be SENT is a separate decision.');
  console.log('');

  await sequelize.close();
}

run()
  .then(() => process.exit(0))
  .catch((err: unknown) => {
    console.error('previewMayaNurture failed:', err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
