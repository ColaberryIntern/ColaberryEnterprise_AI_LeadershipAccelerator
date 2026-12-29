import type { Tone } from '../../../components/admin/shell/StatusBadge';
import type { ClientPlan } from '../EnterpriseClientMeetingCard';
import type { ClientDemo, ClientBusinessAccount } from '../EnterpriseClientDemoCard';

/** EV1.1: what an Enterprise Client signed up for. */
export type Engagement = 'build' | 'guide' | 'train';

/** Admin Enterprise Client shapes and small helpers (moved out of AdminEnterpriseClientsPage.tsx in EP1.3). */

export interface ClientRow {
  id: string;
  company: string;
  fullName: string;
  role: string;
  email: string;
  stage: string;
  service: string;
  /** EV1.1: what they signed up for (admin choice, else the form answer). */
  engagement: Engagement;
  engagementOverride: Engagement | null;
  startTiming: string;
  peopleCount: number | null;
  hoursPerWeek: number | null;
  hoursPerYear: number | null;
  createdAt: string;
  interviewedAt: string | null;
  basecampUrl: string | null;
}

export interface Message {
  subject: string | null;
  body: string | null;
  sentAt?: string | null;
  draftedAt?: string | null;
}

export interface ClientDetail extends ClientRow {
  phone: string;
  website: string;
  department: string;
  process: string;
  requiredReturn: string;
  otherDeciders: string;
  leadId: number | null;
  interviewedVia: string | null;
  writeup: Array<{ dimension: string; value: string }>;
  transcript: string | null;
  research: {
    summary?: string; industry?: string; size_signals?: string; systems?: string[]; open_questions?: string[]; site?: string | null;
    /** 2026-12-22: the sourced public dossier. Absent on research done before it; null when it could not be had. */
    dossier?: ClientDossier | null;
  } | null;
  /** 2026-12-22: where the research stands. Optional so older payloads still type. */
  researchState?: 'not_interviewed' | 'waiting' | 'running' | 'done' | 'gave_up';
  researchAttempts?: number;
  pilotOptions: Array<{ title: string; service: string; what_it_does: string; success_measure: string; first_step: string; why_this_fits: string; roi?: { hours_low: number | null; hours_high: number | null; share_low: number; share_high: number } }> | null;
  plan?: ClientPlan | null;
  demo?: ClientDemo | null;
  businessAccount?: ClientBusinessAccount | null;
  optionsEmail: Message;
  proposal: Message;
  signedAt: string | null;
  lostAt: string | null;
  lostReason: string | null;
  projectUrl: string | null;
  pricePlaceholder: string;
}

export const STAGE_TONE: Record<string, Tone> = {
  Form: 'neutral',
  Interviewed: 'info',
  'Options drafted': 'info',
  'Options sent': 'violet',
  'Proposal sent': 'warning',
  Signed: 'success',
  Lost: 'danger',
};

export const STAGES = ['Form', 'Interviewed', 'Options drafted', 'Options sent', 'Proposal sent', 'Signed', 'Lost'];

export const day = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric' }) : '';

/** One fact from the dossier. `source` is a URL our search read, or "interview". */
export interface DossierFact { text: string; source: string }
export interface ClientDossier {
  industry: string;
  location: string;
  sections: Partial<Record<'profile' | 'customers_and_work' | 'how_they_work' | 'industry_problem' | 'ai_in_industry' | 'competitors' | 'unknowns', DossierFact[]>>;
  sources: string[];
  dropped: number;
  generated_at: string;
  /** What the search cost. Present on dossiers built since 2026-12-22. */
  cost_usd?: number;
}

export const errorOf = (e: unknown): string => {
  const err = e as { response?: { data?: { error?: string } }; message?: string } | null;
  return err?.response?.data?.error || err?.message || 'Something went wrong';
};

/** 2026-12-29: the full build plan held for approval (backend clientPlanActions.clientPlanReview). */
export interface PlanFlag { code: string; message: string; details: string[] }
export interface PlanNotes { kickoff: string; decisions: Array<{ question: string; answer: string }> }
export interface ClientPlanReview {
  project: boolean;
  running: boolean;
  notes: PlanNotes;
  attempts: number;
  plan: {
    status: 'ready' | 'failed' | 'approved'; at: string; version?: number; sha?: string; stories?: number; requirements?: number; releases?: number;
    flags?: PlanFlag[]; sources?: Array<{ key: string; label: string; chars: number; used: number; readable: boolean }>; error_class?: string; approved_by?: string;
  } | null;
  outline: { releases: Array<{ key: string; name: string; goal: string; stories: Array<{ id: string; title: string }> }>; requirements: Array<{ id: string; statement: string }> } | null;
  published: { version: number; stories: number } | null;
  storiesOnBoard: number;
  pages: { state: 'none' | 'building' | 'failed' | 'behind' | 'current'; canRebuild: boolean; pages: Array<{ kind: string; planVersion: number | null; builtAt: string }> } | null;
}
