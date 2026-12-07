/**
 * Create, update and (step by step) launch a chained, multi-chapter campaign from a spec file.
 *
 * Built for the Enterprise cold "Red Carpet Pilot" series (2026-12-06, session CC-20261125-k4vd):
 * 21 AI-written emails as three 7-step campaigns, each moving only quiet people to the next.
 * The spec (prompts included) is passed as a path and is never committed (public repo).
 *
 * Every write needs --apply (otherwise it rehearses and prints the plan). Each step is its own
 * flag so a human decides each one; running any step twice changes nothing:
 *   --apply                      create/update the chapters as drafts; with spec.launch, also set
 *                                the sender profile, objective, destination, governance limits,
 *                                and submit each for approval
 *   --approve-by <admin email>   approve chapters that are pending approval (records who)
 *   --attest a,b --by <email> --note "<what authorized it>"
 *                                record sign-offs for the gate (claims_approved, dry_run_reviewed)
 *   --activate                   activate through the activation gate, last chapter first; stops
 *                                at the first chapter the gate blocks and prints why
 *   --only key1,key2             limit any step to these campaign_keys
 *   --enroll-ids 1,2,3           with --only <one key>: enroll these leads into that ACTIVE chapter,
 *                                each checked with checkLeadSendable first
 * Enrolls nobody unless --enroll-ids is given.
 *
 * Run (backend container): node dist/scripts/upsertCampaignChapters.js /tmp/spec.json [flags]
 */
import fs from 'fs';
import { QueryTypes } from 'sequelize';
import { connectDatabase, sequelize } from '../config/database';
import '../models';
import { Campaign, FollowUpSequence } from '../models';
import { chapterSpecSchema, planChapters, ChapterPlan, ChapterSpec } from '../services/campaignPromptProfiles/campaignChapterSpec';
import { activationOrder, approvalStep, attestationValue, parseAttestations } from '../services/campaignPromptProfiles/campaignChapterLaunch';

const argv = process.argv.slice(2);
const flag = (name: string): boolean => argv.includes(name);
const opt = (name: string): string | undefined => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
const out = (event: string, data: Record<string, unknown> = {}): void => console.log(JSON.stringify({ event, ...data }));

async function findCampaign(key: string): Promise<Campaign | null> {
  const [hit] = await sequelize.query<{ id: string }>(
    `SELECT id FROM campaigns WHERE settings->>'campaign_key' = :key ORDER BY created_at ASC LIMIT 1`,
    { replacements: { key }, type: QueryTypes.SELECT },
  );
  return hit ? Campaign.findByPk(hit.id) : null;
}

async function upsertChapter(spec: ChapterSpec, p: ChapterPlan, apply: boolean): Promise<void> {
  const existing = await findCampaign(p.campaign_key);
  const seq = await FollowUpSequence.findOne({ where: { name: p.sequence_name } });
  const action = existing ? 'update' : 'create';
  out('chapter_plan', { apply, action, campaign_key: p.campaign_key, name: p.name, steps: p.steps.length, sequence: seq ? 'update' : 'create' });
  if (!apply) return;
  await sequelize.transaction(async (t) => {
    const sequence = seq
      ? await seq.update({ steps: p.steps as any, description: p.description, is_active: true }, { transaction: t })
      : await FollowUpSequence.create({ name: p.sequence_name, description: p.description, is_active: true, steps: p.steps } as any, { transaction: t });
    if (existing) {
      await existing.update({ description: p.description, ai_system_prompt: spec.system_prompt, sequence_id: sequence.id, settings: { ...(existing.settings || {}), ...p.settings } }, { transaction: t });
    } else {
      await Campaign.create({
        name: p.name, description: p.description, type: spec.type, status: 'draft', channel: 'email', sequence_id: sequence.id,
        ai_system_prompt: spec.system_prompt, settings: p.settings,
        channel_config: { email: { enabled: true, daily_limit: 50 }, voice: { enabled: false }, sms: { enabled: false } },
      } as any, { transaction: t });
    }
  });
  out('chapter_written', { campaign_key: p.campaign_key, action });
}

