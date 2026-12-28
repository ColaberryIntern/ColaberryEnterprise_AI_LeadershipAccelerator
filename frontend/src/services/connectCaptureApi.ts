import api from '../utils/api';

/**
 * Synapse Connect capture client (SC5.5): upload a card photo or a voice note, save and edit the contact, confirm it,
 * and today's counts. Every call is `quiet`: the capture screen shows its own messages. Shapes mirror
 * backend/src/routes/admin/connectCaptureRoutes.ts and connectContactRoutes.ts.
 */
const BASE = '/api/admin/connect';
const quiet = { quiet: true } as const;

export const CARD_FIELDS = ['name', 'title', 'company', 'email', 'phone', 'website', 'address'] as const;
export type CardField = (typeof CARD_FIELDS)[number];
export interface ReadField { value: string | null; confidence: number; low: boolean }
export interface Inferred { value: string | null; inferred: true }
export interface CardExtraction { fields: Record<CardField, ReadField>; industry: Inferred; city: Inferred; source: 'model' | 'empty'; reason: string | null }
export type NoteResult = { kind: 'transcript'; text: string; seconds: number; editable: true } | { kind: 'text_box'; reason: string; audioKept: true };
export interface VoiceContact { fields: Record<CardField, ReadField>; missing: CardField[]; ambiguous: CardField[]; industry: Inferred; city: Inferred; reason: string | null }
export type CaptureReply =
  | { mode: 'card'; file_ref: string; extraction: CardExtraction }
  | { mode: 'note'; file_ref: string; note: NoteResult }
  | { mode: 'voice'; file_ref: string; note: NoteResult; contact: VoiceContact };

export type CaptureMethod = 'card_photo' | 'voice' | 'manual';
export interface ContactFieldsInput { name?: string; title?: string; company?: string; email?: string; phone?: string; website?: string; city?: string }
export interface ContactView {
  id: string; capture_id: string; method: string; name: string | null; title: string | null; company: string | null; email: string | null;
  phone: string | null; website: string | null; city: string | null; status: string; lead_id: number | null;
  cannot_be_lead_reason: string | null; duplicate_of: string | null; private_note: string | null;
}
export interface Match { id: string | number; name: string | null; email: string | null; company: string | null }
export interface Duplicates { key: 'email' | 'phone' | 'name_company' | null; leads: Match[]; contacts: Match[] }
export type LeadResult = { outcome: 'created'; leadId: number } | { outcome: 'attached'; leadId: number; matchedBy: string } | { outcome: 'refused'; reason: string } | null;
export interface Today { source: string; connections: number; sent: number; interested: number }

/** One id per capture, made on the phone, so a retry or a double tap saves the same contact. */
export function newCaptureId(random: () => string = () => (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`)): string {
  return `cap-${random()}`.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
}

export async function uploadCapture(file: Blob, mode: 'card' | 'note' | 'voice', filename: string): Promise<CaptureReply> {
  const form = new FormData();
  form.append('file', file, filename);
  return (await api.post(`${BASE}/captures?mode=${mode}`, form, quiet)).data;
}

export async function saveContact(body: {
  capture_id: string; method: CaptureMethod; fields: ContactFieldsInput; extraction?: Record<string, unknown> | null;
  private_note?: string | null; photo_path?: string | null; audio_path?: string | null;
}): Promise<{ contact: ContactView; created: boolean; duplicates: Duplicates }> {
  return (await api.post(`${BASE}/contacts`, body, quiet)).data;
}

export async function editContact(id: string, patch: ContactFieldsInput & { private_note?: string }): Promise<{ contact: ContactView; duplicates: Duplicates }> {
  return (await api.patch(`${BASE}/contacts/${encodeURIComponent(id)}`, patch, quiet)).data;
}

export async function confirmContact(id: string): Promise<{ contact: ContactView; lead: LeadResult }> {
  return (await api.post(`${BASE}/contacts/${encodeURIComponent(id)}/confirm`, {}, quiet)).data;
}

/** Starts the research, card and follow-up drafting (the worker lands in SC6.2a). */
/** Where Prepare is for one contact (SC6.2a): error_class is the last failure's, shown beside Retry. */
export interface PrepareState { status: string; attempts: number; max_attempts: number; error_class: string | null; running: boolean }

/** Queues Prepare (202), or reports it is already preparing (200). From prepare_failed this is the Retry. */
export async function prepareContact(id: string): Promise<{ prepare: PrepareState; outcome?: 'started' | 'already' }> {
  return (await api.post(`${BASE}/contacts/${encodeURIComponent(id)}/prepare`, {}, quiet)).data;
}

export async function getPrepareState(id: string): Promise<{ prepare: PrepareState }> {
  return (await api.get(`${BASE}/contacts/${encodeURIComponent(id)}/prepare`, quiet)).data;
}

export async function fetchToday(): Promise<Today> {
  return (await api.get(`${BASE}/today`, quiet)).data;
}
