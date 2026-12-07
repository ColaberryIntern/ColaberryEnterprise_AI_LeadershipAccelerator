import OpenAI from 'openai';
import { getInstrumentedOpenAI } from './openaiInstrumented';
import { env } from '../config/env';
import { getSetting } from './settingsService';
import { Activity } from '../models';
import { BANNED_COPY_RULES } from './content/bannedCopyRule';
import {
  bannedCopyInstruction,
  findBannedCopy,
  type BannedCopyHit,
} from './content/bannedCopyMatch';
import {
  enterpriseColdSystemPrompt,
  enterpriseColdUserPrompt,
  isEnterpriseCold,
  profileAllowedLinks,
} from './campaignPromptProfiles/enterpriseColdProfile';

export type AIChannel = 'email' | 'sms' | 'voice';

export interface GenerateMessageParams {
  channel: AIChannel;
  ai_instructions: string;
  /**
   * OH1j: 'maya_explorer' = an Explorer Growth email written as Maya. Replaces the general sales
   * rules (CTA, strategy-call booking link, team sign-off) and drops the booking links and cohort
   * line from the user prompt, the way `eventContext` does for the Open House countdown.
   */
  persona?: 'maya_explorer';
  /** OH1j: with persona 'maya_explorer', the extra links this email may carry (its brain piece's links). */
  allowed_links?: string[];
  lead: {
    name: string;
    company?: string;
    title?: string;
    industry?: string;
    lead_score?: number;
    source_type?: string;
    interest_area?: string;
    email?: string;
    phone?: string;
    // Enrichment fields
    technology_stack?: string[];
    annual_revenue?: string;
    employee_count?: number;
    company_size?: string;
    lead_temperature?: string;
    pipeline_stage?: string;
    status?: string;
    interest_level?: string;
    evaluating_90_days?: boolean;
    notes?: string;
    linkedin_url?: string;
    source?: string;
    form_type?: string;
    // ICP intelligence (from campaign's ICP profile)
    pain_indicators?: string[];
    buying_signals?: string[];
    // Alumni context (derived from MSSQL data)
    alumni_context?: Record<string, any> | null;
  };
  conversationHistory?: string;
  campaignContext?: {
    type?: string;
    name?: string;
    step_goal?: string;
    step_number?: number;
    total_steps?: number;
    system_prompt?: string;
  };
  cohortContext?: {
    name?: string;
    start_date?: string;
    seats_remaining?: number;
  };
  tone?: string;
  context_notes?: string;
  appointmentContext?: {
    scheduled_at: string;
    timezone: string;
    meet_link: string;
  };
  compositeContext?: import('./contextGraphService').CompositeContext;
  /**
   * OH1: an Open House countdown step. When present the message is a helpful
   * reminder for an event the person registered for, never a sales message: the
   * only link is `join_url`, and price, offers and calls to book are forbidden.
   */
  eventContext?: {
    title: string;
    when: string;
    join_url: string;
    minutes_before: number;
    platform_activity?: string;
    /** OH1d: the person's 360 profile, rendered in labelled sections (openHouseProfile.renderPersonProfile). */
    person_profile?: string;
    /** OH1d: what this step is for, so each message has one job. */
    step_goal?: string;
    /** OH1d: the platform Today page, the one other link a step may use. */
    portal_url?: string;
    /** OH1f: this email's one piece from the content brain (openHouseBrain.gatherBrainPiece), a labelled block. */
    content_piece?: string;
    /** OH1f: the links that piece carries (a builder's public case study, the Events schedule). */
    extra_links?: string[];
    /**
     * OH1g: the one memory (maya/mayaMemory.formatTimelineForPrompt) - what Maya and this person said on every
     * channel. When present it replaces the "what we already sent" list, which only knew this campaign's emails.
     */
    memory_timeline?: string;
  };
  /**
   * Who this message is sent AS.
   *
   * Omit it and the prompt uses {@link DEFAULT_BRAND_VOICE}, which reproduces the
   * hard-coded Colaberry Enterprise AI identity this function carried before brands
   * existed - byte for byte, pinned by a characterization test. Every one of the ten
   * existing callers omits it, so none of their prompts change.
   */
  brandVoice?: BrandVoice;
}

/**
 * The identity and the published voice a message is written in.
 *
 * `tone` and `guidance` come from `brand_governance_rules.voice`, which until now no
 * generator read: the rules were a post-hoc validator's input only, so a brand could
 * publish a tone and every generated message would ignore it.
 */
export interface BrandVoice {
  /** Long form, used in the persona: "a professional outreach specialist for X". */
  name: string;
  /** Short form, used in the sign-off: "Sign off as the X team". Defaults to `name`. */
  teamName?: string;
  /** `voice.tone` from the published rule set. */
  tone?: string;
  /** `voice.guidance` from the published rule set. */
  guidance?: string;
  /**
   * The published rule-set version backing `tone` and `guidance`.
   *
   * ZERO MEANS UNGOVERNED, NOT APPROVED. `getCurrentRules` returns an empty rule set at
   * version 0 for a brand that has never published, and a caller that reads "no violations"
   * from that as "approved" repeats the failure recorded against `resolveContentPageAccess`,
   * which once marked all 153 Explorers CONVERTED by reading absent state as consent.
   */
  rulesVersion: number;
}

/**
 * The identity this service used before it took a brand.
 *
 * Kept as data rather than inlined so the fallback is one thing a test can point at, and
 * so "what does an unbranded message sound like" has an answer that is not spread across
 * three template literals.
 */
export const DEFAULT_BRAND_VOICE: BrandVoice = {
  name: 'Colaberry Enterprise AI Division',
  // Deliberately the shorter form: the email prompt has always said "Sign off as the
  // Colaberry Enterprise AI team", not "...Division team".
  teamName: 'Colaberry Enterprise AI',
  rulesVersion: 0,
};

export interface GenerateMessageResult {
  subject?: string;
  body: string;
  tokens_used: number;
  model: string;
  /**
   * Banned-copy breaches found in the generated subject and body. Empty means screened and
   * clean; it never means unscreened, because `findBannedCopy` throws on an empty rule set
   * rather than reporting clean.
   *
   * Reported rather than enforced. Whether a breach stops a send is a behaviour change across
   * every campaign in the product, so it is a deliberate separate decision and not something
   * this screening takes on its own.
   */
  copy_flags: BannedCopyHit[];
}

