/**
 * A multi-chapter campaign written as a spec file (2026-12-06, session CC-20261125-k4vd).
 *
 * The builder caps a sequence at 12 steps, so a 21-email series is three campaigns of 7 steps
 * chained by settings.on_complete (move only quiet people to the next chapter's campaign_key).
 * The spec carries the dynamic prompts (one system prompt, one ai_instructions per step); the
 * prompt text itself lives outside this public repo and is passed to scripts/upsertCampaignChapters.
 *
 * Pure: validates and plans. The script does the writes.
 */
import { z } from 'zod';
import { launchSchema } from './campaignChapterLaunch';

const step = z.object({
  delay_days: z.number().int().min(0).max(120),
  subject: z.string().trim().min(1).max(120),
  step_goal: z.string().trim().min(1).max(300),
  ai_instructions: z.string().trim().min(20).max(6000),
  ai_tone: z.string().trim().min(1).max(40).default('consultative'),
});

const chapter = z.object({
  name: z.string().trim().min(3).max(200),
  campaign_key: z.string().regex(/^[a-z0-9_]{3,80}$/),
  description: z.string().trim().max(1000).default(''),
  steps: z.array(step).min(1).max(12),
});

export const chapterSpecSchema = z.object({
  type: z.enum(['executive_outreach', 'cold_outbound']),
  system_prompt: z.string().trim().min(100).max(20000),
  /** Shared settings for every chapter (prompt_profile, allowed_links, ali_signature, sender...). */
  settings: z.record(z.string(), z.unknown()),
  chapters: z.array(chapter).min(1).max(6),
  /** Optional: what the activation gate needs (sender, objective, governance). See campaignChapterLaunch. */
  launch: launchSchema.optional(),
}).superRefine((spec, ctx) => {
  if (spec.launch && !/\d/.test(JSON.stringify(spec.settings.stop_rule ?? ''))) {
    ctx.addIssue({ code: 'custom', message: 'launch needs settings.stop_rule with a numeric threshold', path: ['settings', 'stop_rule'] });
  }
  const keys = new Set<string>();
  spec.chapters.forEach((c, ci) => {
    if (keys.has(c.campaign_key)) ctx.addIssue({ code: 'custom', message: `duplicate campaign_key ${c.campaign_key}`, path: ['chapters', ci] });
    keys.add(c.campaign_key);
    c.steps.forEach((s, si) => {
      if (si === 0) return;
      const gap = s.delay_days - c.steps[si - 1].delay_days;
      if (gap < 2) ctx.addIssue({ code: 'custom', message: `chapter ${ci + 1} step ${si + 1}: steps must be at least 2 days apart`, path: ['chapters', ci, 'steps', si] });
    });
  });
});

export type ChapterSpec = z.infer<typeof chapterSpecSchema>;

export interface ChapterPlan {
  campaign_key: string;
  name: string;
  description: string;
  sequence_name: string;
  steps: Array<Record<string, unknown>>;
  settings: Record<string, unknown>;
}

/** What each chapter's campaign and sequence should look like; the last chapter just ends. */
export function planChapters(spec: ChapterSpec): ChapterPlan[] {
  return spec.chapters.map((c, i) => {
    const next = spec.chapters[i + 1];
    return {
      campaign_key: c.campaign_key,
      name: c.name,
      description: c.description,
      sequence_name: `${c.name} (sequence)`,
      steps: c.steps.map((s) => ({
        delay_days: s.delay_days,
        channel: 'email',
        subject: s.subject,
        body_template: '',
        ai_instructions: s.ai_instructions,
        ai_tone: s.ai_tone,
        step_goal: s.step_goal,
        max_attempts: 1,
        fallback_channel: null,
      })),
      settings: {
        ...spec.settings,
        campaign_key: c.campaign_key,
        on_complete: next
          ? { action: 'move', move_to_campaign_key: next.campaign_key, only_quiet: true }
          : { action: 'remove' },
      },
    };
  });
}
