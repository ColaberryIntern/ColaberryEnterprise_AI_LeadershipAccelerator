// ─── Composite Context Graph Service ─────────────────────────────────────────
// Builds a structured, verified context object for AI message generation.
// Grounds the LLM in database facts instead of relying on prompting alone.
// Reduces hallucinations by providing explicit URLs, sender identity, engagement
// history, and previous message content.

import { QueryTypes } from 'sequelize';
import { sequelize } from '../config/database';
import { buildExplorerFactSet } from './explorerGrowth/explorerFactResolver';
import type { EnterpriseColdInputs } from './campaignPromptProfiles/enterpriseColdIndustry';
import { loadEnterpriseColdInputs } from './campaignPromptProfiles/enterpriseColdContext';

export interface CompositeContext {
  /**
   * Explorer Growth OS facts resolved for this learner (plan §11.2, §11.4).
   *
   * OPTIONAL, and its absence is meaningful rather than neutral. Missing means
   * "this is not an Explorer send" and the Explorer fact guard does not apply.
   * PRESENT means every date, price and seat count in the generated copy must
   * appear here or the message is rejected — so an empty fact set is the
   * strictest possible state, not the most permissive one.
   *
   * Consumed by `messageValidatorService` via `explorerGrowth/explorerFactGuard`.
   */
  explorer?: import('./explorerGrowth/explorerFactGuard').ExplorerFactSet;
  lead: {
    name: string;
    firstName: string;
    email: string;
    company: string;
    title: string;
    industry: string;
    phone: string;
    temperature: string;
    pipelineStage: string;
    score: number;
    notes: string;
    /** Enterprise cold profile (2026-12-06): printed in its user prompt; absent on partial contexts. */
    employeeCount?: number | null;
    companySize?: string;
  };
  campaign: {
    name: string;
    type: string;
    senderName: string;
    senderRelationship: string;
    step: number;
    totalSteps: number;
    stepGoal: string;
    /** `settings.prompt_profile` ('enterprise_cold' or ''); see campaignPromptProfiles/enterpriseColdProfile. */
    promptProfile?: string;
    /** `settings.allowed_links`, raw; the profile keeps only https links on enterprise.colaberry.ai. */
    allowedLinks?: unknown;
    /** Enterprise cold profile only (2026-12-07): earlier subjects, this person's industry entry, live case studies. */
    enterpriseCold?: EnterpriseColdInputs;
  };
  engagement: {
    emailsSent: number;
    emailsOpened: number;
    linksClicked: number;
    lastClickedUrl: string | null;
    repliesReceived: number;
    voiceCallsMade: number;
    lastCallOutcome: string | null;
    temperatureTrend: string;
    bookingAttempts: number;
    recentClickedUrls: string[];
  };
  previousMessages: Array<{
    channel: string;
    subject: string;
    bodyPreview: string;
    sentAt: string;
    outcome: string;
  }>;
  allowedUrls: {
    booking: string;
    landingPage: string;
    mainSite: string;
    advisoryTool?: string;
  };
  cohort: {
    name: string;
    startDate: string;
    seatsRemaining: number;
    daysUntilStart: number;
  } | null;
  alumniContext: any | null;
}

