/**
 * Create or update a chained, multi-chapter campaign from a spec file, as DRAFTS.
 *
 * Built for the Enterprise cold "Red Carpet Pilot" series (2026-12-06, session CC-20261125-k4vd):
 * 21 AI-written emails as three 7-step campaigns, each moving only quiet people to the next.
 * The spec (prompts included) is passed as a path and is never committed (public repo).
 *
 * Safe by design: rehearses unless --apply; never enrolls a lead; never changes the status,
 * approval or schedule of an existing campaign (a new one is created as 'draft'); keyed on
 * settings.campaign_key and the sequence name, so running it twice changes nothing.
 *
 * Run (backend container): node dist/scripts/upsertCampaignChapters.js /tmp/spec.json [--apply]
 */
import fs from 'fs';
import { QueryTypes } from 'sequelize';
import { connectDatabase, sequelize } from '../config/database';
import '../models';
import { Campaign, FollowUpSequence } from '../models';
import { chapterSpecSchema, planChapters } from '../services/campaignPromptProfiles/campaignChapterSpec';

async function run(): Promise<void> {
  const [file] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  const apply = process.argv.includes('--apply');
  if (!file) throw new Error('usage: upsertCampaignChapters.js <spec.json> [--apply]');
  const parsed = chapterSpecSchema.safeParse(JSON.parse(fs.readFileSync(file, 'utf8')));
  if (!parsed.success) throw new Error(`spec rejected: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  const spec = parsed.data;
  const plans = planChapters(spec);

  await connectDatabase();
  for (const p of plans) {
    const [hit] = await sequelize.query<{ id: string }>(
      `SELECT id FROM campaigns WHERE settings->>'campaign_key' = :key ORDER BY created_at ASC LIMIT 1`,
      { replacements: { key: p.campaign_key }, type: QueryTypes.SELECT },
    );
    const existing = hit ? await Campaign.findByPk(hit.id) : null;
    const seq = await FollowUpSequence.findOne({ where: { name: p.sequence_name } });
    const action = existing ? 'update' : 'create';
    console.log(JSON.stringify({ event: 'chapter_plan', apply, action, campaign_key: p.campaign_key, name: p.name, steps: p.steps.length, sequence: seq ? 'update' : 'create' }));
    if (!apply) continue;

    await sequelize.transaction(async (t) => {
      const sequence = seq
        ? await seq.update({ steps: p.steps as any, description: p.description, is_active: true }, { transaction: t })
        : await FollowUpSequence.create({ name: p.sequence_name, description: p.description, is_active: true, steps: p.steps } as any, { transaction: t });
      if (existing) {
        await existing.update({
          description: p.description,
          ai_system_prompt: spec.system_prompt,
          sequence_id: sequence.id,
          settings: { ...(existing.settings || {}), ...p.settings },
        }, { transaction: t });
      } else {
        await Campaign.create({
          name: p.name,
          description: p.description,
          type: spec.type,
          status: 'draft',
          channel: 'email',
          sequence_id: sequence.id,
          ai_system_prompt: spec.system_prompt,
          channel_config: { email: { enabled: true, daily_limit: 50 }, voice: { enabled: false }, sms: { enabled: false } },
          settings: p.settings,
        } as any, { transaction: t });
      }
    });
    console.log(JSON.stringify({ event: 'chapter_written', campaign_key: p.campaign_key, action }));
  }
  if (!apply) console.log('Rehearsal only. Re-run with --apply to write.');
}

run().then(() => process.exit(0)).catch((err) => {
  console.error(JSON.stringify({ event: 'upsert_campaign_chapters_failed', error_class: err?.name || 'Error', message: err?.message }));
  process.exit(1);
});
