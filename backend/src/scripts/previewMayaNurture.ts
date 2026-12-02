/**
 * READ-ONLY shadow report for Maya's 3-day nurture audience (Ali, 2026-12-01).
 *
 * Ali chose "build exclusion, run in shadow first", so this answers the volume question with data
 * instead of an estimate. It SELECTs, prints a funnel, and exits. It composes nothing, queues
 * nothing, writes nothing and sends nothing - there is no write statement and no transport import
 * in this file, which is the point of it existing separately from any send path.
 *
 * Usage (prod container, read-only):
 *   docker exec accelerator-backend node dist/scripts/previewMayaNurture.js
 *   docker exec accelerator-backend node dist/scripts/previewMayaNurture.js --cadence 7 --sample 20
 *   docker exec accelerator-backend node dist/scripts/previewMayaNurture.js --new-since 30
 *
 * `--new-since N` answers the question Ali actually asked second: "we are not backfilling, just
 * the new emails moving forward - what would that volume be like". It restricts the population to
 * Explorers whose profile was created in the last N days, which is the forward-only arrival rate.
 *
 * ── WHY THE RULE IS APPLIED IN TYPESCRIPT AND NOT IN SQL ────────────────────
 *
 * The exclusions could all be WHERE clauses. They are not, because then the rule that decides who
 * gets mail would live in a string in a script, be untestable at its boundaries, and drift from
 * whatever the eventual send path uses. `nurtureAudience.ts` is the one statement of the rule, it
 * is unit-tested at the 2-day / 3-day boundary, and this script is only the reader that feeds it.
 * The SQL below therefore fetches FACTS, never verdicts.
 *
 * ── THIS REPORT GOT SMALLER ON 2026-12-02, AND THAT WAS THE POINT ───────────
 *
 * The first version omitted `leads.consent_contact`, which `evaluateSend` enforces at compose time.
 * 973 of 1,308 Explorers have it false, so of the 810 the rule called eligible, 589 (72.7%) would
 * have been blocked and 221 would have composed. The report overstated reach about 3.7x. Nothing
 * improper would have been sent; the defect was in the reporting, which is its own kind of harm.
 *
 * ── PAID MEANS MONEY ────────────────────────────────────────────────────────
 *
 * `has_paid_enrollment` is `amount_paid > 0 OR payment_status = 'paid'`, never the mere existence
 * of an enrollment row. All 1,306 Explorers hold an ACTIVE enrollment and 29 have paid, so the
 * other reading makes this report print zero every time - which it did, before the rule was fixed.
 *
 * ── ADDRESSES ARE MASKED ────────────────────────────────────────────────────
 *
 * The sample prints `ab***@domain`, because a report pasted into chat or a ticket must not carry
 * contact details. The counts are the deliverable; the sample only shows the rule picked plausible
 * people.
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
  has_contact_consent: boolean;
  has_paid_enrollment: boolean;
  has_active_subscription: boolean;
  in_any_campaign: boolean;
  last_contacted_at: Date | null;
}

/**
 * Facts only, over the EXPLORER population. Every join is an EXISTS so one person stays one row
 * however many enrollments, subscriptions or campaign memberships they have - a plain JOIN here
 * would multiply people and silently inflate every count in the report.
 *
 * `{{WINDOW}}` is replaced with a created_at predicate or with nothing. It is the only
 * interpolation, it is built from a validated integer, and no user input reaches this string.
 */
