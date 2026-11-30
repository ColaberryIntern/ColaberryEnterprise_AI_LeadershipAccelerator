// Student "Settings" page backend. Owns the read + mutations behind
// /api/portal/settings: editable profile fields, the profile photo (avatar),
// and the uploaded resume FILE. Photo + resume are stored as base64 in the DB
// (not on disk) so they survive container redeploys and need no static serving.
//
// Idempotency: every write is a straight overwrite of the target row keyed on
// the authenticated enrollment id, so re-running any call lands the same state.
// Failure-first: validation is pure + total (no throw) and returns a typed
// error the caller maps to a 400; only genuine DB faults bubble to a 500.

import * as models from '../models';
import { Enrollment, OnboardingProfile, Cohort, Organization, OrgMember } from '../models';
import { parseUploadedResume, ResumeParseOutcome } from './resumeUploadParse';

// ── Caps + allow-lists ───────────────────────────────────────────────────────

/** Avatars are client-downscaled; this is a safety ceiling (~675KB decoded). */
export const AVATAR_MAX_CHARS = 900_000;
export const AVATAR_MIME_RE = /^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=\s]+$/;

/** Resume file cap. 3MB → ~4MB base64, safely under the 5mb express json limit. */
export const RESUME_MAX_BYTES = 3 * 1024 * 1024;
export const RESUME_ALLOWED_MIME: Record<string, string> = {
  'application/pdf': '.pdf',
  'application/msword': '.doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/rtf': '.rtf',
  'text/rtf': '.rtf',
  'text/plain': '.txt',
  'text/markdown': '.md',
};

const NAME_MAX = 255;
const SHORT_MAX = 120;
const LINKEDIN_MAX = 500;
const LONG_MAX = 600;

// Optional personalization fields (mostly captured from the resume/LinkedIn) and
// experience preferences. Stored in enrollments.intake_data_json (JSONB) — no
// dedicated columns needed.
const PERSONALIZATION_KEYS = ['industry', 'role', 'seniority', 'years_experience', 'location', 'goals', 'skills'] as const;
const PREF_STRING_KEYS = ['timezone', 'weekly_hours', 'primary_goal', 'preferred_contact', 'experience_level'] as const;
// `reply_notifications` — email me when someone replies to my post or comment.
// Lives here rather than on community_members deliberately: this is where every
// other "email me when…" preference already lives, it is where a student looks
// for them, and the JSONB store needs no migration. Booleans here default to
// opted-in (see readIntake below), which is what a notification nobody has
// opted out of should do.
const PREF_BOOL_KEYS = ['email_updates', 'event_reminders', 'weekly_digest', 'community_visible', 'reply_notifications'] as const;
type PersonalizationKey = typeof PERSONALIZATION_KEYS[number];
type PrefStringKey = typeof PREF_STRING_KEYS[number];
type PrefBoolKey = typeof PREF_BOOL_KEYS[number];

// ── Types ────────────────────────────────────────────────────────────────────

export interface SettingsView {
  account: {
    id: string;
    full_name: string;
    email: string;
    tier: string;
    enrollment_type: string;
    status: string;
    cohort_name: string | null;
    member_since: Date | null;
    is_org_manager: boolean;
    /**
     * `has_real_name` is false when the org name is only the fallback to the
     * owner's own name, because no company was supplied at signup. This lets the
     * portal show the real company where there is one and a generic label where
     * there is not -- see resolveManagedOrg for why the stored name cannot
     * answer this by itself.
     */
    org: ManagedOrgView | null;
    /**
     * EP1.7: the Enterprise Client Portal for ANY member of the company (owner, manager, or invited
     * colleague), so sign-in can land them on /ai-project once Ali opens the portal for their company.
     * Deliberately separate from `org` (the managed-org view), which useOrgManager and the portal's
     * manager navigation read to decide who is a manager: widening `org` would make members managers.
     */
    client_portal: { enabled: boolean };
  };
  profile: {
    title: string | null;
    company: string | null;
    company_size: string | null;
    phone: string | null;
    linkedin_url: string | null;
  };
  avatar_data_url: string | null;
  resume: { file_name: string; mime: string | null; size_bytes: number; uploaded_at: Date | null } | null;
  /** Present only on the resume-upload response: whether the file was actually read. */
  resume_parse?: ResumeParseOutcome;
  personalization: Record<PersonalizationKey, string | null>;
  preferences: Record<PrefStringKey, string | null> & Record<PrefBoolKey, boolean>;
}

