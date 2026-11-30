/**
 * Staff side of the Proposal room (EP2.2): /api/admin/enterprise-clients/:id/portal/proposals.
 * Staff add a numbered version (title, summary, the sections a client can ask about, documents from the company's
 * shared files), publish it (its documents become client-visible in the same transaction), reply to a client's
 * question, and keep internal negotiation notes that live in a staff-only table no client service reads.
 *
 * Idempotent: a version is created once per client_key; the version number is MAX+1 inside one INSERT, and the
 * UNIQUE (org_id, version) index turns a concurrent double create into a clear 409 instead of two version 3s.
 * An accepted version cannot be unpublished (the client's record of what they accepted must stay visible).
 */
import { z } from 'zod';
import { QueryTypes, UniqueConstraintError, type Model } from 'sequelize';
import { sequelize } from '../../config/database';
import { ClientProposal, ClientProposalComment, ClientProposalAcceptance, ClientProposalNote, ClientFile } from '../../models';
import { staffRead, companyRoster, staffDisplayNames } from './clientPortalReads';
import { ProposalRefused, sectionsOf, documentsOf, threads, type CommentThread, type ProposalDocumentRef } from './proposalShared';

const text = (max: number) => z.string().trim().min(1).max(max);
export const createProposalSchema = z.object({
  title: text(200),
  summary: z.string().trim().max(4000).nullable().optional(),
  sections: z.array(text(120)).min(1).max(20),
  documents: z.array(z.object({ fileId: z.string().uuid(), label: text(120) }).strict()).max(5).default([]),
  clientKey: text(64).optional(),
}).strict();
export const visibilityBody = z.object({ clientVisible: z.boolean() }).strict();
// Every staff write carries a key (AUTH-SET: a double POST with the same key leaves one row; a client-visible reply
// must never appear twice).
export const replyBody = z.object({ parentId: z.string().uuid(), body: text(4000), clientKey: text(64) }).strict();
export const noteBody = z.object({ body: text(4000), clientKey: text(64) }).strict();

export interface StaffProposal {
  id: string; version: number; title: string; summary: string | null; sections: string[]; documents: ProposalDocumentRef[];
  clientVisible: boolean; createdAt: string;
  comments: CommentThread[];
  acceptance: { signerName: string; signerTitle: string; version: number; acceptedAt: string } | null;
  notes: Array<{ id: string; body: string; author: string; at: string }>;
}

const v = (m: Model, k: string) => m.get(k) as never;
const iso = (d: unknown) => (d instanceof Date ? d.toISOString() : String(d));

async function authorNames(orgId: string, rows: Model[]): Promise<{ client: Map<string, string>; staff: Map<string, string> }> {
  const adminIds = Array.from(new Set(rows.map((r) => v(r, 'author_admin_id') as string | null).filter((x): x is string => Boolean(x))));
  const [roster, staff] = await Promise.all([companyRoster(orgId), staffDisplayNames(adminIds)]);
  return { client: new Map(roster.map((p) => [p.enrollmentId, p.name])), staff };
}

export async function listProposals(orgId: string): Promise<{ proposals: StaffProposal[]; files: Array<{ id: string; name: string }> }> {
  const [ps, files] = await Promise.all([
    staffRead(ClientProposal, orgId, {}, { order: [['version', 'DESC']] }),
    staffRead(ClientFile, orgId, { direction: 'to_client' }, { order: [['created_at', 'DESC']] }),
  ]);
  const ids = ps.map((p) => v(p, 'id'));
  const [comments, accepts, notes] = ids.length ? await Promise.all([
    staffRead(ClientProposalComment, orgId, { proposal_id: ids }), staffRead(ClientProposalAcceptance, orgId, { proposal_id: ids }), staffRead(ClientProposalNote, orgId, { proposal_id: ids }),
  ]) : [[], [], []];
  const names = await authorNames(orgId, [...comments, ...notes]);
  const who = (r: Model) => (v(r, 'author_admin_id') ? names.staff.get(v(r, 'author_admin_id')) || 'Colaberry team' : names.client.get(v(r, 'author_enrollment_id')) || 'Client');
  return {
    files: files.map((f) => ({ id: v(f, 'id'), name: v(f, 'original_name') })),
    proposals: ps.map((p) => {
      const pid = v(p, 'id');
      const a = accepts.find((x) => v(x, 'proposal_id') === pid);
      return {
        id: pid, version: v(p, 'version'), title: v(p, 'title'), summary: v(p, 'summary'), sections: sectionsOf(p.get('sections')), documents: documentsOf(p.get('documents')),
        clientVisible: v(p, 'client_visible'), createdAt: iso(p.get('created_at')),
        comments: threads(comments.filter((c) => v(c, 'proposal_id') === pid).map((c) => ({
          id: v(c, 'id'), parentId: v(c, 'parent_id'), section: v(c, 'section'), body: v(c, 'body'), byClient: !v(c, 'author_admin_id'), author: who(c), at: iso(c.get('created_at')),
        }))),
        acceptance: a ? { signerName: v(a, 'signer_name'), signerTitle: v(a, 'signer_title'), version: v(a, 'version'), acceptedAt: iso(a.get('accepted_at')) } : null,
        notes: notes.filter((n) => v(n, 'proposal_id') === pid).map((n) => ({ id: v(n, 'id'), body: v(n, 'body'), author: who(n), at: iso(n.get('created_at')) })),
      };
    }),
  };
}

