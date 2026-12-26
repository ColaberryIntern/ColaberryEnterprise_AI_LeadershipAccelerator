import api from '../utils/api';

/**
 * Explorer Growth auto-approval: the client for `routes/admin/mayaAutoApproveRoutes.ts`.
 * A field-for-field mirror of the backend's `AutoApproveStatus`, because a frontend module cannot
 * import a backend type. Its own file because `mayaConsoleApi.ts` is near the file ceiling.
 *
 * Like the review queue's client, it cannot name a decider (the server reads the session) and it
 * cannot approve a message: the only writes are the dials and a Flag that switches it off.
 */

export interface AutoApproveTrip {
  reason: 'auto_send_failed' | 'recipient_became_unsendable' | 'flagged_by_reviewer';
  at: string;
  detail: string;
}

export interface AutoApproveSettings {
  enabled: boolean;
  dailyCap: number;
  copyToReviewer: boolean;
  copyTo: string;
  /** 'each' = a copy per send, 'digest' = one daily summary with a sample of 10. Absent from older backends. */
  copyMode?: 'each' | 'digest';
  /** Tripwire: percent of the last 7 days' sends, never fewer than 1. Absent from older backends. */
  tripPercent?: number;
  maxAgeHours: number;
  minScore: number;
  /** Stricter-only pacing dials: never below 1 minute, 3 days, or outside 8:00-19:00 Central. */
  minGapMinutes: number;
  perPersonDays: number;
  windowStartHour: number;
  windowEndHour: number;
  /** Schedule dials; absent from a backend older than them. 0 = Sunday. */
  activeDays?: number[];
  checkEveryMinutes?: number;
  spreadEvenly?: boolean;
  tripped: AutoApproveTrip | null;
  enabledAt: string | null;
  updatedBy: string | null;
  updatedAt: string | null;
}

export interface AutoApproveRange { min: number; max: number }

export interface AutoApproveStanding {
  decisions: number;
  rejections: number;
  decisionsShort: number;
  rejectionsShort: number;
  meetsFloor: boolean;
  floor: { decisions: number; rejections: number };
}

export interface AutoApproveRecent {
  id: string;
  subject: string | null;
  recipient_ref: string;
  status: string;
  decided_at: string | null;
  delivered_at: string | null;
}

export interface AutoApproveStatus {
  settings: AutoApproveSettings;
  limits: {
    dailyCap: AutoApproveRange; maxAgeHours: AutoApproveRange; minScore: AutoApproveRange;
    /** Absent from a backend older than the pacing dials; the panel then hides them. */
    minGapMinutes?: AutoApproveRange; perPersonDays?: AutoApproveRange;
    windowStartHour?: AutoApproveRange; windowEndHour?: AutoApproveRange;
    checkEveryMinutes?: AutoApproveRange;
    tripPercent?: AutoApproveRange;
  };
  defaults: AutoApproveSettings;
  standing: AutoApproveStanding;
  locked_reason: string | null;
  auto_sent_today: number;
  /** Earliest Central time each of the day's sends may go, from the saved dials. */
  planned_send_times?: string[];
  recent: AutoApproveRecent[];
}

export type AutoApproveUpdate = Partial<Pick<AutoApproveSettings,
  'enabled' | 'dailyCap' | 'copyToReviewer' | 'copyTo' | 'maxAgeHours' | 'minScore'
  | 'minGapMinutes' | 'perPersonDays' | 'windowStartHour' | 'windowEndHour'
  | 'activeDays' | 'checkEveryMinutes' | 'spreadEvenly' | 'copyMode' | 'tripPercent'>>;

export async function getAutoApprove(): Promise<AutoApproveStatus> {
  return (await api.get<AutoApproveStatus>('/api/admin/maya/auto-approve')).data;
}

export async function updateAutoApprove(update: AutoApproveUpdate): Promise<AutoApproveSettings> {
  return (await api.put<{ ok: true; settings: AutoApproveSettings }>('/api/admin/maya/auto-approve', update)).data.settings;
}

/** "I did not like this one": switches auto-approval off and records why. */
export async function flagAutoSent(id: string): Promise<AutoApproveSettings> {
  return (await api.post<{ ok: true; settings: AutoApproveSettings }>(`/api/admin/maya/auto-approve/flag/${encodeURIComponent(id)}`)).data.settings;
}

/** A refusal carries `message`; a 400 or 500 carries `error`. Show whichever is there. */
export function autoApproveErrorMessage(e: unknown, fallback: string): string {
  const d = (e as { response?: { data?: { message?: string; error?: string; issues?: string[] } } })?.response?.data;
  return d?.message || (d?.issues?.length ? `${d.error}: ${d.issues.join('; ')}` : d?.error) || fallback;
}