export interface ProfilePatchInput {
  full_name?: unknown;
  title?: unknown;
  company?: unknown;
  company_size?: unknown;
  phone?: unknown;
  linkedin_url?: unknown;
  personalization?: unknown;
  preferences?: unknown;
}

export interface SanitizedProfilePatch {
  enrollment: { full_name?: string; title?: string; company?: string; company_size?: string; phone?: string };
  linkedin_url?: string | null;
  intake?: { personalization?: Record<string, string>; preferences?: Record<string, string | boolean> };
}

export type Validation = { ok: true } | { ok: false; error: string };

// ── Pure validators / sanitizers (exported for unit tests) ───────────────────

/** Approx decoded byte length of a base64 string (ignoring whitespace/padding). */
export function base64Bytes(b64: string): number {
  const clean = (b64 || '').replace(/\s/g, '');
  if (!clean) return 0;
  const pad = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  return Math.floor((clean.length * 3) / 4) - pad;
}

export function validateAvatarDataUrl(dataUrl: unknown): Validation {
  if (typeof dataUrl !== 'string' || !dataUrl) return { ok: false, error: 'A base64 image data URL is required' };
  if (dataUrl.length > AVATAR_MAX_CHARS) return { ok: false, error: 'Image is too large — please use a smaller photo' };
  if (!AVATAR_MIME_RE.test(dataUrl)) return { ok: false, error: 'Only PNG, JPEG, WEBP or GIF images are accepted' };
  return { ok: true };
}

export interface ResumeUploadInput { file_name?: unknown; mime?: unknown; data_base64?: unknown }

export function validateResumeUpload(input: ResumeUploadInput): Validation {
  const name = typeof input.file_name === 'string' ? input.file_name.trim() : '';
  const mime = typeof input.mime === 'string' ? input.mime : '';
  const data = typeof input.data_base64 === 'string' ? input.data_base64 : '';
  if (!name) return { ok: false, error: 'A file name is required' };
  if (!data) return { ok: false, error: 'File data is required' };
  if (!RESUME_ALLOWED_MIME[mime]) return { ok: false, error: 'Accepted file types: PDF, Word, RTF, Text, Markdown' };
  if (base64Bytes(data) > RESUME_MAX_BYTES) return { ok: false, error: 'Resume must be 3 MB or smaller' };
  return { ok: true };
}

/** Trim, cap, and normalise the editable profile fields. Only provided keys are
 *  written, so a patch never blanks a field the client didn't send. Empty-string
 *  clears an optional field (except full_name, which must stay non-empty). */
