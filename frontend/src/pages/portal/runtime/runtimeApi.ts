import portalApi, { keepaliveConfig } from '../../../utils/portalApi';
import { markWatchProgressSaved } from '../../../components/timeline/watchProgressRefresh';
import type { AttachmentRef } from '../../../services/agentAttachmentApi';

/**
 * runtimeApi — the Learning Runtime client + types. The Runtime consumes the
 * published Timeline; it never edits curriculum. All calls are participant-auth.
 */

export interface RtCard {
  id: string; type: string; title: string; subtitle?: string | null; description?: string | null;
  student_label: string; render_band: string; estimated_time?: number | null; competencies?: any;
  difficulty?: string | null;   // intro | core | stretch — returned by runtimeService.openCard so a panel can show a Level chip
  evidence_required?: boolean; video?: { url: string; presenter: string | null; poster: string | null; title?: string | null; duration_seconds?: number | null } | null;
  blog?: { url: string; title?: string | null; excerpt?: string | null; thumbnail?: string | null } | null;
  content?: { title?: string; summary?: string; body_html?: string; questions?: string[]; reflection?: string } | null;   // the saved lesson — the workspace opens with it
  course?: { name: string | null; url: string | null; completion?: 'certificate' | 'progress'; sections?: string } | null;   // Skills Course link (skills_jar)
  points?: { learning?: number; builder?: number; community?: number } | null;
  image?: string | null;   // the AUTHOR's picture (Image URL). Preferred over type_thumbnail for the hero
  type_thumbnail?: string | null;   // the TYPE's stock picture — the hero's fallback when the author set none
  week_title?: string | null;   // the week's SECTION title from the Blueprint — the Overview card's display title
}
export interface RtOpen { card: RtCard; progress: { status: string; completed_at: string | null } }
/** A notebook row (runtime_notes via notebookService). */
export interface RtNote { id: string; card_id: string | null; kind: string; title: string | null; body: string | null; created_at: string }

// In-Workspace blog reader payload (blogReaderService). ok:false ⇒ show the external link.
export interface BlogReaderContent {
  ok: boolean;
  title: string | null;
  body_html: string | null;
  excerpt: string | null;
  author: string | null;
  featured_image: string | null;
  source_url: string | null;
}

export interface SkillScore { key: string; label: string; score: number }
export interface Readiness {
  progression: { xp: { learning: number; builder: number; community: number }; competencies: Array<{ domain_id: string; confidence: number; evidence_count: number }>; level: { slug: string; rank: number; readiness: number } };
  employment: { skills: SkillScore[]; overall: number; band: string; employer_gaps: Array<{ skill: string; need: string }> };
  certification: { domains: Array<{ domain: string; confidence: number; band: string }>; strong: string[]; weak: string[]; confidence: number; pass_probability: number; next_activities: string[] };
  journey: { stages: Array<{ name: string; index: number; contributes: boolean }>; focus_stage: string; why: string };
  evidence: { github: { repos: number; commits: number; prs: number }; portfolio: { entries: number; artifacts: number } };
  portfolio: Array<{ id: string; kind: string; title: string; summary: string | null }>;
}
export interface FieldGuideStatus { uploaded: boolean; uploaded_at: string | null; filename: string | null; size_bytes: number | null }
export interface FieldGuideUploadResult {
  uploaded: boolean; filename: string; size_bytes: number; uploaded_at: string;
  points_awarded: number; already_awarded: boolean;
  artifact: { id: string; kind: string; title: string; summary: string };
}
export interface PromptEval { score: number; architect_score: number; strengths: string[]; gaps: string[]; suggestions: string[]; better_prompt: string }
export interface MentorReply { reply: string; kind: string }
export interface Nudge { struggling: boolean; reasons: string[]; message: string | null }
export interface CardComment { id: string; body: string; author: string; mine: boolean; created_at: string }
export interface SurveyAnswerItem { question: string; rating: number | null; comment: string | null }
export interface SurveyAnswers { items: SurveyAnswerItem[]; open: string | null }
export interface SurveyView { questions: string[]; open_prompt: string | null; answers: SurveyAnswers | null }

