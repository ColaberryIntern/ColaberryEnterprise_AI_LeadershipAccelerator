import React from 'react';

/**
 * DemoPreview: the client's demo as a card they click, with a live miniature of the demo's
 * first slide, instead of a lone "Open my demo" button (Ali, 2026-12-13).
 *
 * The miniature is the demo itself in an iframe, scaled down. It is decoration, so it is
 * hidden from assistive technology, takes no pointer events and runs in a sandbox with
 * scripts only: the whole card is one ordinary link that opens the demo in a new tab, which
 * is what a keyboard or screen reader user gets too. The demo is served from our own origin
 * with `frame-ancestors 'self'`, so this embed is allowed and nothing else can frame it.
 *
 * If the link has expired or the frame cannot load, the card still reads and still links:
 * the miniature is a bonus, never the only way in.
 */
const FRAME_W = 1440;
const FRAME_H = 900;
const SCALE = 0.32;

const wrap: React.CSSProperties = {
  display: 'block',
  textDecoration: 'none',
  color: 'inherit',
  border: '1px solid var(--border-subtle, #E5E7EB)',
  borderRadius: 14,
  overflow: 'hidden',
  background: '#fff',
  boxShadow: '0 6px 20px rgba(15, 27, 45, 0.08)',
};

const shot: React.CSSProperties = {
  position: 'relative',
  width: '100%',
  aspectRatio: `${FRAME_W} / ${FRAME_H}`,
  overflow: 'hidden',
  background: 'linear-gradient(135deg, #EEF3F6, #F8FAFB)',
};

const frame: React.CSSProperties = {
  position: 'absolute',
  top: 0,
  left: 0,
  width: FRAME_W,
  height: FRAME_H,
  border: 0,
  transformOrigin: '0 0',
  pointerEvents: 'none',
};

const foot: React.CSSProperties = {
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  gap: 12,
  padding: '12px 16px',
  borderTop: '1px solid var(--border-subtle, #E5E7EB)',
  fontWeight: 700,
};

export default function DemoPreview({ url }: { url: string }): React.ReactElement {
  const box = React.useRef<HTMLDivElement>(null);
  const [scale, setScale] = React.useState(SCALE);

  // Fit the 1440-wide slide to whatever width the card has.
  React.useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(([entry]) => setScale(entry.contentRect.width / FRAME_W));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      style={wrap}
      data-testid="demo-preview"
      aria-label="Open my demo (opens in a new tab)"
    >
      <div ref={box} style={shot}>
        <iframe
          src={url}
          title="Preview of your demo"
          aria-hidden="true"
          tabIndex={-1}
          loading="lazy"
          sandbox="allow-scripts"
          style={{ ...frame, transform: `scale(${scale})` }}
        />
      </div>
      <div style={foot}>
        <span>Your demo, in presentation view</span>
        <span style={{ color: 'var(--brand-accent, #2E6A86)' }}>Open my demo →</span>
      </div>
    </a>
  );
}