export async function createProposal(orgId: string, adminId: string | null, input: z.infer<typeof createProposalSchema>): Promise<{ created: boolean; id: string; version: number }> {
  const fileIds = input.documents.map((d) => d.fileId);
  if (fileIds.length) {
    const ours = await staffRead(ClientFile, orgId, { id: fileIds, direction: 'to_client' });
    if (ours.length !== new Set(fileIds).size) throw new ProposalRefused('A document must be a file shared with this client', 400);
  }
  try {
    const inserted = await sequelize.query<{ id: string; version: number }>(
      `INSERT INTO client_proposals (org_id, version, title, summary, sections, documents, client_key, created_by_admin_id)
       SELECT :orgId, COALESCE(MAX(version), 0) + 1, :title, :summary, CAST(:sections AS JSONB), CAST(:documents AS JSONB), :clientKey, :adminId
       FROM client_proposals WHERE org_id = :orgId
       ON CONFLICT (org_id, client_key) WHERE client_key IS NOT NULL DO NOTHING
       RETURNING id, version`,
      { type: QueryTypes.SELECT, replacements: { orgId, title: input.title, summary: input.summary ?? null, sections: JSON.stringify(input.sections), documents: JSON.stringify(input.documents), clientKey: input.clientKey ?? null, adminId } },
    );
    if (inserted.length) return { created: true, id: inserted[0].id, version: inserted[0].version };
  } catch (err) {
    if (err instanceof UniqueConstraintError) throw new ProposalRefused('Another version was added at the same moment. Refresh and try again.', 409);
    throw err;
  }
  const existing = await ClientProposal.findOne({ where: { org_id: orgId, client_key: input.clientKey } });
  if (!existing) throw new ProposalRefused('Proposal not found', 404);
  return { created: false, id: v(existing, 'id'), version: v(existing, 'version') };
}

/** Publish (its documents become client-visible in the same transaction) or unpublish (refused once accepted). */
export async function setProposalVisibility(orgId: string, id: string, visible: boolean): Promise<{ id: string; clientVisible: boolean }> {
  const p = await ClientProposal.findOne({ where: { id, org_id: orgId } });
  if (!p) throw new ProposalRefused('Proposal not found', 404);
  if (!visible && (await ClientProposalAcceptance.findOne({ where: { proposal_id: id, org_id: orgId } }))) {
    throw new ProposalRefused('This version was accepted; it stays visible to the client', 409);
  }
  await sequelize.transaction(async (t) => {
    await p.update({ client_visible: visible, updated_at: new Date() }, { transaction: t });
    const fileIds = documentsOf(p.get('documents')).map((d) => d.fileId);
    if (visible && fileIds.length) await ClientFile.update({ client_visible: true, updated_at: new Date() }, { where: { id: fileIds, org_id: orgId }, transaction: t });
  });
  return { id, clientVisible: visible };
}

/** Staff answer a client's question on a section; the reply is visible to the client (it is an answer to them). */
export async function replyToComment(orgId: string, proposalId: string, adminId: string | null, input: z.infer<typeof replyBody>): Promise<{ id: string; created: boolean }> {
  const parent = await ClientProposalComment.findOne({ where: { id: input.parentId, proposal_id: proposalId, org_id: orgId, parent_id: null } });
  if (!parent) throw new ProposalRefused('Comment not found', 404);
  const rows = await sequelize.query<{ id: string }>(
    `INSERT INTO client_proposal_comments (org_id, client_visible, client_key, proposal_id, parent_id, section, body, author_admin_id)
     VALUES (:orgId, true, :clientKey, :proposalId, :parentId, :section, :body, :adminId)
     ON CONFLICT (org_id, client_key) WHERE client_key IS NOT NULL DO NOTHING RETURNING id`,
    { type: QueryTypes.SELECT, replacements: { orgId, clientKey: input.clientKey, proposalId, parentId: input.parentId, section: v(parent, 'section'), body: input.body, adminId } },
  );
  return firstWritten(rows, () => ClientProposalComment.findOne({ where: { org_id: orgId, client_key: input.clientKey } }));
}

/** The row this call inserted, or (a double click or retry with the same key) the one the first call inserted. */
async function firstWritten(rows: Array<{ id: string }>, existing: () => Promise<Model | null>): Promise<{ id: string; created: boolean }> {
  if (rows.length) return { id: rows[0].id, created: true };
  const first = await existing();
  if (!first) throw new ProposalRefused('Not found', 404);
  return { id: v(first, 'id'), created: false };
}

/** An internal note: written to the staff-only table, which no client service reads. */
export async function addInternalNote(orgId: string, proposalId: string, adminId: string | null, input: z.infer<typeof noteBody>): Promise<{ id: string; created: boolean }> {
  const p = await ClientProposal.findOne({ where: { id: proposalId, org_id: orgId } });
  if (!p) throw new ProposalRefused('Proposal not found', 404);
  const rows = await sequelize.query<{ id: string }>(
    `INSERT INTO client_proposal_notes (org_id, client_key, proposal_id, body, author_admin_id) VALUES (:orgId, :clientKey, :proposalId, :body, :adminId)
     ON CONFLICT (org_id, client_key) WHERE client_key IS NOT NULL DO NOTHING RETURNING id`,
    { type: QueryTypes.SELECT, replacements: { orgId, clientKey: input.clientKey, proposalId, body: input.body, adminId } },
  );
  return firstWritten(rows, () => ClientProposalNote.findOne({ where: { org_id: orgId, client_key: input.clientKey } }));
}
