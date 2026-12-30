import React, { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { Outlet } from 'react-router-dom';
import PublicHeaderV2 from './PublicHeaderV2';
import PublicFooterV2 from './PublicFooterV2';
import ConsentBanner from './ConsentBanner';
import { initTracker } from '../../utils/tracker';
import { captureUTMFromURL } from '../../services/utmService';
import { captureCampaignFromURL } from '../../services/campaignAttributionService';
import { trackingAllowed } from '../../config/v2Consent';
import useReveal from './useReveal';
import './publicV2.css';
import './cinematicV2.css';
// The site model's shared layer (tokens, scale, cards, closing band). Last, and scoped
// under .cbv2-shell, so it holds regardless of which page chunk's CSS loads after it.
import './fidelityV5.css';
// Enterprise site v6 (Aleem's redesign): scoped under html.ent6 by scripts/enterpriseV6/scopeCss.js,
// loaded in Aleem's order. useEnterpriseShell adds the class only while this layout is mounted.
import '../../styles/enterpriseV6/tokens.css';
import '../../styles/enterpriseV6/components.css';
import '../../styles/enterpriseV6/site.css';
import '../../styles/enterpriseV6/showcase.css';
import '../../styles/enterpriseV6/boxModel.css';
// Hand written: forced-colors rules for the pieces the behavior layer drives (WS1.3).
import '../../styles/enterpriseV6/behavior.css';
// Hand written: the browser defaults and Aleem's base rules inside a v6 page root (WS1.6, Home).
import '../../styles/enterpriseV6/pageBase.css';
// Hand written: what Aleem's dist/ shows where his build's CSS purge drops a src/css rule (WS2.1).
import '../../styles/enterpriseV6/distParity.css';
import useEnterpriseShell from './useEnterpriseShell';
import useEnterpriseTheme from './behavior/useEnterpriseTheme';
import useHeaderMenus from './behavior/useHeaderMenus';
import useScrollChrome from './behavior/useScrollChrome';
import useShowcaseMotion from './motion/useShowcaseMotion';
import EnterpriseSprite from './chrome/EnterpriseSprite';
import { Ic } from './chrome/chromeParts';

/**
 * PublicLayoutV2 — the shell every V2 public page renders inside.
 *
 * TRACKING IS GATED ON CONSENT (changed in task 1.10)
 * This previously called initTracker() unconditionally, mirroring the live
 * PublicLayout. That meant every V2 page fingerprinted the visitor before asking
 * — and for anyone arriving from an email campaign, attached their address to the
 * record, because tracker.flush() reads `?email=` out of the URL. Nothing starts
 * now until `trackingAllowed()` is true.
 *
 * UTM and campaign capture are gated too. They are attribution rather than
 * analytics, but both write persistent identifiers to the visitor's browser, and
 * the distinction would not survive being explained to the person it is about.
 *
 * SCOPE: the live site's PublicLayout is untouched and still starts tracking
 * unconditionally. That is a pre-existing exposure for the cutover to resolve,
 * not something this task silently half-fixed.
 *
 * MAYA IS MOUNTED HERE, and this is the separate decision the previous version of
 * this comment asked for rather than a copy-paste of PublicLayout.
 *
 * The omission was not a small one: V2 has been the whole public site since
 * 3 Sep 2026, so she was absent from /, /services, /platform, /proof,
 * /how-it-works, /accelerator, /demo, /contact and /lab, and present only on the
 * dozen legacy-layout pages. Ali's decision of 13 Nov 2026 was to switch her on
 * across the site with every outbound message held for his approval.
 *
 * IT DOES NOT REOPEN THE PRE-CONSENT EXPOSURE THIS LAYOUT CLOSED, and that was
 * checked rather than assumed. The widget reads `cb_visitor_fp` out of
 * localStorage; it never mints one. Before consent that key does not exist,
 * because `initTracker()` is what writes it and it is gated above - so
 * `visitorId` is null, the proactive-check poll returns early at its first
 * guard, and opening the launcher renders a local greeting and starts no server
 * conversation. The launcher is therefore available to a visitor who wants it
 * while nothing is recorded about a visitor who does not, which is the same line
 * the tracking gate draws. `publicLayoutV2Maya.test.tsx` pins both halves.
 *
 * It is mounted OUTSIDE the consent gate on purpose: gating the launcher itself
 * would hide the one surface on which a visitor can ask a question, in the name
 * of a privacy protection the widget does not need.
 */

const MayaChatWidget = lazy(() => import('../MayaChatWidget'));
function PublicLayoutV2(): React.ReactElement {
  const [started, setStarted] = useState(false);
  useEnterpriseShell();
  // Aleem's site.js behaviors (WS1.3): theme, header menus, the stuck bar and back to top.
  useEnterpriseTheme();
  useHeaderMenus();
  useScrollChrome();
  useReveal();
  // Aleem's showcase layer (WS1.4): GSAP, ScrollTrigger, SplitText, Lenis and his WebGL hero, in a
  // lazy chunk fetched only on pages that carry his .lp-hero. Once per route; taken back on route change.
  useShowcaseMotion();

  const startAttribution = useCallback(() => {
    if (started) return;
    initTracker();
    captureUTMFromURL();
    captureCampaignFromURL();
    setStarted(true);
  }, [started]);

  useEffect(() => {
    if (trackingAllowed()) startAttribution();
  }, [startAttribution]);

  return (
    // lp-page: Aleem's page frame. His header rules target `.lp-page > header`, so the header
    // stays a direct child.
    <div className="cbv2-shell lp-page">
      <a className="cbv2-skip" href="#cbv2-main">
        Skip to main content
      </a>
      {/* The v6 sprite (logo symbols and icons), once per page; header, footer and pages <use> it. */}
      <EnterpriseSprite />
      <PublicHeaderV2 />
      <main id="cbv2-main" className="cbv2-main" tabIndex={-1}>
        {/* A lazy page suspends here, not at the app root, so the header (and the saved theme)
            are on screen while its chunk loads instead of a blank light page. data-ent6-pending
            tells useShowcaseMotion the page is not mounted yet (motion/motionGate.ts). */}
        <Suspense fallback={<div style={{ minHeight: '100vh' }} data-ent6-pending="" />}>
          <Outlet />
        </Suspense>
      </main>
      <PublicFooterV2 />
      {/* Back to top: shown after the first screen and its ring filled by useScrollChrome ([data-top]). */}
      <a className="lp-top" href="#top" aria-label="Back to top" data-top="">
        <svg className="lp-top__ring" viewBox="0 0 48 48" aria-hidden="true">
          <circle cx="24" cy="24" r="22" />
          <circle className="lp-top__read" cx="24" cy="24" r="22" pathLength={1} />
        </svg>
        <Ic name="i-arrow" />
      </a>
      {/* Starts attribution on grant without requiring a reload; on decline the
          banner has already purged prior identifiers. */}
      <ConsentBanner onChoice={(granted) => granted && startAttribution()} />
      {/* Lazy and Suspense-wrapped, matching PublicLayout: the widget is 989 lines and must not
          be in the first bundle of a landing page. */}
      <Suspense fallback={null}>
        <MayaChatWidget />
      </Suspense>
    </div>
  );
}

export default PublicLayoutV2;
