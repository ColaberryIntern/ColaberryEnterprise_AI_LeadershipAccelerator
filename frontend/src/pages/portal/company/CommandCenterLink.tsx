import React from 'react';
import { muted, pillBtn } from './companyUi';

/**
 * CommandCenterLink - the client's way into their Command Center (2026-12-29).
 *
 * The server decides who gets it: commandCenterUrl is null for every client except those with
 * client_sees_command_center on. No link means nothing is drawn, so other clients see no change.
 */
interface Props { demo: { state: string; commandCenterUrl: string | null } }

const CommandCenterLink: React.FC<Props> = ({ demo }) => {
  if (demo.state !== 'ready' || !demo.commandCenterUrl) return null;
  return (
    <div data-testid="command-center-link" style={{ marginTop: 'var(--space-5, 20px)', paddingTop: 'var(--space-4)', borderTop: '1px solid var(--border-default)' }}>
      <p style={{ ...muted, marginBottom: 'var(--space-3)' }}>Follow your build: what is done, what is next, and the full plan.</p>
      <a href={demo.commandCenterUrl} target="_blank" rel="noopener noreferrer" style={{ ...pillBtn, textDecoration: 'none', display: 'inline-flex', alignItems: 'center', minHeight: 44 }}>
        Open Command Center
      </a>
    </div>
  );
};

export default CommandCenterLink;