let openaiClient: OpenAI | null = null;

function getClient(): OpenAI {
  if (!openaiClient) {
    const apiKey = env.openaiApiKey;
    if (!apiKey) throw new Error('OpenAI API key not configured');
    openaiClient = getInstrumentedOpenAI({ workflow_id: 'ai_message' }, { apiKey });
  }
  return openaiClient;
}

/**
 * Exported for the characterization test.
 *
 * The brand parameters below changed three template literals that every campaign email,
 * SMS and voice prompt in the product is built from. A test that pins the unbranded output
 * is the only thing that makes "this is inert for the existing ten callers" a measurement
 * rather than a claim, and the function was private with no test at all.
 */
export function buildSystemPrompt(channel: AIChannel, params: GenerateMessageParams): string {
  const campaignPrompt = params.campaignContext?.system_prompt || '';
  const brand = params.brandVoice ?? DEFAULT_BRAND_VOICE;
  const brandName = brand.name;
  const teamName = brand.teamName ?? brand.name;

  const channelInstructions: Record<AIChannel, string> = {
    email: `You are writing a professional business email for ${brandName}.
OUTPUT FORMAT — respond with ONLY valid JSON, no markdown fences:
{"subject": "...", "body": "..."}
The "body" must be HTML suitable for email. Use <p>, <h2>, <strong>, <a> tags.
Include a clear CTA. Keep it concise (150-250 words). Sign off as the ${teamName} team.
Never include unsubscribe links or footer — those are added automatically.`,

    sms: `You are writing a short SMS text message.
OUTPUT FORMAT — respond with ONLY the SMS text, no JSON, no quotes, no subject line.
Max 160 characters.
CRITICAL RULES:
- Do NOT include any opt-out language. No "Reply STOP", no "opt out", no "unsubscribe", no "text STOP". The carrier adds compliance automatically.
- Do NOT sign off as "Agent Cory AI" or "Cory" or any AI agent name.
- Follow the tone, voice, and campaign context from the CAMPAIGN SYSTEM PROMPT below exactly.
- Keep it human, warm, and conversational — not automated or salesy.
- No hashtags, no emojis unless natural.`,

    voice: `You are writing AI agent instructions for a voice call by Maya, Director of Admissions at ${brandName}.
OUTPUT FORMAT — respond with ONLY the voice prompt instructions, no JSON, no quotes.
Write in second person ("You are Maya, calling..."). Include:
- The objective of the call
- Key talking points based on the lead's context
- How to handle objections
- What constitutes a successful outcome
Keep it conversational and natural. The AI agent will use these instructions to guide the call.
CRITICAL: The voice agent's name is Maya. NEVER use placeholder brackets like [Your name], [Name], or [Agent Name]. Always use "Maya" directly.
CRITICAL: Always address the lead by their actual name from the LEAD PROFILE below. NEVER use placeholder brackets like [Lead Name] or [Name] for the lead either.`,
  };

  const defaultPersona = `You are a professional outreach specialist for ${brandName}. You write personalized, consultative messages that feel like 1:1 conversations, not marketing templates. You reference the lead's specific context naturally. You never sound like a mass email.`;

  // The published brand voice, finally an INPUT to generation rather than only a
  // validator's reference. `brand_governance_rules` has held tone and guidance all along
  // and no generator read them, so a brand could publish a voice and every message would
  // ignore it.
  //
  // Omitted ENTIRELY when nothing is published, rather than rendered as an empty heading:
  // "BRAND VOICE:" with nothing under it reads as "this brand has no opinion", when the
  // truth is that nobody has written one down. The version is stated so a reviewer can
  // tell a published voice from the default, and v0 never reaches here because v0 carries
  // no tone or guidance to render.
  const voiceParts = [
    brand.tone ? `Tone: ${brand.tone}` : '',
    brand.guidance ?? '',
  ].filter((s) => s !== '');
  const voiceBlock = voiceParts.length > 0
    ? `\n\nBRAND VOICE (published rule set v${brand.rulesVersion}; follow it over any general style preference):\n${voiceParts.join('\n')}`
    : '';

  // Enterprise cold profile (2026-12-06): written as Ali, 60-110 words, no team sign-off; the
  // campaign opts in with settings.prompt_profile. See campaignPromptProfiles/enterpriseColdProfile.
  if (channel === 'email' && !params.eventContext && isEnterpriseCold(params.compositeContext)) {
    return enterpriseColdSystemPrompt(campaignPrompt, voiceBlock, profileAllowedLinks(params.compositeContext!.campaign.allowedLinks));
  }

  // OH1j: an Explorer Growth email written as Maya. The general rules below push a CTA, a
  // strategy-call booking link and a team sign-off; Maya to an Explorer does none of that.
  if (params.persona === 'maya_explorer' && !params.eventContext) {
    const links = ['https://enterprise.colaberry.ai', ...(params.allowed_links || [])];
    const emailFormat = channel === 'email'
      ? `OUTPUT FORMAT — respond with ONLY valid JSON, no markdown fences:
{"subject": "...", "body": "..."}
The "body" must be HTML using <p> and <a> tags only. 80-160 words. Do NOT add a sign-off name or signature: Maya's signature is added automatically.`
      : channelInstructions[channel];
    return `${campaignPrompt || defaultPersona}${voiceBlock}

${emailFormat}

MAYA EXPLORER RULES (these override everything else):
- You are helping someone explore at their own pace. You are NOT selling.
- NEVER ask them to book a call, schedule a strategy call, or talk to admissions. NEVER mention a cohort, a start date, seats, price, cost, tuition, a discount, an offer or a deadline, or say that anything costs nothing or comes at no charge.
- The ONLY links allowed are these, exactly as written: ${links.join(' , ')}
- Never invent facts about the program, outcomes, salaries or jobs. Never invent facts about the person.
- Warm, short, human. Written by Maya. No emojis, no hashtags, no exclamation-mark pile-ups.`;
  }

  // OH1: an Open House countdown replaces the sales rules below with event rules.
  // The general rules push booking a strategy call and quote the cohort; a reminder
  // for an event someone already registered for must do neither.
  if (params.eventContext) {
    const ev = params.eventContext;
    const emailFormat = channel === 'email'
      ? `OUTPUT FORMAT — respond with ONLY valid JSON, no markdown fences:
{"subject": "...", "body": "..."}
The "body" must be HTML using <p> and <a> tags only. Follow the step's word range (default 80-160 words). Do NOT add a sign-off name or signature: Maya's signature is added automatically.`
      : channelInstructions[channel];
    return `${campaignPrompt || defaultPersona}${voiceBlock}

${emailFormat}

OPEN HOUSE REMINDER RULES (these override everything else):
- This person registered for: ${ev.title}, ${ev.when}. You are reminding them and helping them get there. You are NOT selling.
- The Join link is required, exactly: ${ev.join_url}
  It signs them in and checks them in. Include it once, as a link.${(() => {
    const extra = [...(ev.portal_url ? [ev.portal_url] : []), ...(ev.extra_links || [])];
    return extra.length > 0
      ? `
- The ONLY other links allowed are these, exactly as written, and only the ones THIS email's content piece calls for: ${extra.join(' , ')}`
      : `
- No other links of any kind.`;
  })()}
