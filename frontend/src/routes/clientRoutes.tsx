import React, { lazy, Suspense } from 'react';
import { Navigate, Outlet, Route } from 'react-router-dom';
import { ParticipantAuthProvider, useParticipantAuth } from '../contexts/ParticipantAuthContext';

/**
 * clientRoutes (W48) - the Enterprise Client site at /ai-project, mounted OUTSIDE the portal route tree.
 * (Not /client: that path is the delivery-client sign-in, App.tsx.)
 *
 * The portal tree wraps every page in training-only providers (the live-class poll, the mini player,
 * the campus). The client site gets only the sign-in it shares with the portal, so a client is not
 * inside the training until they choose "Go to your AI training".
 *
 * Not signed in: the portal's own login page, which brings them back here (/portal/client redirects
 * to /ai-project, and /portal paths are the only post-login destinations the sign-in accepts).
 */
// EP1.2: ClientSite draws today's ClientPage until the company's portal switch is on, then the portal shell.
const ClientSite = lazy(() => import('../pages/client/ClientSite'));

function ClientGate(): React.ReactElement {
  const { isAuthenticated } = useParticipantAuth();
  if (!isAuthenticated) return <Navigate to="/portal/login?next=%2Fportal%2Fclient" replace />;
  return <Outlet />;
}

const clientRoutes = (
  <Route element={<ParticipantAuthProvider><Suspense fallback={null}><Outlet /></Suspense></ParticipantAuthProvider>}>
    <Route element={<ClientGate />}>
      <Route path="/ai-project" element={<ClientSite />} />
      <Route path="/ai-project/:screen" element={<ClientSite />} />
    </Route>
  </Route>
);

export default clientRoutes;
