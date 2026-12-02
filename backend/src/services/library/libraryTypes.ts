/**
 * Shared Library (LB2.1, CC-20261201-hn2n): the types the Library tables and services use. Spec section 7, C2, C8, C9, C12.
 *
 *   item      one skill or prompt in Global: a type, a name, an owner. It has NO audience: each version carries its own
 *             approved audience, fixed when it is approved (C8).
 *   version   one submitted copy of an item. Its envelope (type, name, every form field and the files, C9), the sha256 of
 *             that exact text, its check result and its submitter never change after it is submitted (a trigger enforces it).
 *   grant     one row per person, version and device, saved before the content is first sent to that device (C12).
 *   install   one row per person, item and device: the version in place on that device now, or none, and the number of the
 *             last change recorded for it (C2, D11).
 *   event     an append-only record of every submission, decision, pull and install change.
 */

export const LIBRARY_TYPES = ['skill', 'prompt'] as const;
export type LibraryType = (typeof LIBRARY_TYPES)[number];

export const VERSION_STATUSES = ['submitted', 'approved', 'sent_back', 'rejected', 'withdrawn', 'pulled'] as const;
export type VersionStatus = (typeof VERSION_STATUSES)[number];

export const AUDIENCES = ['employees', 'employees_and_interns'] as const;
export type Audience = (typeof AUDIENCES)[number];

export const EVENT_KINDS = ['submitted', 'approved', 'sent_back', 'rejected', 'withdrawn', 'pulled', 'install_change'] as const;
export type EventKind = (typeof EVENT_KINDS)[number];

/** One file of a share, as text, with a relative path (checked by the safety rules before it gets here). */
export interface ShareFile { path: string; text: string }

/** What a person shares: the fields the form asks for, by type (spec section 4). Every field is plain text. */
export interface ShareInput {
  type: LibraryType;
  name: string;
  /** Form fields, by type (libraryRules.json): a skill has description, howToUse, example, whyYouUseIt; a prompt has
   *  description, expectedOutput, example, whyYouUseIt. A prompt's text is its one file, prompt.md (LB2.2). */
  fields: Record<string, string>;
  files: ShareFile[];
}

/** The result of the safety check, stored with the version as JSON (LB2.2 fills it). Never the matched text. */
export interface CheckResult { blocked: boolean; findings: Array<{ file: string; line: number; rule: string; level: 'block' | 'warn' }> }

export interface SubmitShareInput {
  submitterEmail: string;
  idempotencyKey: string;
  /** Set when the share is a new version of an item the person can see (C5); otherwise the item is found by type and name. */
  itemId?: string | null;
  share: ShareInput;
  checkResult: CheckResult;
}

export interface SubmitShareResult {
  itemId: string;
  versionId: string;
  sha256: string;
  status: VersionStatus;
  /** True when this key had already been used with this same content, and the first result is returned. */
  replayed: boolean;
}

export interface VersionRow {
  id: string;
  item_id: string;
  version_number: number | null;
  envelope: string;
  sha256: string;
  check_result: CheckResult;
  submitter_email: string;
  idempotency_key: string;
  status: VersionStatus;
  approved_audience: Audience | null;
  created_at: string;
}

/** Errors a caller turns into an HTTP answer (C10: "not allowed" is 409 with an error class; missing or hidden is 404; malformed is 400). */
export class LibraryConflict extends Error {
  constructor(public readonly errorClass: 'IdempotencyConflict' | 'NameTaken' | 'NotAllowed', message: string) { super(message); this.name = 'LibraryConflict'; }
}
/** Malformed input: the caller answers 400 (contract enforcement: malformed input never reaches business logic). */
export class LibraryInvalid extends Error {
  constructor(message: string) { super(message); this.name = 'LibraryInvalid'; }
}
export class LibraryNotFound extends Error {
  constructor(message = 'not found') { super(message); this.name = 'LibraryNotFound'; }
}
