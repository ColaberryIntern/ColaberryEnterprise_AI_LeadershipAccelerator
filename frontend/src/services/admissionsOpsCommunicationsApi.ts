import api from '../utils/api';

/** Communications (AO7.2). Mirrors backend routes/admin/admissionsOpsCommunicationsRoutes.ts. Its own module so screens
 *  and tests that mock admissionsOpsApi are not affected. Nothing here sends: a draft goes to Approvals. */
export type InboxFilter = 'all' | 'unanswered' | 'email' | 'sms' | 'voice' | 'dm';
export type CommsChannel = 'email' | 'sms' | 'voice';
export interface InboxPayload {
  generated_at: string; window_days: number; filter: string; counts: { all: number; unanswered: number };
  threads: Array<{ ref: string; name: string; last_at: string; messages: number; channels: string[]; unanswered: boolean; days_since: number }>;
  not_read: Array<{ channel: string; needs: string }>; rule: string;
}
export interface ConsentState { channel: CommsChannel; state: 'opted_out' | 'no_opt_out_on_file'; source: string | null; since: string | null }
export interface ThreadPayload {
  ref: string; name: string; profile: string | null; window_days: number;
  messages: Array<{ at: string; channel: string; direction: 'inbound' | 'outbound'; source: string; subject: string | null; text: string; status: string }>;
  before_you_send: {
    commitments: Array<{ at: string; channel: string; direction: string; sentence: string }>; commitments_note: string;
    open: Array<{ kind: 'ticket' | 'approval'; label: string; since: string; link: string | null }>;
    consent: ConsentState[];
  };
}
export type PolicyFinding = { topic: string; label: string; state: 'covered'; policy: { doc_key: string; title: string; version: number; effective_on: string } } | { topic: string; label: string; state: 'no_policy'; note: string };
export interface DraftCheck { recipients: number; level: 3 | 5; bulk_note: string | null; channel: CommsChannel | null; opted_out: boolean; consent_note: string | null; policy: PolicyFinding[]; clear: boolean }

const BASE = '/api/admin/admissions-ops/communications';
export async function getInbox(filter: InboxFilter): Promise<InboxPayload> {
  return (await api.get<InboxPayload>(BASE, { params: { filter } })).data;
}
export async function getThread(ref: string): Promise<ThreadPayload> {
  return (await api.get<ThreadPayload>(`${BASE}/threads/${encodeURIComponent(ref)}`)).data;
}
export async function checkDraft(ref: string, input: { body: string; recipients: string; channel: CommsChannel | null }): Promise<DraftCheck> {
  return (await api.post<DraftCheck>(`${BASE}/threads/${encodeURIComponent(ref)}/check`, input)).data;
}
