/**
 * Knowledge storage (AO5.4). Documents are versioned and never edited: adding a version inserts a row with the next
 * number for its doc_key (UNIQUE (doc_key, version); a race loses on the index and is reported, never merged).
 * Approving or retiring a version is leadership's (mayEditTargets); anyone with the section may add a draft or one under
 * review. A new version keeps its document's kind.
 * Saved findings are keyed by the student plus the conclusion, so saving the same finding twice keeps one row.
 */
import { createHash } from 'crypto';
import { UniqueConstraintError } from 'sequelize';
import { z } from 'zod';
import AdmissionsOpsKnowledgeDocument from '../../../models/AdmissionsOpsKnowledgeDocument';
import AdmissionsOpsSavedFinding from '../../../models/AdmissionsOpsSavedFinding';
import { docKeyOf, type DocVersion } from './knowledgeRules';

const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)), 'Not a real date.');
export const DocumentInput = z.object({
  doc_key: z.string().regex(/^[a-z0-9-]{1,64}$/).optional(),
  kind: z.enum(['policy', 'procedure', 'decision', 'template']),
  title: z.string().trim().min(1).max(200),
  area: z.string().trim().min(1).max(64),
  effective_on: IsoDate,
  status: z.enum(['draft', 'under_review', 'approved', 'retired']),
  body: z.string().trim().min(1).max(20_000),
  channel: z.string().trim().max(64).optional(),
}).strict();
export type DocumentInput = z.infer<typeof DocumentInput>;

export const FindingInput = z.object({
  enterprise_ref: z.string().regex(/^[A-Za-z0-9-]{1,64}$/),
  subject_label: z.string().trim().min(1).max(200),
  conclusion: z.string().trim().min(1).max(5_000),
  open_questions: z.array(z.string().trim().min(1).max(500)).max(20).default([]),
}).strict();
export type FindingInput = z.infer<typeof FindingInput>;

export class VersionConflict extends Error { readonly error_class = 'VersionConflict'; }

const plain = (r: AdmissionsOpsKnowledgeDocument): DocVersion => ({ doc_key: r.doc_key, kind: r.kind, title: r.title, area: r.area, version: r.version,
  effective_on: r.effective_on, status: r.status, body: r.body, channel: r.channel ?? null, created_by: r.created_by });

export async function allVersions(): Promise<DocVersion[]> {
  // Newest versions first, so if the cap is ever reached it is the OLDEST versions that are left out, never the current one.
  return (await AdmissionsOpsKnowledgeDocument.findAll({ order: [['version', 'DESC'], ['doc_key', 'ASC']], limit: 5000 })).map(plain);
}

export async function versionsOf(docKey: string): Promise<DocVersion[]> {
  return (await AdmissionsOpsKnowledgeDocument.findAll({ where: { doc_key: docKey }, order: [['version', 'DESC']] })).map(plain);
}

/** A new document (version 1) or a new version of an existing one (doc_key given): the next number, never an edit. */
export async function addVersion(input: DocumentInput, by: string): Promise<DocVersion> {
  const key = input.doc_key ?? docKeyOf(input.title);
  const latest = await AdmissionsOpsKnowledgeDocument.max<number, AdmissionsOpsKnowledgeDocument>('version', { where: { doc_key: key } });
  if (!input.doc_key && latest) throw new VersionConflict(`A document named like this exists (${key}); add a new version of it instead.`);
  // A new version keeps the document's kind: a policy cannot become a template by adding a version.
  const kind = latest ? (await AdmissionsOpsKnowledgeDocument.findOne({ where: { doc_key: key }, order: [['version', 'ASC']] }))?.kind ?? input.kind : input.kind;
  try {
    const row = await AdmissionsOpsKnowledgeDocument.create({ ...input, kind, doc_key: key, version: (latest ?? 0) + 1, channel: input.channel ?? null, created_by: by });
    return plain(row);
  } catch (err) {
    if (err instanceof UniqueConstraintError) throw new VersionConflict('Someone added a version at the same moment; reload and try again.');
    throw err;
  }
}

export const findingKey = (ref: string, conclusion: string) => createHash('sha256').update(`${ref}\n${conclusion.trim().toLowerCase()}`).digest('hex').slice(0, 64);

/** Save a finding once: the same student and conclusion again returns the first row and adds nothing. */
export async function saveFinding(input: FindingInput, by: string): Promise<{ id: string; created: boolean }> {
  const [row, created] = await AdmissionsOpsSavedFinding.findOrCreate({
    where: { finding_key: findingKey(input.enterprise_ref, input.conclusion) },
    defaults: { finding_key: findingKey(input.enterprise_ref, input.conclusion), ...input, created_by: by },
  });
  return { id: row.id, created };
}

export async function listFindings(ref?: string) {
  const rows = await AdmissionsOpsSavedFinding.findAll({ where: ref ? { enterprise_ref: ref } : {}, order: [['created_at', 'DESC']], limit: 100 });
  return rows.map((r) => ({ id: r.id, enterprise_ref: r.enterprise_ref, subject_label: r.subject_label, conclusion: r.conclusion,
    open_questions: Array.isArray(r.open_questions) ? r.open_questions : [], created_by: r.created_by, created_at: new Date(r.created_at).toISOString() }));
}