/** Sender, objective, destination and governance limits; then submit a draft for approval. */
async function prepareLaunch(spec: ChapterSpec, key: string): Promise<void> {
  const launch = spec.launch!;
  const campaign = await findCampaign(key);
  if (!campaign) throw new Error(`${key}: not found`);
  const [profile] = await sequelize.query<{ id: string }>(
    `SELECT id FROM sender_profiles WHERE LOWER(from_email) = LOWER(:e) AND from_name = :n ORDER BY created_at ASC LIMIT 1`,
    { replacements: { e: launch.sender_email, n: launch.sender_name }, type: QueryTypes.SELECT },
  );
  if (!profile) throw new Error(`${key}: no sender profile "${launch.sender_name}" <${launch.sender_email}>`);
  await campaign.update({ sender_profile_id: profile.id, objective: launch.objective, destination_path: launch.destination_path, channel: 'email' } as any);
  const g = launch.governance;
  await sequelize.query(
    `INSERT INTO campaign_governance_configs (id, campaign_id, ramp_profile, max_unsubscribe_rate, max_bounce_rate, max_sms_failure_rate, min_open_rate, min_reply_rate, updated_by, created_at, updated_at)
     VALUES (gen_random_uuid(), :id, CAST(:ramp AS jsonb), :u, :b, :s, :o, :r, 'upsertCampaignChapters', NOW(), NOW())
     ON CONFLICT (campaign_id) DO UPDATE SET ramp_profile = EXCLUDED.ramp_profile, max_unsubscribe_rate = EXCLUDED.max_unsubscribe_rate,
       max_bounce_rate = EXCLUDED.max_bounce_rate, max_sms_failure_rate = EXCLUDED.max_sms_failure_rate, min_open_rate = EXCLUDED.min_open_rate,
       min_reply_rate = EXCLUDED.min_reply_rate, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
    { replacements: { id: campaign.id, ramp: JSON.stringify(g.ramp_profile), u: g.max_unsubscribe_rate, b: g.max_bounce_rate, s: g.max_sms_failure_rate, o: g.min_open_rate, r: g.min_reply_rate } },
  );
  if (approvalStep(campaign.approval_status, false) === 'submit') {
    const { submitForApproval } = await import('../services/campaignApprovalService');
    await submitForApproval(campaign.id);
  }
  out('chapter_launch_prepared', { campaign_key: key, sender_profile_id: profile.id });
}

async function approve(key: string, adminEmail: string): Promise<void> {
  const campaign = await findCampaign(key);
  if (!campaign) throw new Error(`${key}: not found`);
  if (approvalStep(campaign.approval_status, true) !== 'approve') { out('chapter_approve_skipped', { campaign_key: key, approval_status: campaign.approval_status }); return; }
  const [admin] = await sequelize.query<{ id: string }>(`SELECT id FROM admin_users WHERE LOWER(email) = LOWER(:e) LIMIT 1`, { replacements: { e: adminEmail }, type: QueryTypes.SELECT });
  if (!admin) throw new Error(`no admin user ${adminEmail}`);
  const { approveCampaign } = await import('../services/campaignApprovalService');
  await approveCampaign(campaign.id, admin.id);
  out('chapter_approved', { campaign_key: key, approved_by: adminEmail });
}

async function attest(key: string, ids: string[], value: Record<string, string>): Promise<void> {
  const campaign = await findCampaign(key);
  if (!campaign) throw new Error(`${key}: not found`);
  for (const id of ids) {
    await sequelize.query(
      `UPDATE campaigns SET settings = COALESCE(settings, '{}'::jsonb) || jsonb_build_object('activation_gate',
         COALESCE(settings->'activation_gate', '{}'::jsonb) || jsonb_build_object(CAST(:key AS text), CAST(:val AS jsonb))), updated_at = NOW()
       WHERE id = :id`,
      { replacements: { key: id, val: JSON.stringify(value), id: campaign.id } },
    );
  }
  out('chapter_attested', { campaign_key: key, ids, by: value.by });
}

/** Activate through the gate. Returns false (and prints the blockers) when the gate refuses. */
async function activate(key: string): Promise<boolean> {
  const campaign = await findCampaign(key);
  if (!campaign) throw new Error(`${key}: not found`);
  if (campaign.status === 'active') { out('chapter_already_active', { campaign_key: key }); return true; }
  const { activateCampaign } = await import('../services/campaignService');
  try {
    await activateCampaign(campaign.id);
    out('chapter_activated', { campaign_key: key });
    return true;
  } catch (err: any) {
    out('chapter_activation_blocked', { campaign_key: key, error_class: err?.name || 'Error', blockers: err?.report?.blockers ?? [err?.message] });
    return false;
  }
}

/**
 * Enroll named leads into ONE chapter (the series entry point). Refuses unless the chapter is
 * active (enrolling into a draft books nothing). Each lead must pass checkLeadSendable first;
 * enrollLeadsInCampaign then applies one-campaign-at-a-time and skips anyone already enrolled.
 */
async function enroll(key: string, leadIds: number[]): Promise<void> {
  const campaign = await findCampaign(key);
  if (!campaign) throw new Error(`${key}: not found`);
  if (campaign.status !== 'active') throw new Error(`${key}: is ${campaign.status}; activate it before enrolling`);
  const { checkLeadSendable } = await import('../services/communicationSafetyService');
  const ok: number[] = [];
  for (const id of leadIds) {
    const s = await checkLeadSendable(id, 'email');
    if (s.sendable) ok.push(id); else out('lead_not_sendable', { lead_id: id, reason: s.reason });
  }
  if (ok.length === 0) return;
  const { enrollLeadsInCampaign } = await import('../services/campaignService');
  const results = await enrollLeadsInCampaign(campaign.id, ok);
  for (const r of results) out('lead_enrolled', { campaign_key: key, lead_id: r.leadId, status: r.status, error: r.error });
}

async function run(): Promise<void> {
  const file = argv[0] && !argv[0].startsWith('--') ? argv[0] : '';
  if (!file) throw new Error('usage: upsertCampaignChapters.js <spec.json> [--apply] [--approve-by e] [--attest a,b --by e --note n] [--activate] [--only k1,k2] [--enroll-ids 1,2]');
  const apply = flag('--apply');
  const parsed = chapterSpecSchema.safeParse(JSON.parse(fs.readFileSync(file, 'utf8')));
  if (!parsed.success) throw new Error(`spec rejected: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  const spec = parsed.data;
  const only = (opt('--only') || '').split(',').map((s) => s.trim()).filter(Boolean);
  const plans = planChapters(spec).filter((p) => only.length === 0 || only.includes(p.campaign_key));
  const attestIds = parseAttestations(opt('--attest'));
  const attestValue = attestIds.length ? attestationValue(opt('--by') || '', opt('--note') || '', new Date()) : null;

  await connectDatabase();
  for (const p of plans) await upsertChapter(spec, p, apply);
  if (!apply) { out('rehearsal_only', { next: 'add --apply to write' }); return; }
  if (spec.launch) for (const p of plans) await prepareLaunch(spec, p.campaign_key);
  const approver = opt('--approve-by');
  if (approver) for (const p of plans) await approve(p.campaign_key, approver);
  if (attestValue) for (const p of plans) await attest(p.campaign_key, attestIds, attestValue);
  if (flag('--activate')) {
    for (const p of activationOrder(plans)) {
      if (!(await activate(p.campaign_key))) { out('activation_stopped', { at: p.campaign_key }); break; }
    }
  }
  const enrollIds = (opt('--enroll-ids') || '').split(',').map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n > 0);
  if (enrollIds.length) {
    if (plans.length !== 1) throw new Error('--enroll-ids needs --only <one campaign_key> (the chapter people start in)');
    await enroll(plans[0].campaign_key, enrollIds);
  }
}

run().then(() => process.exit(0)).catch((err) => {
  console.error(JSON.stringify({ event: 'upsert_campaign_chapters_failed', error_class: err?.name || 'Error', message: err?.message }));
  process.exit(1);
});