export function sanitizeProfilePatch(input: ProfilePatchInput): { ok: true; patch: SanitizedProfilePatch } | { ok: false; error: string } {
  const patch: SanitizedProfilePatch = { enrollment: {} };
  const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : undefined);

  if (input.full_name !== undefined) {
    const name = str(input.full_name, NAME_MAX);
    if (!name) return { ok: false, error: 'Name cannot be empty' };
    patch.enrollment.full_name = name;
  }
  if (input.title !== undefined) patch.enrollment.title = str(input.title, NAME_MAX) ?? '';
  if (input.company !== undefined) patch.enrollment.company = str(input.company, NAME_MAX) ?? '';
  if (input.company_size !== undefined) patch.enrollment.company_size = str(input.company_size, SHORT_MAX) ?? '';
  if (input.phone !== undefined) patch.enrollment.phone = str(input.phone, SHORT_MAX) ?? '';

  if (input.linkedin_url !== undefined) {
    const url = str(input.linkedin_url, LINKEDIN_MAX) ?? '';
    if (url && !/^https?:\/\/([\w-]+\.)*linkedin\.com\//i.test(url)) {
      return { ok: false, error: 'Enter a valid LinkedIn profile URL (https://www.linkedin.com/…)' };
    }
    patch.linkedin_url = url || null;
  }

  // Optional personalization + preferences → intake_data_json (whitelisted keys only).
  const intake: { personalization?: Record<string, string>; preferences?: Record<string, string | boolean> } = {};
  if (input.personalization && typeof input.personalization === 'object') {
    const src = input.personalization as Record<string, unknown>;
    const p: Record<string, string> = {};
    for (const k of PERSONALIZATION_KEYS) if (src[k] !== undefined) p[k] = str(src[k], LONG_MAX) ?? '';
    if (Object.keys(p).length) intake.personalization = p;
  }
  if (input.preferences && typeof input.preferences === 'object') {
    const src = input.preferences as Record<string, unknown>;
    const pref: Record<string, string | boolean> = {};
    for (const k of PREF_STRING_KEYS) if (src[k] !== undefined) pref[k] = str(src[k], SHORT_MAX) ?? '';
    for (const k of PREF_BOOL_KEYS) if (src[k] !== undefined) pref[k] = !!src[k];
    if (Object.keys(pref).length) intake.preferences = pref;
  }
  if (intake.personalization || intake.preferences) patch.intake = intake;

  const touchesEnrollment = Object.keys(patch.enrollment).length > 0;
  if (!touchesEnrollment && patch.linkedin_url === undefined && !patch.intake) {
    return { ok: false, error: 'No changes provided' };
  }
  return { ok: true, patch };
}

/** Defaulted personalization + preferences view from an enrollment's intake JSON. */
function readIntakeViews(intakeRaw: unknown): Pick<SettingsView, 'personalization' | 'preferences'> {
  const intake = (intakeRaw && typeof intakeRaw === 'object') ? (intakeRaw as any) : {};
  const per = (intake.personalization && typeof intake.personalization === 'object') ? intake.personalization : {};
  const pref = (intake.preferences && typeof intake.preferences === 'object') ? intake.preferences : {};
  const personalization = {} as Record<PersonalizationKey, string | null>;
  for (const k of PERSONALIZATION_KEYS) personalization[k] = per[k] || null;
  const preferences = {} as Record<PrefStringKey, string | null> & Record<PrefBoolKey, boolean>;
  for (const k of PREF_STRING_KEYS) preferences[k] = pref[k] || null;
  for (const k of PREF_BOOL_KEYS) preferences[k] = pref[k] === undefined ? true : !!pref[k]; // default opted-in
  return { personalization, preferences };
}

// ── Reads ────────────────────────────────────────────────────────────────────

/** The organization this enrollment manages (owner OR role='manager'), or null.
 *  Mirrors requireOrgManager's resolution so the Settings account block and the
 *  org routes agree on who is a manager.
 *
 *  `has_real_name` answers a question the stored name CANNOT answer on its own.
 *  `registerManager` sets `organizations.name = company || the person's own name`
 *  (orgService.ts), so an org always has a non-empty name and "is the name set?"
 *  is always true. Displaying it unconditionally would label a solo signup's
 *  workspace "Dana Reyes" where a company name belongs.
 *
 *  The test is therefore whether the org name is EXACTLY the owner's full name,
 *  which is the only way the fallback can produce it. It is a heuristic, and the
 *  one case it gets wrong is a company named precisely after its owner with no
 *  other word ("Dana Reyes", not "Dana Reyes Consulting") — that falls back to
 *  the generic label, which is a harmless miss. The alternative, a schema column
 *  recording whether the field was filled in, is not worth a migration for a
 *  label. */
