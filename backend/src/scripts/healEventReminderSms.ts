/**
 * Heal Open House event-reminder rows whose texts were frozen OFF at sign-up.
 *
 * On 2026-12-03, 85 day-of Open House texts were cancelled as brand_preference_denies.
 * Each person had an event_reminder preference row the SYSTEM wrote at sign-up
 * (source open_house_registration*) with sms_allowed=false, decided before consent
 * capture finished and never revisited, while their texting consent allowed texts.
 * grantEventReminderPermission now re-evaluates on every registration; this script
 * fixes the rows that already exist.
 *
 * Only system-written rows are touched, only sms_allowed false -> true, and only when
 * consent allows texting NOW (mayContactByPhone). Rows a person chose are never read
 * for change. Idempotent: a second run finds 0. Prints counts only (no phones/emails).
 *
 * Run (inside the backend container):
 *   node dist/scripts/healEventReminderSms.js                 # dry run: counts only
 *   node dist/scripts/healEventReminderSms.js --apply         # upgrade; writes /tmp/heal_event_reminder_<ts>.json
 *   node dist/scripts/healEventReminderSms.js --revert <file> # set those rows back to sms_allowed=false
 */
import fs from 'fs';
import { QueryTypes } from 'sequelize';
import { sequelize } from '../config/database';
import {
  EVENT_REMINDER_CATEGORY, EVENT_REMINDER_PERMISSION_SOURCE, mayContactByPhone, upgradeSystemSmsIfAllowed,
} from '../services/openHouseEventReminderPermission';

export interface HealCandidate { id: string; lead_id: number; tenant_id: string; brand_id: string; phone: string | null }
export interface HealReport { candidates: number; eligible: number; upgraded: number; upgradedIds: string[] }

const SOURCE_PREFIX = `${EVENT_REMINDER_PERMISSION_SOURCE}%`;

export async function findCandidates(): Promise<HealCandidate[]> {
  return sequelize.query<HealCandidate>(
    `SELECT cp.id::text AS id, cp.lead_id, cp.tenant_id, cp.brand_id, l.phone
       FROM communication_preferences cp JOIN leads l ON l.id = cp.lead_id
      WHERE cp.category = :category AND cp.source LIKE :prefix AND cp.sms_allowed IS FALSE
      ORDER BY cp.lead_id`,
    { replacements: { category: EVENT_REMINDER_CATEGORY, prefix: SOURCE_PREFIX }, type: QueryTypes.SELECT },
  );
}

/** Dry run unless apply is true. */
export async function runHeal(apply: boolean): Promise<HealReport> {
  const rows = await findCandidates();
  const report: HealReport = { candidates: rows.length, eligible: 0, upgraded: 0, upgradedIds: [] };
  for (const r of rows) {
    if (!(await mayContactByPhone('sms', Number(r.lead_id), r.phone))) continue;
    report.eligible++;
    if (!apply) continue;
    if (await upgradeSystemSmsIfAllowed({ leadId: Number(r.lead_id), tenantId: r.tenant_id, brandId: r.brand_id, phone: r.phone })) {
      report.upgraded++;
      report.upgradedIds.push(r.id);
    }
  }
  return report;
}

/** Undo an --apply: set exactly those rows back, only if still system-written and still on. */
export async function revertHeal(ids: string[]): Promise<number> {
  if (!ids.length) return 0;
  const [, affected] = await sequelize.query(
    `UPDATE communication_preferences SET sms_allowed = FALSE, updated_at = NOW()
      WHERE id::text IN (:ids) AND sms_allowed IS TRUE AND source LIKE :prefix AND category = :category`,
    { replacements: { ids, prefix: SOURCE_PREFIX, category: EVENT_REMINDER_CATEGORY }, type: QueryTypes.UPDATE },
  ) as unknown as [unknown, number];
  return Number(affected);
}

async function main(argv: string[]): Promise<void> {
  const revertAt = argv.indexOf('--revert');
  if (revertAt >= 0) {
    const file = argv[revertAt + 1];
    if (!file) throw new Error('--revert needs the file written by --apply');
    const { ids } = JSON.parse(fs.readFileSync(file, 'utf8')) as { ids: string[] };
    console.log(JSON.stringify({ event: 'heal_event_reminder_sms_revert', requested: ids.length, reverted: await revertHeal(ids) }));
    return;
  }
  const apply = argv.includes('--apply');
  const report = await runHeal(apply);
  let file: string | null = null;
  if (apply && report.upgradedIds.length) {
    file = `/tmp/heal_event_reminder_${Date.now()}.json`;
    fs.writeFileSync(file, JSON.stringify({ ids: report.upgradedIds, prior: { sms_allowed: false }, at: new Date().toISOString() }));
  }
  console.log(JSON.stringify({ event: 'heal_event_reminder_sms', mode: apply ? 'apply' : 'dry_run', candidates: report.candidates, eligible: report.eligible, upgraded: report.upgraded, revert_file: file }));
}

if (require.main === module) {
  main(process.argv.slice(2))
    .then(() => process.exit(0))
    .catch((err) => { console.error(JSON.stringify({ event: 'heal_event_reminder_sms', outcome: 'failure', error_class: err?.name || 'Error', message: String(err?.message || '').slice(0, 200) })); process.exit(1); });
}
