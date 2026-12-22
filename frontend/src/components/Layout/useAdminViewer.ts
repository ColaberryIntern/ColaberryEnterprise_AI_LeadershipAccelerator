import { useMemo } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { isFullAdmin } from './fullAdminNav';
import type { Viewer } from '../../adminOs/hubs';

/**
 * WHO is looking, for the hub registry (adminOs/hubs.ts): the sidebar (AdminLayout) and every hub's tab bar
 * (pages/admin/hubs/HubLayout) read this one hook, so the two can never disagree about which tabs a login gets.
 * Sections are permissive until /me resolves (legacy admins never flash an empty nav); full-admin tabs stay hidden
 * until then. The backend enforces the same sections.
 */
export function useAdminViewer(): Viewer {
  const { canSection, hasPortalAccount, adminRole, mgmtRole, meLoaded } = useAuth();
  return useMemo(
    () => ({ canSection, isFullAdmin: isFullAdmin({ adminRole, mgmtRole, meLoaded }), hasPortalAccount }),
    [canSection, adminRole, mgmtRole, meLoaded, hasPortalAccount],
  );
}
