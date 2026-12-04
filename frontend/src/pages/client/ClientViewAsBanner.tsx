import React from 'react';
import { useParticipantAuth } from '../../contexts/ParticipantAuthContext';
import { decodeParticipantClaims } from '../../utils/participantToken';

/**
 * EI2.1: the client site's READ ONLY banner, shown only when staff are seeing a client's screen through the
 * read-only "View as" token (the server already refuses every write). The portal has its own ReadOnlyBanner; that
 * one talks about employee tools and the Management Portal, which mean nothing on a client's site, so the client
 * site gets this plain one. A real client never sees it: their own sign-in carries no read_only claim.
 */
export default function ClientViewAsBanner(): React.ReactElement | null {
  const { token } = useParticipantAuth();
  const claims = decodeParticipantClaims(token);
  if (!claims?.read_only) return null;
  return (
    <div
      role="status"
      data-testid="client-view-as-banner"
      style={{
        position: 'sticky', top: 0, zIndex: 20000, background: '#7c2d12', color: '#fff', textAlign: 'center',
        fontSize: '0.8rem', fontWeight: 600, padding: '6px 12px', overflowWrap: 'anywhere',
      }}
    >
      READ ONLY: you are seeing {claims.email || 'this client'}&rsquo;s screen. Nothing you do here changes their account.
    </div>
  );
}
