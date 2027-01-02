import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import { initGA } from './utils/analytics';
import { applySavedPortalTheme } from './utils/portalTheme';
import { preloadPublicFonts, waitAtMost, PUBLIC_FONT_WAIT_MS } from './components/publicV2/fontPreload';
// Self-hosted faces. Must load before the design-system stylesheets so the
// families are declared by the time anything asks for them.
import './fonts/fonts.css';
import './fonts/studioFonts.css';
import 'bootstrap/dist/css/bootstrap.min.css';
// The ICON font is a separate package from the Bootstrap CSS framework above,
// and it was never installed — so all 546 `bi bi-*` usages across 88 files
// rendered as nothing, for as long as they have existed. A missing glyph reads
// as whitespace, which is why it went unnoticed until an attach button with no
// label appeared as an empty square in production.
//
// Imported from npm rather than a CDN, deliberately: it is the same reason the
// web fonts were moved off fonts.googleapis.com (see the comment in
// public/index.html) — a third-party request on every page load, and a
// third-party outage that silently erases the UI's iconography.
import 'bootstrap-icons/font/bootstrap-icons.css';
import './styles/global.css';
import './styles/responsive.css';
import './colaberry/styles.css';
import './styles/colaberry-platform-tokens.css';
import './styles/brand-bridge.css';
/* Colaberry Enterprise brand for the public site only, scoped to .cbv2-shell.
   After brand-bridge.css, which is the cherry (Colaberry Training) seam the
   admin and portal keep. Remove this line to revert the public site to cherry. */
import './styles/enterprise-brand.css';
import './styles/admin-shell.css';

initGA();

// Portal pages only: the learner's saved light/dark choice, before the first paint (utils/portalTheme.ts).
applySavedPortalTheme(window.location.pathname, (() => { try { return window.localStorage; } catch { return null; } })(), document.documentElement);

// Public pages only: start the web fonts now and hold the first render until they are
// decoded, for at most PUBLIC_FONT_WAIT_MS, so the first paint already has them and no swap
// moves the page (WS1.5, components/publicV2/fontPreload.ts). App paths render at once, as before.
const { ready: publicFontsReady } = preloadPublicFonts(document, window.location.pathname);

const root = ReactDOM.createRoot(
  document.getElementById('root') as HTMLElement
);

function renderApp(): void {
  root.render(
    <React.StrictMode>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </React.StrictMode>
  );
}

if (publicFontsReady) waitAtMost(publicFontsReady, PUBLIC_FONT_WAIT_MS).then(renderApp);
else renderApp();