/**
 * `is_enterprise_client` (W45): this business account belongs to someone who booked a demo pilot, so the
 * portal lands them on their build dashboard (/portal/client) instead of the training pages. It is the
 * W38 link (an enterprise_intakes row with this org_id), NOT organization_type: every business account
 * is 'enterprise_customer' by default, so the type alone cannot tell a client from a /try signup.
 */
export interface ManagedOrgView { id: string; name: string; has_real_name: boolean; is_enterprise_client: boolean }

/** Never throws: a failed lookup reads as "not a client", which only means the plain training landing. */
export async function isEnterpriseClientOrg(orgId: string): Promise<boolean> {
  try {
    const intakes = (models as unknown as { EnterpriseIntake?: { count: (o: unknown) => Promise<number> } }).EnterpriseIntake;
    if (!intakes) return false;
    return (await intakes.count({ where: { org_id: orgId } })) > 0;
  } catch (err) {
    console.warn(JSON.stringify({ level: 'warn', service: 'backend', event: 'enterprise_client_flag_failed', outcome: 'partial',
      error_class: (err as Error)?.name || 'UnknownError', context: { org_id: orgId } }));
    return false;
  }
}

async function resolveManagedOrg(
  enrollmentId: string,
  ownerFullName?: string | null,
): Promise<ManagedOrgView | null> {
  let org: any = await Organization.findOne({
    where: { owner_enrollment_id: enrollmentId },
    order: [['created_at', 'ASC']],
  });
  if (!org) {
    const membership: any = await OrgMember.findOne({ where: { enrollment_id: enrollmentId, role: 'manager' } });
    if (membership) org = await Organization.findByPk(membership.org_id);
  }
  if (!org) return null;

  const name = String(org.name ?? '').trim();
  const owner = String(ownerFullName ?? '').trim();
  const isFallbackToPersonName = owner.length > 0 && name.toLowerCase() === owner.toLowerCase();

  return { id: org.id, name: org.name, has_real_name: name.length > 0 && !isFallbackToPersonName, is_enterprise_client: await isEnterpriseClientOrg(org.id) };
}

/**
 * W49 (Ali, 2026-11-29: "The default for business profiles should not be campus view."): true when this
 * enrollment belongs to ANY business account: owns one, manages one, or was invited into one as a member.
 * isOrgManager (below) answers only the first two, so an invited coworker used to start in campus view.
 */
export async function belongsToBusinessAccount(enrollmentId: string): Promise<boolean> {
  if ((await resolveManagedOrg(enrollmentId)) !== null) return true;
  return (await OrgMember.findOne({ where: { enrollment_id: enrollmentId }, attributes: ['id'] })) !== null;
}

/** True when this enrollment owns or manages an organization: the same answer the frontend receives as
 *  is_org_manager (getSettings below). Exported for the campus staff-desk audience (C5); no logic of its own. */
export async function isOrgManager(enrollmentId: string): Promise<boolean> {
  return (await resolveManagedOrg(enrollmentId)) !== null;
}

/** The id of the organization this enrollment manages (owner first, else a manager membership), or null. Exported for the
 *  campus team-only rule (C6); the same lookup as is_org_manager, no logic of its own. */
export async function managedOrgIdFor(enrollmentId: string): Promise<string | null> {
  return (await resolveManagedOrg(enrollmentId))?.id ?? null;
}

/** The organization this enrollment manages with its has_real_name verdict, exactly as Settings computes it (the viewer's
 *  full name is the fallback test). Exported for the campus partner's company line (C23 WP-9); no logic of its own. */
export async function managedOrgFor(enrollmentId: string): Promise<{ id: string; name: string; has_real_name: boolean } | null> {
  const e: any = await Enrollment.findByPk(enrollmentId, { attributes: ['full_name'] });
  return resolveManagedOrg(enrollmentId, e?.full_name ?? null);
}