- The Open House is the center of every message. Whatever else the email talks about (their progress, a builder's story, a live event), tie it back to why the Open House is worth their hour.
- Each email in this countdown has ONE job and ONE content piece, and they are different on purpose. Never re-say what an earlier email said: not its opening, not its description of the Open House, not its ask. If an earlier email already explained what the Open House is, do not explain it again.
- NEVER mention price, cost, tuition, a discount, an offer, a deal, an early bird, a scholarship, seats, deadlines to buy, or say that anything costs nothing or comes at no charge. Any offer is shared live at the Open House only.
- NEVER ask them to book a call. NEVER mention a cohort start date.
- Never invent facts about the program, outcomes, salaries or jobs. Never invent facts about the person.
- Warm, short, human. Written by Maya. No emojis, no hashtags, no exclamation-mark pile-ups.`;
  }

  return `${campaignPrompt || defaultPersona}${voiceBlock}

${channelInstructions[channel]}

IMPORTANT RULES:
- The sender identity comes from the campaign settings (agent_name). Use that identity consistently. For ALUMNI campaigns ONLY: mention Ali Muwwakkil (Managing Director) by name as the person behind the outreach — "Ali asked me to reach out." For COLD OUTBOUND or non-alumni campaigns: do NOT mention Ali — these prospects do not know him. Just use the campaign agent identity.
- CRITICAL: When including a link to book a strategy call or learn more, ONLY use these exact URLs:
  - Strategy call / booking: https://enterprise.colaberry.ai/ai-architect
  - Alumni landing page: https://enterprise.colaberry.ai/alumni-ai-champion
  - Main site: https://enterprise.colaberry.ai
  NEVER use calendly.com, scheduling-link, your-link, or any placeholder URL. NEVER invent or guess a URL.
- Never fabricate information about the lead or their company
- Reference their actual context (title, company, industry) naturally
- If this is a cold outreach, be respectful and value-driven, not pushy
- If there's conversation history, reference prior interactions naturally
- CRITICAL: NEVER write a subject line that implies a prior conversation, meeting, or relationship that did not happen. Do NOT use phrases like "Continuing our conversation", "Following up on our discussion", "As we discussed", "Great speaking with you", "As promised", "Since we last spoke", "Picking up where we left off" — UNLESS the conversation history explicitly shows a prior exchange. For first-contact emails, use a fresh subject that references their company or role, not a fabricated relationship.
- Adapt tone to the lead's seniority level${params.campaignContext?.type === 'alumni' || params.campaignContext?.type === 'alumni_re_engagement' ? `

ALUMNI MESSAGING RULES:
- If career_stage = early_alumni: Use recent graduate framing, emphasize skill building and career launch
- If career_stage = mid_alumni: Use career advancement framing, emphasize leadership and upskilling
- If career_stage = senior_alumni: Use leadership/AI transformation framing, emphasize strategic impact
- You may reference: ClassName, years_since_registration, career_stage, engagement_status, Mentor
- You MUST NOT invent: job title, salary, company, employment status
- Always reference Ali, Colaberry, and the alumni community` : ''}`;
}

/**
 * OH1: the user prompt for an Open House countdown step. Deliberately NOT the
 * composite sales context: no cohort, no seats, no booking or landing-page links.
 * Only the event, the person's own platform activity, and what was already sent
 * (subjects only, so the message does not repeat itself).
 */
export function buildEventUserPrompt(params: GenerateMessageParams): string {
  const ev = params.eventContext!;
  const first = (params.lead.name || '').trim().split(/\s+/)[0] || '';
  const when = ev.minutes_before >= 1440
    ? `${Math.round(ev.minutes_before / 1440)} day(s)`
    : `${Math.max(1, Math.round(ev.minutes_before / 60))} hour(s)`;
  const parts: string[] = [];
  parts.push('THE EVENT');
  parts.push(`- ${ev.title}, ${ev.when}`);
  parts.push(`- Join link (required): ${ev.join_url}`);
  if (ev.portal_url) parts.push(`- Platform Today page (optional, only if this step invites them back): ${ev.portal_url}`);
  parts.push(`- This message goes out about ${when} before it starts.`);
  parts.push('');
  parts.push('THE PERSON (their profile: verified facts only, use them as the system prompt describes; never invent)');
  parts.push(`- First name: ${first && !first.includes('@') ? first : '(unknown: greet with "Hi there")'}`);
  if (ev.person_profile && ev.person_profile.trim()) {
    parts.push(ev.person_profile.trim());
  } else if (ev.platform_activity) {
    parts.push(`- On the platform: ${ev.platform_activity}`);
  }
  const prev = params.compositeContext?.previousMessages || [];
  if (ev.memory_timeline && ev.memory_timeline.trim()) {
    // OH1g: every channel, both directions, so a question they asked by email or in the campus IM is answered
    // rather than ignored. The repetition check on the earlier countdown bodies still runs after the draft.
    parts.push('');
    parts.push(ev.memory_timeline.trim());
    parts.push('(Build on this; never repeat an earlier email. If they asked something, answer it.)');
  } else if (prev.length > 0) {
    parts.push('');
    parts.push('WHAT WE ALREADY SENT THEM (build on it, never repeat it)');
    // OH1f: long enough to see what was actually said (240 characters was little more than
    // the greeting, which is how five drafts each re-explained the Open House).
    for (const m of prev.slice(0, 5)) {
      const preview = (m.bodyPreview || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 900);
      parts.push(`- ${m.sentAt} (${m.channel}): "${m.subject}"${preview ? `: ${preview}` : ''}`);
    }
  }
  if (ev.content_piece && ev.content_piece.trim()) {
    parts.push('');
    parts.push("THIS EMAIL'S CONTENT PIECE (from the content brain: verified, live; build the email around it, framed by the Open House)");
    parts.push(ev.content_piece.trim());
  }
  parts.push('');
  if (ev.step_goal) parts.push(`THIS MESSAGE'S JOB: ${ev.step_goal}`);
  parts.push(`STEP INSTRUCTIONS: ${params.ai_instructions}`);
  if (params.tone) parts.push(`TONE: ${params.tone}`);
  return parts.join('\n');
}