const AUDIENCE_SQL = `
  SELECT p.lead_id,
         l.email,
         l.status AS lead_status,
         EXISTS (SELECT 1 FROM unsubscribe_events u WHERE u.lead_id = p.lead_id) AS has_unsubscribe_event,
         COALESCE(l.consent_contact, false) AS has_contact_consent,
         EXISTS (
           SELECT 1 FROM enrollments e
            WHERE (e.lead_id = p.lead_id OR lower(e.email) = lower(l.email))
              AND (COALESCE(e.amount_paid, 0) > 0 OR e.payment_status = 'paid')
         ) AS has_paid_enrollment,
         EXISTS (
           SELECT 1 FROM subscriptions s
             JOIN enrollments e2 ON e2.id = s.enrollment_id
            WHERE (e2.lead_id = p.lead_id OR lower(e2.email) = lower(l.email))
              AND s.status = 'active'
         ) AS has_active_subscription,
         EXISTS (SELECT 1 FROM campaign_leads cl WHERE cl.lead_id = p.lead_id) AS in_any_campaign,
         p.last_contacted_at
    FROM explorer_journey_profiles p
    JOIN leads l ON l.id = p.lead_id
   {{WINDOW}}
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
  not_an_explorer: 'not an Explorer',
  no_email: 'no email address',
  unsubscribed: 'unsubscribed',
  no_contact_consent: 'no contact consent (leads.consent_contact)',
  paid: 'has PAID (money, not a signup)',
  in_any_campaign: 'in ANY campaign',
  contacted_recently: 'contacted inside the cadence',
};

async function run(): Promise<void> {
  const cadence = argInt('--cadence', NURTURE_CADENCE_DAYS);
  const sampleSize = argInt('--sample', 10);
  const newSince = argInt('--new-since', 0);
  const now = new Date();

  await connectDatabase();

  const sql = AUDIENCE_SQL.replace(
    '{{WINDOW}}',
    newSince > 0 ? `WHERE p.created_at > NOW() - INTERVAL '${newSince} days'` : '',
  );
  const rows = await sequelize.query<Row>(sql, { type: QueryTypes.SELECT });
  const people: NurtureCandidate[] = rows.map((r) => ({
    leadId: r.lead_id,
    email: r.email,
    // Every row comes from `explorer_journey_profiles`, so this is true by construction. It is
    // still carried rather than hardcoded, because the rule owns the base population and a future
    // query that widens it must be caught by the rule, not by a reader noticing.
    isExplorer: true,
    leadStatus: r.lead_status,
    hasUnsubscribeEvent: !!r.has_unsubscribe_event,
    // COALESCE to false in the SQL, not here: an absent consent flag is not consent.
    hasContactConsent: !!r.has_contact_consent,
    hasPaidEnrollment: !!r.has_paid_enrollment,
    hasActiveSubscription: !!r.has_active_subscription,
    inAnyCampaign: !!r.in_any_campaign,
    lastContactedAt: r.last_contacted_at ? new Date(r.last_contacted_at) : null,
  }));

  const f = nurtureFunnel(people, now, cadence);
  const scope = newSince > 0 ? `NEW Explorers of the last ${newSince} days` : 'ALL Explorers';

  console.log('');
  console.log(`MAYA NURTURE - SHADOW AUDIENCE REPORT   cadence ${cadence} days   ${now.toISOString()}`);
  console.log(`SCOPE: ${scope}`);
  console.log('NOTHING IS SENT, QUEUED OR WRITTEN BY THIS SCRIPT.');
  console.log('');
  console.log(`  Explorers read                    ${String(f.total).padStart(7)}`);
  for (const reason of NURTURE_EXCLUSIONS) {
    if (reason === 'not_an_explorer') continue; // true by construction here
    console.log(`  minus ${LABELS[reason].padEnd(50)} ${String(f.excluded[reason]).padStart(7)}`);
  }
  console.log(`  ${'='.repeat(58)}`);
  console.log(`  WOULD BE CONTACTED THIS RUN       ${String(f.due).padStart(7)}`);
  console.log('');

  const sum = Object.values(f.excluded).reduce((a, b) => a + b, 0) + f.due;
  console.log(`  parts sum to the whole: ${sum === f.total ? 'YES' : `NO (${sum} vs ${f.total})`}`);
  if (newSince > 0) {
    const perDay = f.due / newSince;
    console.log(`  eligible arrivals per day:        ${perDay.toFixed(2)}`);
    console.log('  projected daily send with NO exit (population / cadence):');
    for (const d of [30, 90, 180, 365]) {
      console.log(`    day ${String(d).padStart(3)}: ${Math.round((perDay * d) / cadence)} emails/day`);
    }
  } else {
    console.log(`  one full pass would be ${Math.round(f.due / cadence)} emails/day at this cadence`);
  }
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