// ── Community Rituals (community_discussion) ─────────────────────────────────
export interface RitualField {
  key: string; label: string; placeholder?: string; required?: boolean;
  kind: 'text' | 'textarea' | 'list' | 'link' | 'choice'; choices?: string[]; mono?: boolean; maxLength?: number;
}
export type RitualVariant = 'standard' | 'chips' | 'prompt' | 'qa' | 'debate' | 'before_after' | 'manifesto';
export interface PublicRitual {
  key: string; week: number; name: string; icon: string; accent: string;
  ask: string; lead: string; postCta: string;
  fields: RitualField[]; headlineField: string; variant: RitualVariant;
  reaction: { emoji: string; label: string }; mechanic: { icon: string; caption: string };
  beforeAfter: [string, string] | null;
}
export interface RitualTileMember { id: string; name: string; avatar_url: string | null; level: number; initials: string }
export interface RitualTile {
  id: string; member: RitualTileMember; headline: string;
  values: Record<string, string | string[]>; link: string | null;
  like_count: number; viewer_has_liked: boolean; is_mine: boolean; created_at: string;
}
export interface RitualWall {
  card_id: string; week: number | null; title: string | null;
  ritual: PublicRitual; wall: RitualTile[]; my_post: RitualTile | null; count: number;
  split: { choices: string[]; counts: number[] } | null;
}
export type RitualValues = Record<string, string | string[]>;

// ── Assessments: Knowledge Check (quiz) + Evaluation ─────────────────────────
export type AssessmentKind = 'quiz' | 'evaluation';
export interface AssessmentQ { index: number; question: string; options: string[]; competency: string | null; correct_index?: number; explanation?: string | null }
export interface AssessmentItem {
  question: string; competency: string | null; options: string[];
  selected_index: number | null; correct_index: number; is_correct: boolean;
  explanation: string | null; time_ms: number | null;
}
export interface CompetencyScore { correct: number; total: number; pct: number }
export interface SectionProgress {
  week: number; beginning: number | null; current: number | null; growth: number | null;
  quiz_taken: boolean; evaluation_taken: boolean; evaluation_passed: boolean | null;
  per_competency: Array<{ domain: string; beginning: number | null; current: number | null; delta: number | null }>;
}
export interface AttemptReview {
  kind: AssessmentKind; score: number; correct_count: number; total_count: number;
  passed: boolean | null; pass_threshold: number | null; attempt_number: number;
  items: AssessmentItem[]; competency_scores: Record<string, CompetencyScore>; submitted_at: string | null;
}
export interface AssessmentView {
  kind: AssessmentKind; pass_threshold: number | null; question_count: number;
  questions: AssessmentQ[]; last_attempt: AttemptReview | null; section: SectionProgress | null;
}
export interface AssessmentResult {
  kind: AssessmentKind; score: number; correct_count: number; total_count: number;
  passed: boolean | null; pass_threshold: number | null; attempt_number: number;
  items: AssessmentItem[]; competency_scores: Record<string, CompetencyScore>;
  section: SectionProgress | null; completion: { outcome: any; artifact: any; readiness: Readiness } | null;
}
export interface AssessmentSubmit {
  responses: Array<{ index: number; selected_index: number | null; time_ms?: number | null }>;
  duration_ms?: number | null; started_at?: string | null;
}

