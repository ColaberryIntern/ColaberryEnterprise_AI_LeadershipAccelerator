import React from 'react';
import type { PublicCaseStudyDetail } from '../../services/caseStudyPublicTypes';
import './storyLiveDemoV2.css';

/**
 * StoryLiveDemo - the live, navigable demo band.
 *
 * The interactive counterpart to the walkthrough video. Where the video narrates the system, this
 * lets a reader click through the actual running demo without leaving the record. It renders only
 * on enterprise.colaberry.ai, where the demo is served SAME-ORIGIN (`/api/public/demo/:token`) and
 * the page's `frame-src 'self'` allows the frame. The hire site renders its own launch affordance
 * instead, because its page CSP forbids a cross-origin frame.
 *
 * IT IS A DEMONSTRATION, NOT EVIDENCE, like the walkthrough video: the server drops the field
 * unless `embedUrl` passed `safeHttpUrl` at publication, and nothing here asserts a figure - every
 * claim the demo shows is a metric or evidence row checked elsewhere on the same record. A band
 * with no demo renders nothing rather than an empty frame, because the projection sends `null`.
 */
export interface StoryLiveDemoProps {
  demo: NonNullable<PublicCaseStudyDetail['liveDemo']>;
}

export function StoryLiveDemo({ demo }: StoryLiveDemoProps): React.ReactElement {
  return (
    <section
      className="cbv2-rv cbv2-section cbv2-story-demo"
      aria-labelledby="cbv2-story-demo-title"
      data-section="live-demo"
      data-testid="story-live-demo"
    >
      <div className="cbv2-wrap cbv2-story-demo__body">
        <header className="cbv2-story-demo__head">
          <p className="cbv2-eyebrow">Navigate the working demo</p>
          <h2 id="cbv2-story-demo-title" className="cbv2-story-demo__heading">{demo.title}</h2>
          {demo.caption ? <p className="cbv2-story-demo__note">{demo.caption}</p> : null}
        </header>
        <div
          className="cbv2-story-demo__frame"
          style={demo.posterUrl ? { backgroundImage: `url("${demo.posterUrl}")` } : undefined}
        >
          {/* Same-origin on enterprise, so the sandbox keeps it from navigating the top frame
              while still letting the self-contained engine run its inline scripts. */}
          <iframe
            className="cbv2-story-demo__iframe"
            src={demo.embedUrl}
            title={`${demo.title} - interactive demo`}
            loading="lazy"
            referrerPolicy="no-referrer"
            sandbox="allow-scripts allow-same-origin allow-popups allow-forms"
          />
        </div>
        <p className="cbv2-story-demo__open">
          <a
            href={demo.embedUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="cbv2-btn cbv2-btn--ghost cbv2-btn--sm"
            data-testid="story-live-demo-open"
          >
            Open the demo full screen ↗
          </a>
        </p>
      </div>
    </section>
  );
}

export default StoryLiveDemo;
