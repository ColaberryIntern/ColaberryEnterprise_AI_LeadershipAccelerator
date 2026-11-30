import React from 'react';
import { useParams } from 'react-router-dom';
import ClientView from './enterpriseClient/ClientView';
import ClientList from './enterpriseClient/ClientList';

/**
 * Admin, Enterprise clients (W32, Phase 5). Every "Book a demo pilot" from form to signed.
 *
 *     "manage the client until they become an actual customer and then they get their own
 *      project"  (Ali, 2026-11-20)
 *
 * The list is the pipeline. One client shows what we know (form, interview write-up, research,
 * pilot options) and the steps only a person takes: send the options email, draft and send the
 * proposal (with the price Ali adds), mark signed (opens their Basecamp project) or lost.
 * Nothing on this page sends without a click.
 *
 * EP1.3: split into pages/admin/enterpriseClient/ (list, view, facts, research, actions, editor, types)
 * before the client portal's staff panels were added, so no file passes the 300-line target.
 */
export type { ClientRow, ClientDetail } from './enterpriseClient/clientTypes';
export { STAGES } from './enterpriseClient/clientTypes';

export default function AdminEnterpriseClientsPage(): React.ReactElement {
  const { id } = useParams<{ id?: string }>();
  return id ? <ClientView id={id} /> : <ClientList />;
}