/** Exported for tests only (OH1j asserts the final user prompt for a Maya Explorer draft). */
export function buildUserPromptForTests(params: GenerateMessageParams): string {
  return buildUserPrompt(params);
}

function buildUserPrompt(params: GenerateMessageParams): string {
  if (params.eventContext) return buildEventUserPrompt(params);
  if (params.channel === 'email' && params.compositeContext && isEnterpriseCold(params.compositeContext)) {
    return enterpriseColdUserPrompt(
      params.compositeContext,
      { ai_instructions: params.ai_instructions, tone: params.tone },
      profileAllowedLinks(params.compositeContext.campaign.allowedLinks),
    );
  }
  const { lead, conversationHistory, campaignContext, cohortContext, ai_instructions, tone, context_notes, compositeContext } = params;

  const parts: string[] = [];

  // If composite context is available, use grounded facts instead of scattered context
  if (compositeContext) {
    parts.push(`VERIFIED CONTEXT (use ONLY this data - do not invent any URLs, names, or facts):`);
    parts.push(`Lead: ${compositeContext.lead.name} | ${compositeContext.lead.title || 'No title'} at ${compositeContext.lead.company || 'Unknown company'}`);
    parts.push(`Campaign: ${compositeContext.campaign.name} | Type: ${compositeContext.campaign.type} | Step ${compositeContext.campaign.step + 1} of ${compositeContext.campaign.totalSteps}`);
    parts.push(`You are: ${compositeContext.campaign.senderName}`);
    parts.push(`LEAD ORIGINAL CAMPAIGN TYPE: ${compositeContext.campaign.type}`);
    parts.push(`Relationship: ${compositeContext.campaign.senderRelationship}`);
    parts.push('');
    parts.push('ENGAGEMENT DATA:');
    parts.push(`- Emails sent: ${compositeContext.engagement.emailsSent} | Opened: ${compositeContext.engagement.emailsOpened} | Clicked: ${compositeContext.engagement.linksClicked}`);
    if (compositeContext.engagement.bookingAttempts > 0) parts.push(`- BOOKING ATTEMPTS: ${compositeContext.engagement.bookingAttempts} (they tried to book a strategy call)`);
    if (compositeContext.engagement.repliesReceived > 0) parts.push(`- Replies received: ${compositeContext.engagement.repliesReceived}`);
    if (compositeContext.engagement.voiceCallsMade > 0) parts.push(`- Voice calls made: ${compositeContext.engagement.voiceCallsMade} | Last outcome: ${compositeContext.engagement.lastCallOutcome || 'unknown'}`);
    parts.push(`- Temperature trend: ${compositeContext.engagement.temperatureTrend}`);
    if (compositeContext.engagement.recentClickedUrls?.length > 0) {
      parts.push('');
      parts.push('RECENT CLICKS (what this lead is actively looking at - reference these naturally):');
      for (const url of compositeContext.engagement.recentClickedUrls) {
        parts.push(`- ${url}`);
      }
    }
    parts.push('');

    if (compositeContext.previousMessages.length > 0) {
      parts.push('PREVIOUS MESSAGES SENT (maintain tone continuity - do not repeat the same content):');
      for (const m of compositeContext.previousMessages) {
        parts.push(`- ${m.sentAt} [${m.channel}] "${m.subject}" - ${m.bodyPreview.substring(0, 200)}`);
        parts.push(`  Outcome: ${m.outcome}`);
      }
      parts.push('');
    }

    // OH1j: Maya to an Explorer gets no booking/landing links and no cohort line (see buildSystemPrompt).
    const mayaExplorer = params.persona === 'maya_explorer';
    parts.push('ALLOWED URLs (use ONLY these - NEVER invent a URL):');
    if (mayaExplorer) {
      parts.push(`- Main site: ${compositeContext.allowedUrls.mainSite}`);
      for (const l of params.allowed_links || []) parts.push(`- ${l}`);
    } else {
      parts.push(`- Booking/Strategy call: ${compositeContext.allowedUrls.booking}`);
      parts.push(`- Landing page: ${compositeContext.allowedUrls.landingPage}`);
      parts.push(`- Main site: ${compositeContext.allowedUrls.mainSite}`);
      if (compositeContext.allowedUrls.advisoryTool) {
        parts.push(`- AI Workforce Designer: ${compositeContext.allowedUrls.advisoryTool} (5-minute AI org design tool, no card needed - use as low-friction alternative when booking feels too aggressive)`);
      }
    }
    parts.push('');

    if (compositeContext.cohort && !mayaExplorer) {
      parts.push(`COHORT: ${compositeContext.cohort.name} | Starts ${compositeContext.cohort.startDate} (${compositeContext.cohort.daysUntilStart} days away) | ${compositeContext.cohort.seatsRemaining} seats remaining`);
      parts.push('');
    }

    if (compositeContext.lead.notes) {
      parts.push(`NOTES: ${compositeContext.lead.notes}`);
      parts.push('');
    }

    parts.push(`STEP INSTRUCTIONS: ${ai_instructions}`);
    if (tone) parts.push(`TONE: ${tone}`);

    return parts.join('\n');
  }

  // Fallback: original prompt builder (for backward compatibility)
  parts.push(`STEP INSTRUCTIONS: ${ai_instructions}`);

  if (tone) parts.push(`TONE: ${tone}`);
  if (context_notes) parts.push(`ADDITIONAL CONTEXT: ${context_notes}`);

  parts.push(`\nLEAD PROFILE:`);
  parts.push(`- Name: ${lead.name}`);
  if (lead.company) parts.push(`- Company: ${lead.company}`);
  if (lead.title) parts.push(`- Title: ${lead.title}`);
  if (lead.industry) parts.push(`- Industry: ${lead.industry}`);
  if (lead.interest_area) parts.push(`- Interest Area: ${lead.interest_area}`);
  if (lead.lead_score !== undefined) parts.push(`- Lead Score: ${lead.lead_score}/100`);
  if (lead.source_type) parts.push(`- Lead Type: ${lead.source_type}`);
  if (lead.technology_stack?.length) parts.push(`- Technology Stack: ${lead.technology_stack.join(', ')}`);
  if (lead.employee_count) parts.push(`- Company Size: ${lead.employee_count} employees`);
  if (lead.annual_revenue) parts.push(`- Annual Revenue: ${lead.annual_revenue}`);
  if (lead.lead_temperature && lead.lead_temperature !== 'cold') parts.push(`- Lead Temperature: ${lead.lead_temperature}`);
  if (lead.pipeline_stage) parts.push(`- Pipeline Stage: ${lead.pipeline_stage}`);
  if (lead.interest_level) parts.push(`- Interest Level: ${lead.interest_level}`);
  if (lead.evaluating_90_days) parts.push(`- Actively evaluating solutions (within 90 days)`);
  if (lead.notes) parts.push(`- Admin Notes: ${lead.notes.substring(0, 500)}`);
  if (lead.source) parts.push(`- Source: ${lead.source}`);

  if (lead.pain_indicators?.length || lead.buying_signals?.length) {
    parts.push(`\nICP INTELLIGENCE:`);
    if (lead.pain_indicators?.length) parts.push(`- Pain Indicators: ${lead.pain_indicators.join(', ')}`);
    if (lead.buying_signals?.length) parts.push(`- Buying Signals: ${lead.buying_signals.join(', ')}`);
  }

  if (lead.alumni_context) {
    const ac = lead.alumni_context;

    // Referral context — lead was referred by a Colaberry alumni
    if (ac.referred_by_name) {
      parts.push(`\nREFERRAL CONTEXT:`);
      parts.push(`- Referred by: ${ac.referred_by_name} (Colaberry alumni)`);
      if (ac.referral_type) parts.push(`- Referral type: ${ac.referral_type}`);
      parts.push(`- IMPORTANT: Mention ${ac.referred_by_name} naturally in the message to establish trust and warmth. This is a warm introduction, not a cold pitch.`);
    } else {
      // Standard alumni context (lead IS an alumni)
      parts.push(`\nALUMNI CONTEXT:`);
      if (ac.years_since_registration) parts.push(`- Years Since Registration: ${ac.years_since_registration}`);
      if (ac.career_stage) parts.push(`- Career Stage: ${ac.career_stage}`);
      if (ac.program_type) parts.push(`- Program: ${ac.program_type}`);
      if (ac.engagement_status) parts.push(`- Engagement Status: ${ac.engagement_status}`);
      if (ac.mentor) parts.push(`- Mentor: ${ac.mentor}`);
      if (ac.alumni_cohort) parts.push(`- Alumni Cohort: ${ac.alumni_cohort}`);
      if (ac.class_name) parts.push(`- Class: ${ac.class_name}`);
    }
  }

  if (campaignContext) {
    parts.push(`\nCAMPAIGN CONTEXT:`);
    if (campaignContext.name) parts.push(`- Campaign: ${campaignContext.name}`);
    if (campaignContext.type) parts.push(`- Type: ${campaignContext.type}`);
    if (campaignContext.step_number !== undefined && campaignContext.total_steps !== undefined) {
      parts.push(`- Step: ${campaignContext.step_number + 1} of ${campaignContext.total_steps}`);
    }
    if (campaignContext.step_goal) parts.push(`- Step Goal: ${campaignContext.step_goal}`);
  }

  if (cohortContext) {
    parts.push(`\nCOHORT INFO:`);
    if (cohortContext.name) parts.push(`- Program: ${cohortContext.name}`);
    if (cohortContext.start_date) parts.push(`- Starts: ${cohortContext.start_date}`);
    if (cohortContext.seats_remaining !== undefined) parts.push(`- Seats Remaining: ${cohortContext.seats_remaining}`);
  }

  if (params.appointmentContext) {
    const appt = params.appointmentContext;
    const apptDate = new Date(appt.scheduled_at);
    const formatted = apptDate.toLocaleString('en-US', {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZone: appt.timezone,
      timeZoneName: 'short',
    });
    parts.push(`\nAPPOINTMENT DETAILS:`);
    parts.push(`- Scheduled: ${formatted}`);
    parts.push(`- Timezone: ${appt.timezone}`);
    if (appt.meet_link) parts.push(`- Meeting Link: ${appt.meet_link}`);
    parts.push(`- IMPORTANT: Reference the EXACT appointment date and time. Do NOT use vague phrases like "soon" or "in a few days".`);
  }

  if (conversationHistory && conversationHistory !== 'No prior interactions with this lead.') {
    parts.push(`\nCONVERSATION HISTORY:\n${conversationHistory}`);
  } else {
    parts.push(`\nNO PRIOR INTERACTIONS — this is the first touchpoint.`);
  }

  return parts.join('\n');
}

