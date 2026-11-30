import React, { lazy, Suspense, useEffect, useState } from 'react';
import { getPortalStatus, type PortalStatus } from '../../services/clientPortalApi';
import ClientPage from './ClientPage';

/**
 * EP1.2 /ai-project chooses its page. While the company's per-client switch is off (every client until
 * Ali opens one at M3), this renders exactly today's ClientPage. Only when the server says the portal
 * is enabled does it load the new portal shell. Any failure of the status call keeps today's page.
 */
const ClientPortalShell = lazy(() => import('./portal/ClientPortalShell'));

export default function ClientSite(): React.ReactElement | null {
  const [status, setStatus] = useState<PortalStatus | null>(null);
  useEffect(() => {
    let live = true;
    getPortalStatus().then((s) => { if (live) setStatus(s); });
    return () => { live = false; };
  }, []);
  if (status === null) return null;
  if (!status.enabled) return <ClientPage />;
  return <Suspense fallback={null}><ClientPortalShell role={status.role} company={status.company ?? null} /></Suspense>;
}