// ── The Architect Time Machine (architect_mindset) ───────────────────────────
export interface AmOption { id: string; label: string; custom?: boolean }
export interface AmInterviewQuestion { id: string; text: string; mode: 'single' | 'multiple'; options: AmOption[]; dimension?: string }
export interface AmScenario {
  version: string; week: number; baseline: boolean; title: string; series: string; experience: string;
  /** Week 0's short first taste: 6 stages, no Part One interview / re-architecture / receipt / record / transfer */
  lite?: boolean;
  principle: string; tagline: string;
  request: { from: string; text: string };
  initial_system: string[];
  first_decision: { prompt: string; options: AmOption[] };
  zoom_out: { people: string[]; information: string[]; decisions: string[]; operations: string[]; titles?: { people?: string; information?: string; decisions?: string; operations?: string } };
  signature_reveals: string[];
  interview_part_1: AmInterviewQuestion[];
  interview_part_2: AmInterviewQuestion[];
  consequence: { horizon: Array<{ point: string; risk: number; note?: string }>; dashboard?: Array<{ label: string; value: string; trend?: 'up' | 'down' | 'flat' }>; reveal: string; lesson: string };
  rearchitecture: { prompt: string };
  receipt: { counts: Array<{ label: string; value: string }>; represented_hours: number; minutes: number; qualification: string };
  adr: { fields: string[]; title?: string };
  project_transfer: { prompt: string; questions: string[] };
  commitment_prompt: string;
}
export interface AmInterviewAnswer { choice?: string | null; choices?: string[]; custom?: string | null; explanation?: string | null }
export interface AmProgress {
  state: string;
  first_decision?: { choice?: string; custom?: string | null; reasoning?: string };
  revised_decision?: { choice?: string; custom?: string | null };
  interview?: Record<string, AmInterviewAnswer>;
  assumptions?: string[]; tradeoffs?: string[]; failure_modes?: string[];
  reflection?: string | null; commitment?: string | null;
  project_transfer?: { assumed_solution?: string; outcome?: string };
  flags?: { zoom_out_viewed?: boolean; consequence_viewed?: boolean };
  evaluation?: { baseline?: boolean; signal?: number; total?: number; stage?: { slug: string; label: string }; dimensions?: Array<{ key: string; label: string; weight: number; score: number; evidence: string; strength: string; gap: string }>; observation?: string; source?: string } | null;
}
export interface AmReceipt { counts: Array<{ label: string; value: string }>; represented_hours: number; minutes: number; ratio: number; qualification: string }
export interface AmLedger { lessons_completed: number; decisions_recorded: number; assumptions_discovered: number; failure_modes_examined: number; perspectives_encountered: number; represented_hours: number }
export interface AmGap { code: string; label: string }
/** The card's engagement points: its worth, and how many were newly credited by this call. */
export interface AmPoints { value: number; awarded_now: number }
export interface AmStateView { scenario: AmScenario; progress: AmProgress; status: string; receipt: AmReceipt; gaps: AmGap[]; ledger: AmLedger; points?: AmPoints }

// Week in Review (reflection) — the per-student data behind the weekly reflection panel.
export interface WrActivity {
  card_id: string; type: string; label: string; title: string; bucket: string; phase: string;
  minutes: number; completed: boolean; status: string; quiz_score: number | null;
}
export interface WrSkill { domain: string; label: string; beginning: number | null; current: number | null; delta: number | null; }
export interface WrSignals { readiness: number | null; application: string | null; application_text: string | null; direction: string | null; note: string | null; }
export interface WeekReview {
  program_id: string | null; week: number | null; week_title: string | null;
  stats: { total: number; completed: number; time_invested_min: number; points: number; growth_score: number };
  activities: WrActivity[];
  skills: WrSkill[];
  evaluation: { score: number | null; passed: boolean | null; growth: number | null } | null;
  survey: { avg_rating: number | null; open: string | null } | null;
  signals: WrSignals | null;
  generated_at: string;
}
export interface WrSignalsInput { readiness?: number | null; application?: string | null; application_text?: string | null; direction?: string | null; note?: string | null; }

