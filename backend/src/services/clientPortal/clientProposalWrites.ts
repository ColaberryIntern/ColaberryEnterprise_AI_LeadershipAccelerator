/**
 * Proposal room, the client's writes (EP2.2): ask a question on a section, and accept the current version.
 * Both act only on the session company's published proposal (read through the wall first).
 *
 * Idempotent: a question is created once per client_key; an acceptance is one row per proposal (UNIQUE), so a
 * double click or a retry returns the first acceptance instead of making a second. Acceptance records the signer's
 * name and title, the time and the version (M0 Q1: in-portal acceptance, no e-signature vendor).
 * Refusals: unknown or unpublished proposal 404; a section the proposal does not have 400; accepting anything but
 * the current version, or a version that changed since the page loaded, 409.
 */
import { z } from 'zod';
import { QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database';
import { ClientProposal, ClientProposalAcceptance } from '../../models';
import { clientRead, clientFindOne } from './clientPortalReads';
import { ProposalRefused, sectionsOf, currentVersion } from './proposalShared';

const text = (max: number) => z.string().trim().min(1).max(max);
export const commentSchema = z.object({ section: text(120), body: text(4000), clientKey: text(64) }).strict();
export const acceptSchema = z.object({ signerName: text(120), signerTitle: text(120), version: z.number().int().positive() }).strict();

export async function addClientComment(orgId: string, me: string, proposalId: string, input: z.infer<typeof commentSchema>): Promise<{ created: boolean }> {
  const p = await clientFindOne(ClientProposal, orgId, { id: proposalId });
  if (!p) throw new ProposalRefused('Proposal not found', 404);
  if (!sectionsOf(p.get('sections')).includes(input.section)) throw new ProposalRefused('Unknown section', 400);
  const rows = await sequelize.query<{ id: string }>(
    `INSERT INTO client_proposal_comments (org_id, client_visible, client_key, proposal_id, section, body, author_enrollment_id)
     VALUES (:orgId, true, :clientKey, :proposalId, :section, :body, :me)
     ON CONFLICT (org_id, client_key) WHERE client_key IS NOT NULL DO NOTHING RETURNING id`,
    { type: QueryTypes.SELECT, replacements: { orgId, clientKey: input.clientKey, proposalId, section: input.section, body: input.body, me } },
  );
  return { created: rows.length > 0 };
}

export async function acceptProposal(orgId: string, me: string, proposalId: string, input: z.infer<typeof acceptSchema>): Promise<{ created: boolean; version: number; acceptedAt: string }> {
  const p = await clientFindOne(ClientProposal, orgId, { id: proposalId });
  if (!p) throw new ProposalRefused('Proposal not found', 404);
  const version = p.get('version') as number;
  const published = await clientRead(ClientProposal, orgId, {}, { attributes: ['version'] });
  if (version !== currentVersion(published.map((x) => x.get('version') as number))) throw new ProposalRefused('A newer version has been published. Please review it first.', 409);
  if (input.version !== version) throw new ProposalRefused('This proposal changed since you opened it. Please review it again.', 409);
  const inserted = await sequelize.query<{ id: string }>(
    `INSERT INTO client_proposal_acceptances (org_id, client_visible, proposal_id, version, signer_name, signer_title, accepted_by_enrollment_id)
     VALUES (:orgId, true, :proposalId, :version, :signerName, :signerTitle, :me)
     ON CONFLICT (proposal_id) DO NOTHING RETURNING id`,
    { type: QueryTypes.SELECT, replacements: { orgId, proposalId, version, signerName: input.signerName, signerTitle: input.signerTitle, me } },
  );
  // The row that stands is the first acceptance, whether this call made it or an earlier one did.
  const row = await ClientProposalAcceptance.findOne({ where: { proposal_id: proposalId, org_id: orgId } });
  if (!row) throw new ProposalRefused('Proposal not found', 404);
  const at = row.get('accepted_at');
  return { created: inserted.length > 0, version: row.get('version') as number, acceptedAt: at instanceof Date ? at.toISOString() : String(at) };
}