/**
 * What the generator produces before it has been screened. Screening is what turns this into
 * a `GenerateMessageResult`, so the type system will not let a caller receive generated copy
 * that skipped the screen.
 */
type UnscreenedMessage = Omit<GenerateMessageResult, 'copy_flags'>;

/**
 * How a breach is described to the model, as distinct from how the Explorer renderer
 * describes it. The Explorer path discards a non-compliant draft; this path does not, so
 * telling the model it would be discarded here would be a false statement inside a compliance
 * instruction.
 */
const CAMPAIGN_BREACH_CONSEQUENCE =
  'copy that breaks one is flagged for review before it is used';

/**
 * Screen generated copy for banned wording. The single chokepoint for this service.
 *
 * ## Why a wrapper rather than a check at each return
 *
 * `generateMessageUnscreened` has THREE return statements serving FOUR channel outcomes: the
 * parsed-JSON email branch, its catch-fallback, and a tail shared by SMS and voice. The counts
 * are stated exactly because they differ, and a reader who greps for one finds the other.
 * Screening at each return means three screens today and a fourth the moment a channel is
 * added; the one that gets forgotten is the one that matters, and it fails open and silent.
 * Putting the screen outside the function means a new return path is covered the moment it is
 * written, which is the same argument the banned-word ratchet makes about scoping to a whole
 * directory rather than a curated file list.
 *
 * ## Subject and body are screened separately
 *
 * Not joined and screened once. The idiom exemption looks back a bounded window for a
 * preceding word, so joining the two fields would let a subject ending in that word exempt a
 * genuine breach at the start of the body. The failure would be silent and in the wrong
 * direction, which is the only direction that matters for a compliance guard.
 */
