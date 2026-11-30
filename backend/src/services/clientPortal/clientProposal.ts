/**
 * The client's Proposal room (EP2.2). Reads only through the wall: an unpublished version, a document file staff
 * have not shared, another company's anything, and the staff-only negotiation notes (a separate table this file
 * never names) cannot come back. Shows the current (highest published) version with its documents, the questions
 * asked on each section with our replies, whether it has been accepted, and the version history.
 */
import type { Model } from 'sequelize';
import { ClientProposal, ClientProposalComment, ClientProposalAcceptance, ClientFile } from '../../models';
import { clientRead, clientFindOne, companyRoster, staffDisplayNames } from './clientPortalReads';
import type { PortalRole } from './clientPortalAccess';
import { sectionsOf, documentsOf, threads, type CommentThread } from './proposalShared';

export interface ClientProposalView {
  id: string; version: number; title: string; summary: string | null; sections: string[];
  documents: Array<{ fileId: string; label: string; name: string }>;
  comments: CommentThread[];
  acceptance: { signerName: string; signerTitle: string; acceptedAt: string } | null;
}
export interface ClientProposalScreen {
  proposal: ClientProposalView | null;
  history: Array<{ version: number; at: string }>;
  canComment: boolean;
  canAccept: boolean;
}

const v = (m: Model, k: string) => m.get(k) as never;
const iso = (d: unknown) => (d instanceof Date ? d.toISOString() : String(d));

/** Questions on EVERY published version, newest version first, each labelled with its version: a question asked on v2
 *  and answered "updated in v3" must not vanish when v3 is published (EP2.2 verifier). */
async function commentThreads(orgId: string, versionOf: Map<string, number>): Promise<CommentThread[]> {
  const rows = await clientRead(ClientProposalComment, orgId, { proposal_id: Array.from(versionOf.keys()) });
  const adminIds = Array.from(new Set(rows.map((r) => v(r, 'author_admin_id') as string | null).filter((x): x is string => Boolean(x))));
  const [roster, staff] = await Promise.all([companyRoster(orgId), staffDisplayNames(adminIds)]);
  const people = new Map(roster.map((p) => [p.enrollmentId, p.name]));
  return threads(rows.map((r) => ({
    id: v(r, 'id'), parentId: v(r, 'parent_id'), section: v(r, 'section'), body: v(r, 'body'), byClient: !v(r, 'author_admin_id'),
    author: v(r, 'author_admin_id') ? staff.get(v(r, 'author_admin_id')) || 'Colaberry team' : people.get(v(r, 'author_enrollment_id')) || 'Your team',
    at: iso(r.get('created_at')), version: versionOf.get(v(r, 'proposal_id')),
  }))).sort((a, b) => (b.version ?? 0) - (a.version ?? 0));
}

export async function clientProposalScreen(orgId: string, role: PortalRole): Promise<ClientProposalScreen> {
  const versions = await clientRead(ClientProposal, orgId, {}, { order: [['version', 'DESC']] });
  const history = versions.map((p) => ({ version: v(p, 'version') as number, at: iso(p.get('created_at')) }));
  if (!versions.length) return { proposal: null, history, canComment: false, canAccept: false };
  const p = versions[0];
  const refs = documentsOf(p.get('documents'));
  const [files, comments, accepted] = await Promise.all([
    refs.length ? clientRead(ClientFile, orgId, { id: refs.map((d) => d.fileId) }) : Promise.resolve([] as Model[]),
    commentThreads(orgId, new Map(versions.map((x) => [v(x, 'id') as string, v(x, 'version') as number]))),
    clientFindOne(ClientProposalAcceptance, orgId, { proposal_id: v(p, 'id') }),
  ]);
  const fileName = new Map(files.map((f) => [v(f, 'id') as string, v(f, 'original_name') as string]));
  return {
    proposal: {
      id: v(p, 'id'), version: v(p, 'version'), title: v(p, 'title'), summary: v(p, 'summary'), sections: sectionsOf(p.get('sections')),
      // Only documents whose file is actually shared with the client are listed (a file staff hid again drops out).
      documents: refs.filter((d) => fileName.has(d.fileId)).map((d) => ({ ...d, name: fileName.get(d.fileId)! })),
      comments,
      acceptance: accepted ? { signerName: v(accepted, 'signer_name'), signerTitle: v(accepted, 'signer_title'), acceptedAt: iso(accepted.get('accepted_at')) } : null,
    },
    history,
    canComment: role !== 'viewer',
    canAccept: role === 'admin' && !accepted,
  };
}