/**
 * EP1.7: is the client portal open for this person's company (any membership, not only managers)?
 * Never throws: a failed lookup reads as closed, which only means the usual landing (Today).
 * Loaded on demand to keep this module's import graph unchanged.
 */
async function clientPortalFlag(enrollmentId: string): Promise<{ enabled: boolean }> {
  try {
    const { portalStatusFor } = await import('./clientPortal/clientPortalSwitch');
    return { enabled: (await portalStatusFor(enrollmentId)).enabled };
  } catch (err) {
    console.warn(JSON.stringify({ level: 'warn', service: 'backend', event: 'client_portal_flag_failed', outcome: 'partial',
      error_class: (err as Error)?.name || 'UnknownError', context: { enrollment_id: enrollmentId } }));
    return { enabled: false };
  }
}

export async function getSettings(enrollmentId: string): Promise<SettingsView | null> {
  const e: any = await Enrollment.findByPk(enrollmentId, {
    include: [
      { model: OnboardingProfile, as: 'onboardingProfile', required: false },
      { model: Cohort, as: 'cohort', required: false },
    ],
  });
  if (!e) return null;
  const op = e.onboardingProfile || null;
  const managedOrg = await resolveManagedOrg(enrollmentId, e.full_name);
  return {
    account: {
      id: e.id,
      full_name: e.full_name,
      email: e.email,
      tier: e.tier || 'member',
      enrollment_type: e.enrollment_type || 'standard',
      status: e.status || 'active',
      cohort_name: e.cohort?.name ?? null,
      member_since: e.created_at ?? null,
      is_org_manager: managedOrg !== null,
      org: managedOrg,
      client_portal: await clientPortalFlag(enrollmentId),
    },
    profile: {
      title: e.title || null,
      company: e.company || null,
      company_size: e.company_size || null,
      phone: e.phone || null,
      linkedin_url: op?.linkedin_url || null,
    },
    avatar_data_url: e.avatar_data_url || null,
    resume: op?.resume_file_name
      ? {
          file_name: op.resume_file_name,
          mime: op.resume_mime || null,
          size_bytes: base64Bytes(op.resume_data || ''),
          uploaded_at: op.resume_uploaded_at || null,
        }
      : null,
    ...readIntakeViews(e.intake_data_json),
  };
}

/** Fetch the decoded resume file for an authenticated download. */
export async function getResumeFile(
  enrollmentId: string,
): Promise<{ file_name: string; mime: string; buffer: Buffer } | null> {
  const op: any = await OnboardingProfile.findOne({ where: { enrollment_id: enrollmentId } });
  if (!op || !op.resume_data || !op.resume_file_name) return null;
  return {
    file_name: op.resume_file_name,
    mime: op.resume_mime || 'application/octet-stream',
    buffer: Buffer.from(op.resume_data, 'base64'),
  };
}

// ── Writes (idempotent overwrites keyed on enrollment id) ────────────────────

/** Upsert the onboarding-profile row so avatar/resume writes never miss. */
async function onboardingRow(enrollmentId: string): Promise<any> {
  const existing = await OnboardingProfile.findOne({ where: { enrollment_id: enrollmentId } });
  if (existing) return existing;
  return OnboardingProfile.create({ enrollment_id: enrollmentId } as any);
}

export async function updateProfile(enrollmentId: string, patch: SanitizedProfilePatch): Promise<SettingsView | null> {
  const e: any = await Enrollment.findByPk(enrollmentId);
  if (!e) return null;
  if (Object.keys(patch.enrollment).length > 0) await e.update(patch.enrollment);
  if (patch.linkedin_url !== undefined) {
    const op = await onboardingRow(enrollmentId);
    await op.update({ linkedin_url: patch.linkedin_url });
  }
  if (patch.intake) {
    // Deep-merge into the existing intake JSON so we never drop other keys.
    const cur = (e.intake_data_json && typeof e.intake_data_json === 'object') ? e.intake_data_json : {};
    const merged = {
      ...cur,
      personalization: { ...(cur.personalization || {}), ...(patch.intake.personalization || {}) },
      preferences: { ...(cur.preferences || {}), ...(patch.intake.preferences || {}) },
    };
    await e.update({ intake_data_json: merged });
  }
  return getSettings(enrollmentId);
}