function screenGeneratedCopy(
  message: UnscreenedMessage,
  params: GenerateMessageParams,
): GenerateMessageResult {
  const subjectFlags = message.subject ? findBannedCopy(message.subject) : [];
  const bodyFlags = findBannedCopy(message.body);
  const copyFlags = [...subjectFlags, ...bodyFlags];

  if (copyFlags.length > 0) {
    // Structured, to stdout, per the observability contract. The copy itself is NOT logged:
    // it is addressed to a real person and the flags already say what the breach was.
    console.warn(JSON.stringify({
      timestamp: new Date().toISOString(),
      level: 'warn',
      service: 'ai-message',
      event: 'banned_copy_in_generated_message',
      outcome: 'partial',
      error_class: 'ContractViolation',
      context: {
        channel: params.channel,
        campaign_name: params.campaignContext?.name ?? null,
        step_number: params.campaignContext?.step_number ?? null,
        in_subject: subjectFlags.length,
        in_body: bodyFlags.length,
        rule_ids: [...new Set(copyFlags.map((f) => f.rule_id))],
      },
    }));
  }

  return { ...message, copy_flags: copyFlags };
}

export async function generateMessage(params: GenerateMessageParams): Promise<GenerateMessageResult> {
  return screenGeneratedCopy(await generateMessageUnscreened(params), params);
}

