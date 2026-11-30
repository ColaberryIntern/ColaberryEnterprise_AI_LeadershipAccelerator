import React, { lazy, Suspense, useEffect, useState } from 'react';
import { getPortalStatus } from '../../services/clientPortalApi';
import ClientPage from './ClientPage';

/**
 * EP1.2 /ai-project chooses its page. While the company's per-client switch is off (every client until
 * Ali opens one at M3), this renders exactly today's ClientPage. Only when the server says the portal
 * is enabled does it load the new portal shell. Any failure of the status call keeps today's page.
 */
const ClientPortalShell = lazy(() => import('./portal/ClientPortalShell'));

export default function ClientSite(): React.ReactElement | null {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    getPortalStatus().then((s) => { if (live) setEnabled(s.enabled); });
    return () => { live = false; };
  }, []);
  if (enabled === null) return null;
  if (!enabled) return <ClientPage />;
  return <Suspense fallback={null}><ClientPortalShell /></Suspense>;
}
