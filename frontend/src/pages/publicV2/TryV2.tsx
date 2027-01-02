import React from 'react';
import SeoV2 from '../../components/publicV2/SeoV2';
import { surfaceClasses } from '../../components/publicV2/motion/surfaces';
import FreeWorkspaceHeroBand from './tryV6/FreeWorkspaceHeroBand';
import { FreeWorkspaceBoundaryBand, FreeWorkspaceIncludesBand } from './tryV6/FreeWorkspaceIncludesBand';
import { WorkspaceTeamBand, WorkspaceTrajectoryBand } from './tryV6/WorkspacePreviewBands';
import WorkspaceInviteBand from './tryV6/WorkspaceInviteBand';
import FreeWorkspaceClosingBand from './tryV6/FreeWorkspaceClosingBand';
import { FREE_WORKSPACE_ROUTE, FW_SEO } from './tryV6/freeWorkspaceCopy';

/**
 * TryV2 (/free-workspace): Aleem's v6 free-workspace.html (WS2.6), with his try.html folded in.
 *
 * Bands, in order:
 *   hero (the two-view picture), what you get, the honest boundary  ... his free-workspace.html
 *   the readiness trajectory, the team, the test-invite form       ... his try.html, on sample data
 *   the closing band                                               ... his free-workspace.html
 * His try.html sections come after the boundary and before the closing band, so his
 * free-workspace page reads unchanged above them and the closing band's "Two minutes to see
 * whether this is real" follows the preview. His try.html hero is not repeated: this page has
 * its own, and its buttons (create an account, send test invites) are the workspace's.
 *
 * /try IS NOT THIS PAGE. /try is ManagementPreviewPage, the real workspace, declared outside the
 * public layout in App.tsx; this port does not touch it, and tryRouteGuard.test.tsx holds it there.
 *
 * Sample data: every figure on the page is the workspace's sample team, each block labeled
 * "Sample data" (TryV2.test.tsx). The invite form sends nothing (tryV6/inviteCheck.ts says why).
 *
 * `data-v6` marks the page root. Section backgrounds come from surfaceClasses(), the port of his
 * build.py surfaces(): his page's dots and berries, then grid, floor and rings for the folded
 * sections. '/free-workspace' is in V6_PORTED_ROUTES.
 */

const PLAIN = 'b-section lp-sec';

export default function TryV2(): React.ReactElement {
  const [, includes, boundary, trajectory, team, invite] = surfaceClasses([
    { className: 'b-section lp-sec lp-hero c-heroSec' },
    { className: PLAIN },
    { className: PLAIN },
    { className: PLAIN },
    { className: PLAIN },
    { className: PLAIN },
  ]);
  return (
    <>
      <SeoV2 title={FW_SEO.title} description={FW_SEO.description} route={FREE_WORKSPACE_ROUTE} />
      <div data-v6="">
        <FreeWorkspaceHeroBand />
        <FreeWorkspaceIncludesBand className={includes} />
        <FreeWorkspaceBoundaryBand className={boundary} />
        <WorkspaceTrajectoryBand className={trajectory} />
        <WorkspaceTeamBand className={team} />
        <WorkspaceInviteBand className={invite} />
        <FreeWorkspaceClosingBand />
      </div>
    </>
  );
}
