import React from 'react';

/**
 * DemoPreview: the client's demo as a card they click, with a live miniature of the demo's
 * first slide, instead of a lone "Open my demo" button (Ali, 2026-12-13).
 *
 * The miniature is the demo itself in an iframe, scaled down. It is decoration, so it is
 * hidden from assistive technology, takes no pointer events and runs in a sandbox with
 * scripts only. The demo is served from our own origin with `frame-ancestors 'self'`, so this
 * embed is allowed and nothing else can frame it.
 *
 * If the link has expired or the frame cannot load, the card still reads and still links:
 * the miniature is a bonus, never the only way in.
 *
 * ## Two doors, 2026-12-14
 *
 * Ali: "we want them to have an open button and a movie icon watch button". A client with ten
 * minutes clicks through the presentation; a client with ninety seconds watches it. The two
 * want different things from the same build, so they get two buttons.
 *
 * This is why the card is no longer one big `<a>`. An anchor inside an anchor is not valid
 * HTML and browsers silently unnest it, which would have left the Watch button outside the
 * card it belongs to. So the picture is one link, the footer holds the two named links, and
 * the picture's link is marked `aria-hidden` with `tabIndex={-1}`: a keyboard or screen reader
 * user reaches "Open my demo" once, by name, instead of hearing the same destination twice.
 *
 * Watch is only drawn when there IS a walkthrough. A button that opens nothing is worse than
 * a button that is not there, which is the same rule the Command Center link follows.
 */
const FRAME_W = 1440;
const FRAME_H = 900;
const SCALE = 0.32;

const wrap: React.CSSProperties = {
  display: 'block',
  border: '1px solid var(--border-subtle, #E5E7EB)',
  borderRadius: 14,
  overflow: 'hidden',
  background: '#fff',
  boxShadow: '0 6px 20px rgba(15, 27, 45, 0.08)',
};

const shotLink: React.CSSProperties = { display: 'block', textDecoration: 'none', color: 'inherit' };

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
  flexWrap: 'wrap',
  padding: '12px 16px',
  borderTop: '1px solid var(--border-subtle, #E5E7EB)',
  fontWeight: 700,
};

const actions: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' };

const openBtn: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  minHeight: 44,
  padding: '0 4px',
  color: 'var(--brand-accent, #2E6A86)',
  textDecoration: 'none',
  fontWeight: 700,
};

const watchBtn: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 8,
  minHeight: 44,
  padding: '0 16px',
  borderRadius: 22,
  background: 'var(--brand-accent, #2E6A86)',
  color: '#fff',
  textDecoration: 'none',
  fontWeight: 700,
};

/**
 * The movie mark: a play triangle inside a rounded frame. Inline SVG rather than an image, so it
 * inherits the button's color and needs no network. Hidden from assistive technology because
 * the button says "Watch the walkthrough" in words right beside it.
 */
function MovieIcon(): React.ReactElement {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      focusable="false"
      data-testid="movie-icon"
    >
      <rect x="2.5" y="4.5" width="19" height="15" rx="3" stroke="currentColor" strokeWidth="2" />
      <path d="M10 9.2v5.6l4.8-2.8L10 9.2Z" fill="currentColor" />
    </svg>
  );
}

export default function DemoPreview({ url, videoUrl = null }: { url: string; videoUrl?: string | null }): React.ReactElement {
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
    <div style={wrap} data-testid="demo-preview">
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        style={shotLink}
        aria-hidden="true"
        tabIndex={-1}
        data-testid="demo-preview-picture"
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
      </a>
      <div style={foot}>
        <span>Your demo, in presentation view</span>
        <div style={actions}>
          <a href={url} target="_blank" rel="noopener noreferrer" style={openBtn} data-testid="demo-open">
            Open my demo →
          </a>
          {videoUrl ? (
            <a href={videoUrl} target="_blank" rel="noopener noreferrer" style={watchBtn} data-testid="demo-watch">
              <MovieIcon />
              <span>Watch the walkthrough</span>
            </a>
          ) : null}
        </div>
      </div>
    </div>
  );
}