async function generateMessageUnscreened(params: GenerateMessageParams): Promise<UnscreenedMessage> {
  const client = getClient();

  const model = (await getSetting('ai_model')) || env.aiModel;
  const maxTokens = (await getSetting('ai_max_tokens')) || env.aiMaxTokens;

  // The rule is stated to the model as well as checked afterwards. Detection alone measured
  // badly on the Explorer path: 8 of 12 drafts were refused for wording the model produced
  // unprompted, with nothing in its inputs feeding it the term. Appended here rather than
  // inside `buildSystemPrompt` so that function's characterization test keeps pinning exactly
  // what it was written to pin.
  const systemPrompt = `${buildSystemPrompt(params.channel, params)}\n\n`
    + bannedCopyInstruction(BANNED_COPY_RULES, CAMPAIGN_BREACH_CONSEQUENCE);
  const userPrompt = buildUserPrompt(params);

  const response = await client.chat.completions.create({
    model,
    max_tokens: maxTokens,
    temperature: 0.7,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
  });

  const content = response.choices[0]?.message?.content?.trim() || '';
  const tokensUsed = response.usage?.total_tokens || 0;

  if (params.channel === 'email') {
    try {
      // Try to parse JSON response for email
      const cleaned = content.replace(/^```json\s*/, '').replace(/\s*```$/, '');
      const parsed = JSON.parse(cleaned);
      let emailBody = parsed.body || content;
      let emailSubject = parsed.subject || 'Colaberry Enterprise AI';
      // Run validator on email content + subject
      if (params.compositeContext) {
        const { validateGeneratedMessage, validateSubjectLine } = require('./messageValidatorService');
        const validation = validateGeneratedMessage(emailBody, params.compositeContext, 'email');
        emailBody = validation.content;
        const subjectValidation = validateSubjectLine(emailSubject, params.compositeContext);
        emailSubject = subjectValidation.subject;
      }
      return {
        subject: emailSubject,
        body: emailBody,
        tokens_used: tokensUsed,
        model,
      };
    } catch {
      let fallbackBody = content;
      if (params.compositeContext) {
        const { validateGeneratedMessage } = require('./messageValidatorService');
        const validation = validateGeneratedMessage(fallbackBody, params.compositeContext, 'email');
        fallbackBody = validation.content;
      }
      return {
        subject: 'Colaberry Enterprise AI',
        body: fallbackBody,
        tokens_used: tokensUsed,
        model,
      };
    }
  }

  // Clean up AI-generated content
  let cleanedBody = content;

  // Strip emdashes from all channels (replace with comma, hyphen, or nothing)
  cleanedBody = cleanedBody.replace(/\s*—\s*/g, ' - ').replace(/\s*–\s*/g, ' - ');

  // Replace any hallucinated Calendly/placeholder URLs with real booking link
  const BOOKING_URL = 'https://enterprise.colaberry.ai/ai-architect';
  cleanedBody = cleanedBody
    .replace(/https?:\/\/calendly\.com\/[^\s"'<)]+/gi, BOOKING_URL)
    .replace(/https?:\/\/[^\s"'<)]*your[-_]?link[^\s"'<)]*/gi, BOOKING_URL)
    .replace(/https?:\/\/[^\s"'<)]*your[-_]?scheduling[^\s"'<)]*/gi, BOOKING_URL)
    .replace(/https?:\/\/[^\s"'<)]*your[-_]?appointment[^\s"'<)]*/gi, BOOKING_URL)
    .replace(/https?:\/\/[^\s"'<)]*booking[-_]?link[^\s"'<)]*/gi, BOOKING_URL)
    .replace(/https?:\/\/[^\s"'<)]*schedule[-_]?link[^\s"'<)]*/gi, BOOKING_URL)
    .replace(/https?:\/\/[^\s"'<)]*calendar[-_]?link[^\s"'<)]*/gi, BOOKING_URL)
    .replace(/https?:\/\/calendar[-.](?:url|link|com)[^\s"'<)]*/gi, BOOKING_URL)
    .replace(/https?:\/\/[^\s"'<)]*link[-_]?here[^\s"'<)]*/gi, BOOKING_URL)
    .replace(/https?:\/\/[^\s"'<)]*link[-_]?to[-_]?schedule[^\s"'<)]*/gi, BOOKING_URL)
    .replace(/https?:\/\/[^\s"'<)]*yourlinkhere[^\s"'<)]*/gi, BOOKING_URL)
    .replace(/https?:\/\/enterprise\.colaberry\.ai\/schedule[^\s"'<)]*/gi, BOOKING_URL)
    .replace(/https?:\/\/enterprise\.colaberry\.ai\/program[^\s"'<)]*/gi, BOOKING_URL)
    .replace(/https?:\/\/colaberry\.com\/contact[^\s"'<)]*/gi, BOOKING_URL)
    .replace(/https?:\/\/colaberry\.com\/enroll[^\s"'<)]*/gi, 'https://enterprise.colaberry.ai/enroll');
  // Nuclear option: replace ANY non-enterprise.colaberry.ai URL that looks like a booking/scheduling link
  cleanedBody = cleanedBody.replace(
    /https?:\/\/(?!enterprise\.colaberry\.ai)[^\s"'<)]*(?:book|schedule|appointment|calendar|strategy[-_]?call)[^\s"'<)]*/gi,
    BOOKING_URL,
  );

  // SMS-specific: strip opt-out language and AI agent names
  if (params.channel === 'sms') {
    cleanedBody = cleanedBody
      .replace(/\n*Reply STOP to opt[- ]?out\.?/gi, '')
      .replace(/\n*Reply STOP to unsubscribe\.?/gi, '')
      .replace(/\n*Text STOP to opt[- ]?out\.?/gi, '')
      .replace(/\n*Thanks,?\s*Agent Cory AI\.?/gi, '')
      .replace(/\n*-?\s*Agent Cory AI\.?/gi, '')
      .replace(/\n*-?\s*Cory AI\.?/gi, '')
      .trim();
  }

  // Run deterministic validator if composite context is available
  if (params.compositeContext) {
    const { validateGeneratedMessage } = require('./messageValidatorService');
    const validation = validateGeneratedMessage(cleanedBody, params.compositeContext, params.channel);
    cleanedBody = validation.content;
  }

  return {
    body: cleanedBody,
    tokens_used: tokensUsed,
    model,
  };
}

/** Build conversation history string from Activity records for a lead */
export async function buildConversationHistory(leadId: number): Promise<string> {
  const activities = await Activity.findAll({
    where: { lead_id: leadId },
    order: [['created_at', 'ASC']],
    limit: 20,
  });

  if (activities.length === 0) return 'No prior interactions with this lead.';

  const lines = activities.map((a) => {
    const date = new Date(a.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    const type = a.type.replace(/_/g, ' ');
    return `- ${date}: ${type}${a.subject ? ` — ${a.subject}` : ''}`;
  });

  return lines.join('\n');
}

/** Generate the ideal ICP profile for a campaign using AI */
export async function generateICPProfile(campaign: {
  name: string;
  description?: string;
  type?: string;
  goals?: string;
  gtm_notes?: string;
  ai_system_prompt?: string;
}): Promise<{
  name: string;
  description: string;
  person_titles: string[];
  person_seniorities: string[];
  industries: string[];
  company_size_min: number;
  company_size_max: number;
  person_locations: string[];
  keywords: string[];
  pain_indicators: string[];
  buying_signals: string[];
}> {
  const client = getClient();

  const model = (await getSetting('ai_model')) || env.aiModel;

  const systemPrompt = `You are an expert B2B sales strategist and Ideal Customer Profile (ICP) designer for Colaberry Enterprise AI Division, which offers AI Leadership training programs and enterprise AI consulting.

Given a campaign's context, generate the PERFECT Ideal Customer Profile — the exact type of person and company most likely to convert.

OUTPUT FORMAT — respond with ONLY valid JSON, no markdown fences:
{
  "name": "Short descriptive name for this ICP (e.g. 'Enterprise AI Decision Makers')",
  "description": "1-2 sentence description of who this profile targets and why they're ideal",
  "person_titles": ["array of 5-8 specific job titles to target, e.g. 'CTO', 'VP of Engineering', 'Director of AI', 'Chief Data Officer'"],
  "person_seniorities": ["array from: c_suite, vp, director, manager, senior — pick the 2-3 most relevant"],
  "industries": ["array of 4-6 specific industries where these buyers exist"],
  "company_size_min": 50,
  "company_size_max": 5000,
  "person_locations": ["array of 1-3 geographic locations, e.g. 'United States'"],
  "keywords": ["array of 4-6 keywords that appear in ideal prospects' profiles or companies"],
  "pain_indicators": ["array of 4-6 specific business pain points these prospects face that our offering solves"],
  "buying_signals": ["array of 4-6 observable signals that indicate readiness to buy"]
}

RULES:
- Be SPECIFIC — not "Technology" but "SaaS", "FinTech", "HealthTech"
- Job titles should be EXACT titles found on LinkedIn, not generic descriptions
- Pain indicators should be real business problems, not vague statements
- Buying signals should be observable behaviors (hiring patterns, budget cycles, tech adoption)
- Company size should reflect realistic mid-market to enterprise targets
- Keywords should be terms that appear in Apollo/LinkedIn profiles of ideal buyers`;

  const userPrompt = `Generate the ideal customer profile for this campaign:

CAMPAIGN NAME: ${campaign.name}
CAMPAIGN TYPE: ${campaign.type || 'cold_outbound'}
${campaign.description ? `DESCRIPTION: ${campaign.description}` : ''}
${campaign.goals ? `GOALS: ${campaign.goals}` : ''}
${campaign.gtm_notes ? `GTM STRATEGY NOTES: ${campaign.gtm_notes}` : ''}
${campaign.ai_system_prompt ? `AI SYSTEM PROMPT (for context on messaging approach): ${campaign.ai_system_prompt}` : ''}

Based on this campaign context, generate the perfect ICP that will maximize conversion rates.`;

  const response = await client.chat.completions.create({
    model,
    max_tokens: 1000,
    temperature: 0.7,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
  });

  const content = response.choices[0]?.message?.content?.trim() || '';

  try {
    const cleaned = content.replace(/^```json\s*/, '').replace(/\s*```$/, '');
    return JSON.parse(cleaned);
  } catch {
    // Return sensible defaults if parse fails
    return {
      name: `${campaign.name} - ICP`,
      description: 'AI-generated ideal customer profile',
      person_titles: ['CTO', 'VP of Engineering', 'Director of AI', 'Chief Data Officer'],
      person_seniorities: ['c_suite', 'vp', 'director'],
      industries: ['SaaS', 'Financial Services', 'Healthcare', 'Technology'],
      company_size_min: 100,
      company_size_max: 5000,
      person_locations: ['United States'],
      keywords: ['enterprise ai', 'digital transformation', 'machine learning'],
      pain_indicators: ['Manual processes', 'AI adoption challenges', 'Data strategy gaps'],
      buying_signals: ['Hiring AI roles', 'Budget planning season', 'Recent funding'],
    };
  }
}

/** Generate a preview message with sample data (for the admin UI "Preview AI Output" button) */
export async function generatePreview(
  channel: AIChannel,
  ai_instructions: string,
  tone?: string,
  systemPrompt?: string,
): Promise<GenerateMessageResult> {
  return generateMessage({
    channel,
    ai_instructions,
    tone,
    lead: {
      name: 'Sarah Chen',
      company: 'TechVentures Inc.',
      title: 'VP of Engineering',
      industry: 'SaaS / Technology',
      lead_score: 75,
      source_type: 'cold',
      interest_area: 'AI Strategy',
    },
    conversationHistory: 'No prior interactions with this lead.',
    campaignContext: {
      type: 'cold_outbound',
      name: 'AI Leadership Q1 Campaign',
      step_goal: 'Initial introduction',
      step_number: 0,
      total_steps: 7,
      system_prompt: systemPrompt,
    },
    cohortContext: {
      name: 'AI Leadership Accelerator - March 2026',
      start_date: 'March 15, 2026',
      seats_remaining: 12,
    },
  });
}

// ── Message Effectiveness Scoring ───────────────────────────────────────

export interface MessageMetrics {
  open_rate?: number;
  click_rate?: number;
  reply_rate?: number;
  conversion_rate?: number;
  bounce_rate?: number;
  unsubscribe_rate?: number;
}

export interface MessageScore {
  effectiveness_score: number; // 0-100
  grade: 'A' | 'B' | 'C' | 'D' | 'F';
  breakdown: {
    deliverability: number;   // 0-25
    engagement: number;       // 0-35
    conversion: number;       // 0-25
    retention: number;        // 0-15
  };
  suggestions: string[];
}

/**
 * Score a message's effectiveness based on post-send metrics.
 * Returns a 0-100 score with grade and improvement suggestions.
 */
export function scoreMessageEffectiveness(metrics: MessageMetrics): MessageScore {
  const suggestions: string[] = [];

  // Deliverability (25 points) — inverse of bounce rate
  const bounceRate = metrics.bounce_rate || 0;
  let deliverability = 25;
  if (bounceRate > 0.1) {
    deliverability = 5;
    suggestions.push('High bounce rate — verify email addresses before sending');
  } else if (bounceRate > 0.05) {
    deliverability = 15;
    suggestions.push('Moderate bounce rate — consider email verification');
  } else if (bounceRate > 0.02) {
    deliverability = 20;
  }

  // Engagement (35 points) — open rate + click/reply
  let engagement = 0;
  const openRate = metrics.open_rate || 0;
  const clickRate = metrics.click_rate || 0;
  const replyRate = metrics.reply_rate || 0;

  // Open score (15 of 35)
  if (openRate >= 0.35) engagement += 15;
  else if (openRate >= 0.25) engagement += 12;
  else if (openRate >= 0.15) engagement += 8;
  else if (openRate >= 0.08) engagement += 4;
  else {
    suggestions.push('Low open rate — test shorter, more personalized subject lines');
  }

  // Reply/click score (20 of 35)
  const interactionRate = Math.max(clickRate, replyRate);
  if (interactionRate >= 0.08) engagement += 20;
  else if (interactionRate >= 0.05) engagement += 15;
  else if (interactionRate >= 0.02) engagement += 10;
  else if (interactionRate >= 0.01) engagement += 5;
  else if (openRate >= 0.15) {
    suggestions.push('Good opens but low interaction — strengthen the CTA and value proposition');
  }

  // Conversion (25 points)
  let conversion = 0;
  const convRate = metrics.conversion_rate || 0;
  if (convRate >= 0.05) conversion = 25;
  else if (convRate >= 0.03) conversion = 20;
  else if (convRate >= 0.01) conversion = 12;
  else if (convRate > 0) conversion = 5;
  else if (replyRate >= 0.03) {
    suggestions.push('Replies happening but no conversions — improve follow-up process');
  }

  // Retention (15 points) — inverse of unsubscribe rate
  let retention = 15;
  const unsubRate = metrics.unsubscribe_rate || 0;
  if (unsubRate > 0.05) {
    retention = 0;
    suggestions.push('High unsubscribe rate — reduce send frequency or improve targeting');
  } else if (unsubRate > 0.02) {
    retention = 5;
    suggestions.push('Moderate unsubscribes — review message relevance');
  } else if (unsubRate > 0.01) {
    retention = 10;
  }

  const effectiveness_score = deliverability + engagement + conversion + retention;

  const grade: MessageScore['grade'] =
    effectiveness_score >= 80 ? 'A' :
    effectiveness_score >= 65 ? 'B' :
    effectiveness_score >= 50 ? 'C' :
    effectiveness_score >= 35 ? 'D' : 'F';

  return {
    effectiveness_score,
    grade,
    breakdown: { deliverability, engagement, conversion, retention },
    suggestions,
  };
}