export async function buildCompositeContext(
  leadId: number,
  campaignId: string,
  stepIndex: number,
): Promise<CompositeContext> {
  const [
    leadRows,
    campaignRows,
    prevMessages,
    engagementRows,
    tempHistory,
    cohortRows,
    bookingClicks,
    explorerProfileRows,
    quotableCohortRows,
  ] = await Promise.all([
    // 1. Lead record
    sequelize.query(`
      SELECT name, email, company, title, phone, industry, lead_score,
        lead_temperature, pipeline_stage, notes, alumni_context, employee_count, company_size
      FROM leads WHERE id = :leadId
    `, { replacements: { leadId }, type: QueryTypes.SELECT }),

    // 2. Campaign + sequence step
    sequelize.query(`
      SELECT c.name, c.type, c.settings, c.ai_system_prompt,
        fs.steps, jsonb_array_length(fs.steps) as total_steps
      FROM campaigns c
      LEFT JOIN follow_up_sequences fs ON fs.id = c.sequence_id
      WHERE c.id = :campaignId
    `, { replacements: { campaignId }, type: QueryTypes.SELECT }),

    // 3. Last 2 sent messages for this lead
    sequelize.query(`
      SELECT channel, subject, LEFT(body, 300) as body_preview, status, created_at
      FROM communication_logs
      WHERE lead_id = :leadId AND direction = 'outbound' AND status IN ('sent', 'delivered', 'opened', 'clicked')
      ORDER BY created_at DESC LIMIT 2
    `, { replacements: { leadId }, type: QueryTypes.SELECT }),

    // 4. Engagement summary
    sequelize.query(`
      SELECT
        COUNT(*) FILTER (WHERE outcome = 'sent') as emails_sent,
        COUNT(*) FILTER (WHERE outcome = 'opened') as emails_opened,
        COUNT(*) FILTER (WHERE outcome = 'clicked') as links_clicked,
        COUNT(*) FILTER (WHERE outcome = 'replied') as replies,
        COUNT(*) FILTER (WHERE channel = 'voice') as voice_calls
      FROM interaction_outcomes
      WHERE lead_id = :leadId
    `, { replacements: { leadId }, type: QueryTypes.SELECT }),

    // 5. Temperature history (last change)
    sequelize.query(`
      SELECT previous_temperature, new_temperature, trigger_type, created_at
      FROM lead_temperature_histories
      WHERE lead_id = :leadId
      ORDER BY created_at DESC LIMIT 1
    `, { replacements: { leadId }, type: QueryTypes.SELECT }).catch(() => []),

    // 6. Next cohort
    sequelize.query(`
      SELECT name, start_date, max_seats, seats_taken
      FROM cohorts
      WHERE status = 'open' AND start_date > NOW()
      ORDER BY start_date ASC LIMIT 1
    `, { type: QueryTypes.SELECT }),

    // 7. Actual booking attempts — only count real booking modal interactions from page_events,
    // NOT email link clicks to /ai-architect (clicking a link ≠ trying to book)
    sequelize.query(`
      SELECT COUNT(*) as cnt FROM page_events
      WHERE lead_id = :leadId
      AND event_type IN ('booking_modal_opened', 'booking_date_selected', 'booking_submitted', 'calendly_opened')
    `, { replacements: { leadId }, type: QueryTypes.SELECT }),

    // 8. Is this lead an Explorer? Decides whether the fact guard applies.
    //
    // DELIBERATELY NOT EVERY LEAD. `context.explorer` present means every date,
    // price and seat count in the generated copy must be grounded, and absent
    // means the guard does not apply. Populating it for all leads would switch
    // fact-checking on for every campaign in the system at once, and existing
    // copy that names a figure would start failing to send. Explorer sends are
    // the scope that was reviewed for it.
    sequelize.query(`
      SELECT 1 FROM explorer_journey_profiles WHERE lead_id = :leadId LIMIT 1
    `, { replacements: { leadId }, type: QueryTypes.SELECT }).catch(() => []),

    // 9. Every open, not-yet-started cohort — for the fact set, which needs to
    // pick among them rather than trust a LIMIT 1.
    sequelize.query(`
      SELECT name, status, start_date, max_seats, seats_taken
      FROM cohorts
      WHERE status = 'open' AND start_date > NOW()
      ORDER BY start_date ASC
    `, { type: QueryTypes.SELECT }).catch(() => []),
  ]);

  // Parse results
  const lead = (leadRows as any)[0] || {};
  const campaign = (campaignRows as any)[0] || {};
  const settings = campaign.settings || {};
  const eng = (engagementRows as any)[0] || {};
  const temp = (tempHistory as any[])?.[0];
  const cohort = (cohortRows as any)[0];
  const bookingCount = parseInt((bookingClicks as any)[0]?.cnt || '0', 10);

  // Explorer fact set (plan §11.3) — present ONLY for Explorers, because its
  // presence is what turns the send-time fact guard on.
  //
  // Built even when it resolves to nothing. An empty set is not the same as an
  // absent one: absent means "not an Explorer, guard off", empty means "Explorer
  // with no quotable facts, so any date or price in the copy is ungrounded and
  // the message is refused". §11.3's "no cohort ⇒ cancel", expressed as data.
  const isExplorer = ((explorerProfileRows as any[]) ?? []).length > 0;
  const explorerFacts = isExplorer
    ? buildExplorerFactSet((quotableCohortRows as any[]) ?? [], new Date())
    : undefined;

  // Get step goal from sequence
  let stepGoal = '';
  let totalSteps = parseInt(campaign.total_steps || '0', 10);
  if (campaign.steps) {
    const steps = typeof campaign.steps === 'string' ? JSON.parse(campaign.steps) : campaign.steps;
    if (steps[stepIndex]) {
      stepGoal = steps[stepIndex].step_goal || steps[stepIndex].subject || '';
    }
  }

  // Build sender relationship string
  // For executive_outreach (Ali Personal Outreach), look at the lead's OTHER campaign to determine context
  let effectiveCampaignType = campaign.type || '';
  if (effectiveCampaignType === 'executive_outreach') {
    try {
      const [origCampaign] = await sequelize.query(`
        SELECT c.type FROM campaign_leads cl
        JOIN campaigns c ON c.id = cl.campaign_id
        WHERE cl.lead_id = :leadId AND c.type != 'executive_outreach'
        ORDER BY cl.enrolled_at DESC LIMIT 1
      `, { replacements: { leadId }, type: QueryTypes.SELECT }) as any[];
      if (origCampaign?.type) effectiveCampaignType = origCampaign.type;
    } catch { /* fall back to executive_outreach */ }
  }
  const isAlumni = effectiveCampaignType.includes('alumni') || !!lead.alumni_context;
  const isCold = effectiveCampaignType.includes('cold');
  const senderRelationship = isAlumni
    ? 'This lead is a Colaberry Data Analytics/BI bootcamp graduate. They have NOT taken the AI Leadership Accelerator — it is a completely new program. Reference their data analytics background and career growth through Colaberry. Be warm but do NOT say they went through the Accelerator or imply prior familiarity with this program.'
    : isCold
    ? 'This is a COLD prospect. They do NOT know Ali or Colaberry. Do not presume familiarity. Be professional and reference their role/company.'
    : 'This is a warm lead who has shown interest in Colaberry.';

  // Build temperature trend
  const tempTrend = temp
    ? `${temp.previous_temperature} -> ${temp.new_temperature} (${temp.trigger_type})`
    : lead.lead_temperature || 'unknown';

  // Last clicked URL
  const lastClick = await sequelize.query(`
    SELECT metadata->>'url' as url FROM interaction_outcomes
    WHERE lead_id = :leadId AND outcome = 'clicked' AND metadata->>'url' IS NOT NULL
    ORDER BY created_at DESC LIMIT 1
  `, { replacements: { leadId }, type: QueryTypes.SELECT }) as any[];
  const lastClickedUrl = lastClick[0]?.url || null;

  // Recent clicked URLs (last 5 distinct URLs with counts)
  const recentClicks = await sequelize.query(`
    SELECT metadata->>'url' as url, COUNT(*) as cnt
    FROM interaction_outcomes
    WHERE lead_id = :leadId AND outcome = 'clicked' AND metadata->>'url' IS NOT NULL
    AND created_at > NOW() - interval '14 days'
    GROUP BY metadata->>'url'
    ORDER BY cnt DESC LIMIT 5
  `, { replacements: { leadId }, type: QueryTypes.SELECT }) as any[];
  const recentClickedUrls = recentClicks.map((c: any) => {
    const url = c.url || '';
    // Simplify URL for AI context — strip UTM params, show path + count
    const path = url.replace(/https?:\/\/enterprise\.colaberry\.ai/, '').replace(/\?.*$/, '') || '/';
    const label = path.includes('ai-architect') ? 'booking page'
      : path.includes('alumni') ? 'alumni champion page'
      : path.includes('enroll') ? 'enrollment page'
      : path.includes('program') ? 'program info page'
      : path === '/' ? 'homepage'
      : path;
    return `${label} (${c.cnt}x)`;
  });

  // Last voice call outcome
  const lastCall = await sequelize.query(`
    SELECT provider_response->>'end_call_reason' as outcome FROM communication_logs
    WHERE lead_id = :leadId AND channel = 'voice' AND direction = 'outbound'
    ORDER BY created_at DESC LIMIT 1
  `, { replacements: { leadId }, type: QueryTypes.SELECT }) as any[];
  const lastCallOutcome = lastCall[0]?.outcome || null;

  // Determine allowed URLs based on campaign type
  const allowedUrls = {
    booking: 'https://enterprise.colaberry.ai/ai-architect',
    landingPage: isAlumni
      ? 'https://enterprise.colaberry.ai/alumni-ai-champion'
      : 'https://enterprise.colaberry.ai/ai-architect',
    mainSite: 'https://enterprise.colaberry.ai',
    advisoryTool: 'https://advisor.colaberry.ai/advisory/',
  };

  // Build cohort context
  const cohortContext = cohort ? {
    name: cohort.name,
    startDate: new Date(cohort.start_date).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }),
    seatsRemaining: (cohort.max_seats || 20) - (cohort.seats_taken || 0),
    daysUntilStart: Math.max(0, Math.round((new Date(cohort.start_date).getTime() - Date.now()) / 86400000)),
  } : null;

  // Format previous messages
  // Enterprise cold profile only: read live at send time (earlier subjects, published stories).
  const enterpriseColdInputs = settings.prompt_profile === 'enterprise_cold'
    ? await loadEnterpriseColdInputs(leadId, lead.industry || '', settings.industry_playbook)
    : null;

  const formattedPrev = (prevMessages as any[]).map((m: any) => ({
    channel: m.channel,
    subject: m.subject || '(no subject)',
    bodyPreview: (m.body_preview || '').replace(/<[^>]+>/g, '').substring(0, 300),
    sentAt: new Date(m.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
    outcome: m.status,
  }));

  return {
    explorer: explorerFacts,
    lead: {
      name: lead.name || '',
      firstName: (lead.name || '').split(' ')[0],
      email: lead.email || '',
      company: lead.company || '',
      title: lead.title || '',
      industry: lead.industry || '',
      phone: lead.phone || '',
      temperature: lead.lead_temperature || 'cold',
      pipelineStage: lead.pipeline_stage || 'new_lead',
      score: lead.lead_score || 0,
      notes: (lead.notes || '').substring(0, 500),
      employeeCount: lead.employee_count ?? null,
      companySize: lead.company_size || '',
    },
    campaign: {
      name: campaign.name || '',
      type: effectiveCampaignType || campaign.type || '',
      senderName: settings.agent_name || settings.sender_name || 'Colaberry',
      senderRelationship,
      step: stepIndex,
      totalSteps,
      stepGoal,
      promptProfile: typeof settings.prompt_profile === 'string' ? settings.prompt_profile : '',
      allowedLinks: settings.allowed_links,
      ...(enterpriseColdInputs ? { enterpriseCold: enterpriseColdInputs } : {}),
    },
    engagement: {
      emailsSent: parseInt(eng.emails_sent || '0', 10),
      emailsOpened: parseInt(eng.emails_opened || '0', 10),
      linksClicked: parseInt(eng.links_clicked || '0', 10),
      lastClickedUrl,
      repliesReceived: parseInt(eng.replies || '0', 10),
      voiceCallsMade: parseInt(eng.voice_calls || '0', 10),
      lastCallOutcome,
      temperatureTrend: tempTrend,
      bookingAttempts: bookingCount,
      recentClickedUrls,
    },
    previousMessages: formattedPrev,
    allowedUrls,
    cohort: cohortContext,
    alumniContext: lead.alumni_context || null,
  };
}
