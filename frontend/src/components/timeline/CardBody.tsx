import React from 'react';
import { splitBodyBlocks, parseInlineMarkup, InlineSegment } from './cardBodyMarkup';

/**
 * CardBody -- ONE rendering of an author-written card body, shared by the feed tile, the card
 * drawer and the community surfaces.
 *
 * The parsing lives in `cardBodyMarkup.ts` and the reasoning for all of it is there. This file is
 * only the markup, and the markup is built from React elements rather than injected HTML: an
 * author-written body cannot carry markup into the DOM, which matters because these bodies are
 * typed into an admin textarea and read by every student in the program.
 *
 * WHITESPACE IS THE CALLER'S JOB, with one exception. A paragraph block keeps the newlines the
 * author typed, so this component sets `white-space: pre-wrap` on the paragraph itself rather than
 * trusting each caller's stylesheet to remember. That inconsistency between surfaces -- the
 * drawer's `.tld-desc` had `white-space: pre-line`, the tile's `<p>` had nothing -- is the whole of
 * bug (a) in RI-2, and the fix is for the renderer to carry the property, not the theme.
 */

/**
 * One run of inline content. Exported so a caller that already owns its own BLOCK structure --
 * `RitualBody`, which splits a community post into its guided sections -- can gain links and bold
 * without also having its sections re-split underneath it.
 */
export const Inline: React.FC<{ segments: InlineSegment[] }> = ({ segments }) => (
  <>
    {segments.map((s, i) => {
      if (s.kind === 'text') {
        return s.bold
          ? <strong key={i}>{s.value}</strong>
          : <React.Fragment key={i}>{s.value}</React.Fragment>;
      }
      if (s.kind === 'email') {
        // Same tab: a mailto: hand-off to the mail client should not leave an orphaned blank tab
        // behind in the browser.
        return <a key={i} className="cb-link cb-link-email" href={s.href}>{s.value}</a>;
      }
      return (
        <a key={i} className="cb-link" href={s.href} target="_blank" rel="noopener noreferrer">
          {s.value}
        </a>
      );
    })}
  </>
);

export interface CardBodyProps {
  body: string | null | undefined;
  /** Extra class on the wrapper, so each surface keeps its own type scale and color. */
  className?: string;
}

const CardBody: React.FC<CardBodyProps> = ({ body, className }) => {
  const blocks = splitBodyBlocks(body);
  if (!blocks.length) return null;
  return (
    <div className={className ? `cb ${className}` : 'cb'}>
      {blocks.map((b, i) => {
        if (b.kind === 'para') {
          return (
            <p className="cb-p" key={i} style={{ whiteSpace: 'pre-wrap' }}>
              <Inline segments={parseInlineMarkup(b.text)} />
            </p>
          );
        }
        const List = b.kind === 'ul' ? 'ul' : 'ol';
        return (
          <List className={`cb-${b.kind}`} key={i}>
            {b.items.map((item, j) => (
              <li key={j}><Inline segments={parseInlineMarkup(item)} /></li>
            ))}
          </List>
        );
      })}
    </div>
  );
};

export default CardBody;