export async function setAvatar(enrollmentId: string, dataUrl: string): Promise<SettingsView | null> {
  const e = await Enrollment.findByPk(enrollmentId);
  if (!e) return null;
  await (e as any).update({ avatar_data_url: dataUrl });
  return getSettings(enrollmentId);
}

export async function clearAvatar(enrollmentId: string): Promise<SettingsView | null> {
  const e = await Enrollment.findByPk(enrollmentId);
  if (!e) return null;
  await (e as any).update({ avatar_data_url: null });
  return getSettings(enrollmentId);
}

export async function setResume(
  enrollmentId: string,
  input: { file_name: string; mime: string; data_base64: string },
): Promise<SettingsView | null> {
  const e = await Enrollment.findByPk(enrollmentId);
  if (!e) return null;
  const op = await onboardingRow(enrollmentId);
  const cleanB64 = input.data_base64.replace(/\s/g, '');
  await op.update({
    resume_file_name: input.file_name.slice(0, NAME_MAX),
    resume_mime: input.mime,
    resume_data: cleanB64,
    resume_uploaded_at: new Date(),
  });

  // Parse the uploaded resume (pdf/docx/rtf/txt) and prefill the profile from it.
  // Runs inline so the profile is ready when the client re-reads the prefill.
  // A parse failure never fails the upload, but it is no longer silent: the outcome
  // is logged and returned, so the page can say "we couldn't read this" (see
  // resumeUploadParse.ts for the failure modes and the one retry).
  let resume_parse: ResumeParseOutcome;
  try {
    const { extractTextFromBuffer } = await import('./fileExtractionService');
    const { ingestResumeFileText } = await import('./resumeIngestService');
    resume_parse = await parseUploadedResume(enrollmentId, Buffer.from(cleanB64, 'base64'), input.file_name, {
      extractText: extractTextFromBuffer,
      ingest: (id, text) => ingestResumeFileText(id, text),
    });
  } catch (err: any) {
    // Only a module that fails to load lands here; the parser itself never throws.
    console.warn(JSON.stringify({ level: 'warn', service: 'backend', event: 'resume_upload_parse', outcome: 'failure', error_class: 'ModuleLoadError', context: { enrollment_id: enrollmentId, message: err?.message } }));
    resume_parse = { status: 'failed', attempts: 0, error_class: 'ExtractionError' };
  }

  // Award the one-time "profile set up" points (+25) for uploading a resume /
  // LinkedIn PDF — this is the "Upload your resume" setup step. Idempotent per
  // enrollment (event_key 'profile_completed'), so re-uploading never re-awards.
  // Best-effort: a points failure must never fail the upload.
  try {
    const { award } = await import('./pointsService');
    await award(enrollmentId, { eventType: 'profile_completed' });
  } catch (err: any) {
    console.warn('[Settings] resume points award (non-fatal):', err?.message);
  }

  const settings = await getSettings(enrollmentId);
  return settings ? { ...settings, resume_parse } : null;
}

export async function clearResume(enrollmentId: string): Promise<SettingsView | null> {
  const e = await Enrollment.findByPk(enrollmentId);
  if (!e) return null;
  const op = await OnboardingProfile.findOne({ where: { enrollment_id: enrollmentId } });
  if (op) {
    await (op as any).update({
      resume_file_name: null,
      resume_mime: null,
      resume_data: null,
      resume_uploaded_at: null,
    });
  }
  return getSettings(enrollmentId);
}