export const runtimeApi = {
  open: (cardId: string) => portalApi.get(`/api/portal/runtime/cards/${cardId}`).then((r) => r.data as RtOpen),
  weekReview: (cardId: string) => portalApi.get(`/api/portal/runtime/cards/${cardId}/week-review`).then((r) => r.data as WeekReview),
  saveReflectionSignals: (cardId: string, body: WrSignalsInput) =>
    portalApi.post(`/api/portal/runtime/cards/${cardId}/week-review/signals`, body).then((r) => r.data as WrSignals),
  architectState: (cardId: string) => portalApi.get(`/api/portal/runtime/cards/${cardId}/architect/state`).then((r) => r.data as AmStateView),
  architectAdvance: (cardId: string, to: string, patch?: Partial<AmProgress>) =>
    portalApi.post(`/api/portal/runtime/cards/${cardId}/architect/advance`, { to, patch }).then((r) => r.data as { state: string; saved: boolean }),
  architectInterview: (cardId: string, part: 1 | 2, answers: Record<string, AmInterviewAnswer>) =>
    portalApi.post(`/api/portal/runtime/cards/${cardId}/architect/interview`, { part, answers }).then((r) => r.data as { saved: boolean; answered: number }),
  architectEvaluate: (cardId: string) =>
    portalApi.post(`/api/portal/runtime/cards/${cardId}/architect/evaluate`, {}).then((r) => r.data as { evaluation: AmProgress['evaluation']; gaps: AmGap[] }),
  architectComplete: (cardId: string) =>
    portalApi.post(`/api/portal/runtime/cards/${cardId}/architect/complete`, {}).then((r) => r.data as { already: boolean; points?: AmPoints; outcome?: any; artifact?: any; readiness?: Readiness; receipt: AmReceipt; evaluation: AmProgress['evaluation']; baseline: boolean; ledger: AmLedger }),
  architectLedger: (cardId: string) => portalApi.get(`/api/portal/runtime/cards/${cardId}/architect/ledger`).then((r) => r.data as { ledger: AmLedger }),
  nudge: (cardId: string) => portalApi.get(`/api/portal/runtime/cards/${cardId}/nudge`).then((r) => r.data as Nudge),
  // `attachments` = ids of files the student handed Cory on this turn
  // (read_attachments tool); the bytes were uploaded separately.
  mentor: (cardId: string, mode: string, message: string, history: Array<{ role: string; content: string }>, attachments: AttachmentRef[] = []) =>
    portalApi.post(`/api/portal/runtime/cards/${cardId}/mentor`, { mode, message, history, attachments }).then((r) => r.data as MentorReply),
  reflection: (cardId: string) => portalApi.get(`/api/portal/runtime/cards/${cardId}/reflection`).then((r) => r.data as { questions: string[] }),
  promptLab: (cardId: string, prompt: string, output?: string) => portalApi.post(`/api/portal/runtime/cards/${cardId}/prompt-lab`, { prompt, output }).then((r) => r.data as PromptEval),
  complete: (cardId: string, work?: string, reflection?: string) => portalApi.post(`/api/portal/runtime/cards/${cardId}/complete`, { work, reflection }).then((r) => r.data as { outcome: any; artifact: any; readiness: Readiness }),
  // `exiting` (C119): the learner is leaving the page, so send it as keepalive to survive unload.
  // Marks progress dirty on SUCCESS so a feed showing this card can refetch when the
  // drawer closes (watchProgressRefresh.ts). Marked here rather than in the drawer
  // because every watch surface - drawer, inline tile, ambient media - comes through
  // these two calls, so none of them has to remember. A REJECTED beat marks nothing:
  // it changed no server state, and VideoEmbed re-credits the seconds and retries.
  watch: (cardId: string, beat: { delta_s: number; position_s?: number | null; duration_s?: number | null; provider?: string | null }, exiting?: boolean) =>
    portalApi.post(`/api/portal/runtime/cards/${cardId}/watch`, beat, keepaliveConfig(exiting)).then((r) => {
      markWatchProgressSaved();
      return r.data as { watched_pct: number; required_pct: number | null; met: boolean };
    }),
  // Current watch verdict, no write: hydrates Mark complete on open so it starts dimmed until the bar is met,
  // and carries the stored playhead so the player can resume where the student left off.
  watchVerdict: (cardId: string) =>
    portalApi.get(`/api/portal/runtime/cards/${cardId}/watch`)
      .then((r) => r.data as { watched_pct: number; required_pct: number | null; met: boolean; position_s?: number | null; duration_s?: number | null }),
  // Blog 2-minute read gate (ambient blogs, keyed on blogId): heartbeat + collect.
  blogRead: (blogId: string, beat: { delta_s: number }) =>
    portalApi.post(`/api/portal/runtime/today/blog/${blogId}/read`, beat).then((r) => r.data as { read_s: number; required_s: number; met: boolean }),
  blogCollect: (blogId: string) =>
    portalApi.post(`/api/portal/runtime/today/blog/${blogId}/collect`, {}).then((r) => r.data as { points_awarded: number; already: boolean }),
  // Podcast / testimonial listen-to-earn (ambient media, keyed on the provider id):
  // playback beat → verdict → collect. 75% bar, 35 / 10 points, server-authoritative.
  mediaWatch: (kind: 'podcast' | 'testimonial', id: string, beat: { delta_s: number; position_s?: number | null; duration_s?: number | null; provider?: string | null }, exiting?: boolean) =>
    portalApi.post(`/api/portal/runtime/today/media/${kind}/${encodeURIComponent(id)}/watch`, beat, keepaliveConfig(exiting))
      .then((r) => {
        markWatchProgressSaved();
        return r.data as { watched_pct: number; required_pct: number; met: boolean };
      }),
  mediaVerdict: (kind: 'podcast' | 'testimonial', id: string) =>
    portalApi.get(`/api/portal/runtime/today/media/${kind}/${encodeURIComponent(id)}/watch`)
      .then((r) => r.data as { watched_pct: number; required_pct: number; met: boolean }),
  mediaCollect: (kind: 'podcast' | 'testimonial', id: string) =>
    portalApi.post(`/api/portal/runtime/today/media/${kind}/${encodeURIComponent(id)}/collect`, {})
      .then((r) => r.data as { points_awarded: number; already: boolean; watched_pct: number }),
  // In-Workspace reader: the post's article fetched + sanitized server-side so it can be
  // framed (the training site sends X-Frame-Options: DENY). ok:false ⇒ fall back to link.
  blogReader: (blogId: string) =>
    portalApi.get(`/api/portal/runtime/today/blog/${blogId}/reader`).then((r) => r.data as BlogReaderContent),
  // Generic dwell gate (passive-content types): heartbeat while the card is open.
  cardDwell: (cardId: string, beat: { delta_s: number }) =>
    portalApi.post(`/api/portal/runtime/cards/${cardId}/dwell`, beat).then((r) => r.data as { dwell_s: number; required_s: number; met: boolean }),
  readiness: () => portalApi.get('/api/portal/runtime/readiness').then((r) => r.data as Readiness),
  saveNote: (cardId: string, body: string, kind = 'note') => portalApi.post('/api/portal/runtime/notebook', { card_id: cardId, kind, body }).then((r) => r.data as RtNote),
  // The student's notes, newest first (the server caps at 200); the workstation notebook keeps this card's.
  notes: () => portalApi.get('/api/portal/runtime/notebook', { params: { kind: 'note' } }).then((r) => (r.data?.notes ?? []) as RtNote[]),
  comments: (cardId: string) => portalApi.get(`/api/portal/classroom/cards/${cardId}/comments`).then((r) => r.data as { comments: CardComment[] }),
  comment: (cardId: string, body: string) => portalApi.post(`/api/portal/classroom/cards/${cardId}/comments`, { body }).then((r) => r.data as { comment: CardComment }),
  survey: (cardId: string) => portalApi.get(`/api/portal/runtime/cards/${cardId}/survey`).then((r) => r.data as SurveyView),
  saveSurvey: (cardId: string, payload: { items: Array<{ index: number; rating: number | null; comment?: string | null }>; open?: string | null }) =>
    portalApi.post(`/api/portal/runtime/cards/${cardId}/survey`, payload).then((r) => r.data as { saved: true; answers: SurveyAnswers; points_awarded: number }),
  // Community Rituals: read the week's ritual + cohort wall, post/edit my answer, cheer a classmate's.
  ritualWall: (cardId: string) => portalApi.get(`/api/portal/runtime/cards/${cardId}/peer-wins`).then((r) => r.data as RitualWall),
  postRitual: (cardId: string, values: RitualValues) =>
    portalApi.post(`/api/portal/runtime/cards/${cardId}/peer-wins`, { values })
      .then((r) => r.data as { post: RitualTile; created: boolean; points_awarded: number }),
  cheerRitual: (cardId: string, postId: string) =>
    portalApi.post(`/api/portal/runtime/cards/${cardId}/peer-wins/${postId}/cheer`, {}).then((r) => r.data as { liked: boolean; like_count: number }),
  assessment: (cardId: string) => portalApi.get(`/api/portal/runtime/cards/${cardId}/assessment`).then((r) => r.data as AssessmentView),
  submitAssessment: (cardId: string, payload: AssessmentSubmit) =>
    portalApi.post(`/api/portal/runtime/cards/${cardId}/assessment`, payload).then((r) => r.data as AssessmentResult),
  // Deep Dive Field Guide: read upload status / upload the .html built in Claude Code (+100 pts, once).
  fieldGuideStatus: (cardId: string) => portalApi.get(`/api/portal/runtime/cards/${cardId}/field-guide`).then((r) => r.data as FieldGuideStatus),
  uploadFieldGuide: (cardId: string, file: File) => {
    const fd = new FormData(); fd.append('file', file);
    return portalApi.post(`/api/portal/runtime/cards/${cardId}/field-guide`, fd, { headers: { 'Content-Type': 'multipart/form-data' } }).then((r) => r.data as FieldGuideUploadResult);
  },
};
