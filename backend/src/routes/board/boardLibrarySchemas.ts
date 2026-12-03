import { z } from 'zod';
import { LIBRARY_ERROR_CLASSES } from '../../services/library/libraryRead';
import { AUDIENCES, LIBRARY_TYPES, VERSION_STATUSES } from '../../services/library/libraryTypes';
import { LIBRARY_ROLES } from '../../services/library/libraryAccess';

/**
 * Request and response contracts for the board's Library routes (LB2.4, CC-20261201-hn2n). Inbound shapes are checked
 * before any business logic; outbound shapes are checked by sendValidated (development: fail loud; production: log and
 * continue). No response shape has an email field: a person's email is never sent (spec safety rule 12, T4).
 *
 * Sizes (T14): a request body over LIBRARY_BODY_LIMIT is refused from its Content-Length before its content is read.
 * nginx allows 1 MB and Express 5 MB; this is smaller than both. Inside it, these caps are only a backstop: the server's
 * safety check (checkShare) applies the real limits (20 files, 256 KB, 16 KB a field), counting before reading.
 */
export const LIBRARY_BODY_LIMIT = 800 * 1024;

const Id = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
const Text = (max: number) => z.string().max(max);

export const ShareBody = z.object({
  /** One key per submission (libraryStore's KEY rule). */
  idempotencyKey: z.string().regex(/^[A-Za-z0-9._:-]{8,64}$/),
  /** A new version of an item the person can see (C5). */
  itemId: Id.nullable().optional(),
  share: z.object({
    type: z.enum(LIBRARY_TYPES),
    name: Text(320).min(1),
    fields: z.record(Text(40), Text(16_384)).refine((f) => Object.keys(f).length <= 8, 'too many fields'),
    files: z.array(z.object({ path: Text(200).min(1), text: Text(262_144) }).strict()).max(20),
  }).strict(),
  /** What the board's own check found. Accepted so older and newer boards both validate, and never read: the server checks again. */
  boardCheck: z.unknown().optional(),
}).strict();
export type ShareBodyIn = z.infer<typeof ShareBody>;

export const ItemsQuery = z.object({
  type: z.enum(LIBRARY_TYPES).optional(),
  page: z.coerce.number().int().min(1).max(10_000).optional(),
}).strict();

const Finding = z.object({ file: z.string(), line: z.number(), rule: z.string(), level: z.enum(['block', 'warn']) }).strict();
const Check = z.object({ blocked: z.boolean(), findings: z.array(Finding) }).strict();

export const ErrorOut = z.object({
  error: z.string(),
  error_class: z.enum(LIBRARY_ERROR_CLASSES),
  correlationId: z.string(),
  findings: z.array(Finding).optional(),
  limit: z.number().optional(),
  resetsAt: z.string().optional(),
  /** LB4.1 InstallConflict (D11): the highest change number in the person's own install row, and nothing else. */
  lastChangeNumber: z.number().int().min(0).optional(),
}).strict();

export const SubmitOut = z.object({
  itemId: z.string(), versionId: z.string(), sha256: z.string(), status: z.enum(VERSION_STATUSES), replayed: z.boolean(),
  check: Check, sharesToday: z.number(), dailyLimit: z.number(), resetsAt: z.string(),
}).strict();

export const MySharesOut = z.object({ shares: z.array(z.object({
  id: z.string(), itemId: z.string(), type: z.enum(LIBRARY_TYPES), name: z.string(), status: z.enum(VERSION_STATUSES),
  versionNumber: z.number().nullable(), submittedAt: z.string().nullable(), decidedAt: z.string().nullable(), reason: z.string().nullable(), check: Check,
}).strict()) }).strict();

export const WithdrawOut = z.object({ id: z.string(), status: z.literal('withdrawn'), replayed: z.boolean() }).strict();

const ItemBase = {
  id: z.string(), type: z.enum(LIBRARY_TYPES), name: z.string(), versionId: z.string(), versionNumber: z.number().nullable(),
  audience: z.enum(AUDIENCES), author: z.string().nullable(), usedBy: z.number(), approvedAt: z.string().nullable(),
};
export const ItemsOut = z.object({
  items: z.array(z.object({ ...ItemBase, description: z.string(), mine: z.boolean() }).strict()),
  page: z.number(), pageSize: z.number(), total: z.number(), pages: z.number(),
}).strict();

export const ItemOut = z.object({
  ...ItemBase, sha256: z.string(), fields: z.record(z.string(), z.string()),
  files: z.array(z.object({ path: z.string(), text: z.string() }).strict()),
}).strict();

/** LB4.4 (M0 Q3 = B): pull one version. The reason is required; the sha256 is the one the approver read. */
export const PullBody = z.object({
  pullKey: z.string().regex(/^[A-Za-z0-9._:-]{8,64}$/),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  reason: z.string().trim().min(1).max(2000),
}).strict();
export const PULL_OUTCOME_VALUES = ['restored', 'not_live', 'no_earlier', 'own_version', 'own_replacement', 'lookup_unclear'] as const;
export const PullOut = z.object({
  versionId: z.string(), itemId: z.string(), status: z.literal('pulled'), liveVersionId: z.string().nullable(),
  replacement: z.object({ versionId: z.string(), versionNumber: z.number().nullable(), audience: z.enum(AUDIENCES).nullable() }).strict().nullable(),
  outcome: z.enum(PULL_OUTCOME_VALUES), replayed: z.boolean(),
}).strict();

export const LibraryMeOut = z.object({
  role: z.enum(LIBRARY_ROLES), canUse: z.boolean(), audiences: z.array(z.enum(AUDIENCES)),
  dailyLimit: z.number(), sharesToday: z.number(), resetsAt: z.string(),
}).strict();
