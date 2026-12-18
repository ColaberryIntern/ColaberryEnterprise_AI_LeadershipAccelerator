import api from '../utils/api';
import type { SystemId } from './admissionsOpsApi';

/** The Admissions screen (AO6.1). Mirrors backend routes/admin/admissionsOpsAdmissionsRoutes.ts. Its own module so
 *  screens and tests that mock admissionsOpsApi are not affected. */
export interface AdmissionsPayload {
  generated_at: string;
  period: { label: string; starts_on: string; ends_on: string; from_target: boolean };
  counts: Array<{ key: string; label: string; value: number; source: SystemId; pulled_at: string; link: string | null }>;
  lifecycle: Array<{ stage: string; system: SystemId; value: number | null; pulled_at: string | null; note: string | null }>;
  pipeline: { source: SystemId; pulled_at: string; link: string; note: string; stages: Array<{ stage: string; label: string; n: number }> };
  /** AO10.1: the GHL Admissions Pipeline per stage; unread names why there is no number. */
  ghl_pipeline: { source: SystemId; pulled_at: string | null; pipeline: string; total: number | null; stages: Array<{ stage: string; n: number }>; unread: string | null };
  exceptions: Array<{ id: string; trigger: string; subject: string; reason: string }>;
  follow_ups: Array<{ appointment_id: string; lead_id: number; name: string; due_at: string; title: string | null; last_contact: { at: string; channel: string; gist: string | null } | null; link: string }>;
  open_house: { source: SystemId; pulled_at: string; events: Array<{ event_id: string; first_registered: string; registered: number; linked: number; paid_after: number }> };
  not_read: Array<{ what: string; why: string; needs: string }>;
  sources: { app_colaberry: string | null };
}

export async function getAdmissions(): Promise<AdmissionsPayload> {
  return (await api.get<AdmissionsPayload>('/api/admin/admissions-ops/admissions')).data;
}

/** Everyone registered for the current Open House, both rosters, with contact details (board request a7cc9323).
 *  Admin role AND admissions_ops section on the API; a 403 means this login lacks one of them. */
export interface OpenHouseRegistrant {
  name: string | null;
  email: string;
  phone: string | null;
  registered_via: 'our_form' | 'eventbrite' | 'both';
  registered_at: string | null;
}
export interface OpenHouseRegistrantList {
  generated_at: string;
  event: { event_id: string; name: string; starts_at: string | null } | null;
  eventbrite_status: 'ok' | 'unavailable' | 'not_configured';
  phones_status: 'ok' | 'unavailable';
  registrants: OpenHouseRegistrant[];
}

export async function getOpenHouseRegistrants(): Promise<OpenHouseRegistrantList> {
  return (await api.get<OpenHouseRegistrantList>('/api/admin/admissions-ops/open-house/registrants')).data;
}
