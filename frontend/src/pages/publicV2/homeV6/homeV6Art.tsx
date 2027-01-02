import React from 'react';

/**
 * Aleem's drawn illustrations on Home (kit src/pages/index.html), shape for shape. All are
 * decorative (aria-hidden, not focusable). Classes i-p / i-a / i-m / i-s / i-k / i-l / i-la / i-lc
 * / i-c are his illustration palette (site.css), which follows the theme. The motion layer draws
 * them in (showcaseExtras.ts illustrations()); without motion they are the finished drawing.
 */

/** Beside the "Build. Guide. Train." heading: three panels, one per service. */
export function ServicesHeadArt(): React.ReactElement {
  return (
    <svg className="lp-ill lp-ill--head" viewBox="0 0 320 140" aria-hidden="true" focusable="false">
      <rect className="i-p" x="6" y="12" width="92" height="116" rx="12" />
      <rect className="i-a" x="114" y="12" width="92" height="116" rx="12" />
      <rect className="i-p" x="222" y="12" width="92" height="116" rx="12" />
      <rect className="i-m" x="22" y="88" width="28" height="24" rx="5" />
      <rect className="i-m" x="54" y="88" width="28" height="24" rx="5" />
      <rect className="i-a" x="38" y="60" width="28" height="24" rx="5" />
      <circle className="i-k" cx="52" cy="42" r="10" />
      <path className="i-lc" d="M132 108 C152 102 148 72 166 66 S188 52 188 40" />
      <circle className="i-c" cx="132" cy="108" r="6" />
      <circle className="i-c" cx="162" cy="69" r="4.5" />
      <circle className="i-c" cx="188" cy="36" r="10" />
      <path className="i-l" d="M236 112 H300" />
      <circle className="i-m" cx="244" cy="100" r="6" />
      <circle className="i-m" cx="263" cy="92" r="9" />
      <circle className="i-a" cx="287" cy="78" r="14" />
      <path className="i-la" d="M287 62 C287 50 294 42 302 38" />
    </svg>
  );
}

/** In the Build card: an application window with a confirmed tick. */
export function BuildArt(): React.ReactElement {
  return (
    <svg className="lp-ill lp-ill--build" viewBox="0 0 240 150" aria-hidden="true" focusable="false">
      <rect className="i-p" x="1" y="1" width="238" height="148" rx="12" />
      <circle className="i-m" cx="16" cy="15" r="3.5" />
      <circle className="i-m" cx="28" cy="15" r="3.5" />
      <circle className="i-m" cx="40" cy="15" r="3.5" />
      <rect className="i-m" x="14" y="34" width="44" height="102" rx="6" />
      <rect className="i-a" x="68" y="34" width="158" height="28" rx="6" />
      <rect className="i-s" x="68" y="72" width="74" height="64" rx="6" />
      <rect className="i-s" x="152" y="72" width="74" height="64" rx="6" />
      <rect className="i-a" x="78" y="84" width="34" height="6" rx="3" />
      <rect className="i-m" x="78" y="98" width="52" height="5" rx="2.5" />
      <rect className="i-m" x="78" y="110" width="40" height="5" rx="2.5" />
      <circle className="i-a" cx="189" cy="104" r="16" />
      <path className="i-lc" d="M182 104 l5 5 l9 -10" />
    </svg>
  );
}

/** In "Not sure which one fits?": one start, three routes, the middle one chosen. */
export function CompareArt(): React.ReactElement {
  return (
    <svg className="lp-ill lp-ill--cell" viewBox="0 0 320 140" aria-hidden="true" focusable="false">
      <path className="i-l" d="M52 70 C150 70 150 24 264 24" />
      <path className="i-l" d="M52 70 C150 70 150 116 264 116" />
      <path className="i-la" d="M52 70 H264" />
      <circle className="i-k" cx="40" cy="70" r="14" />
      <circle className="i-p" cx="278" cy="24" r="13" />
      <circle className="i-p" cx="278" cy="116" r="13" />
      <circle className="i-a" cx="278" cy="70" r="15" />
      <path className="i-lc" d="M271 70 l5 5 l9 -10" />
    </svg>
  );
}

/** The berry pattern in the platform card's demo row (RULES: patterns kept from the berry mark). */
export function BerryPattern({ style }: { readonly style: React.CSSProperties }): React.ReactElement {
  return (
    <svg className="b-pattern" viewBox="-12 -2 228 132" aria-hidden="true" style={style}>
      <circle className="p-berry" cx="20" cy="98" r="30" />
      <circle className="p-berry" cx="79" cy="105.2" r="22.8" />
      <circle className="p-berry" cx="108" cy="58" r="22" />
      <circle className="p-berry" cx="151.2" cy="63.3" r="16.7" />
      <circle className="p-berry" cx="170" cy="16" r="16" />
      <circle className="p-berry" cx="201.4" cy="19.9" r="12.1" />
    </svg>
  );
}

/** The seal behind "Short on purpose.": its words run round an arc and are aria-hidden. */
export function ProofSeal(): React.ReactElement {
  return (
    <svg className="lp-seal" viewBox="0 0 200 200" aria-hidden="true">
      <defs><path id="seal-arc" d="M100 100 m-74 0 a74 74 0 1 1 148 0 a74 74 0 1 1 -148 0" /></defs>
      <circle className="lp-seal__o" cx="100" cy="100" r="96" />
      <circle className="lp-seal__o" cx="100" cy="100" r="88" />
      <circle className="lp-seal__i" cx="100" cy="100" r="58" />
      <text className="lp-seal__t"><textPath href="#seal-arc" startOffset="0">VERIFIED OR WITHHELD · NOTHING IN BETWEEN · VERIFIED OR WITHHELD · NOTHING IN BETWEEN ·</textPath></text>
      <path className="lp-seal__c" d="M78 101 l15 15 l30 -33" />
    </svg>
  );
}
