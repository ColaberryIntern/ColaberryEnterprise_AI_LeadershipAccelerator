import React from 'react';

/**
 * The two ribbons crossing the page between the hero and "Two ways to grow" (kit
 * src/pages/index.html `.lp-ribbons`). Decorative and aria-hidden: each word is drawn by CSS from
 * its data-w attribute (site.css), so it is never read twice by a screen reader. Each ribbon
 * repeats its phrases four times so the strip is wider than any screen; the motion layer
 * drifts them on scroll, and without motion they sit still.
 */

const SERVICES = ['Build', 'Guide', 'Train', 'with Claude Code'];
const METHOD = ['We prove it', 'We measure it', 'We grow it'];
const REPEAT = 4;

function Track({ words }: { readonly words: readonly string[] }): React.ReactElement {
  const items: React.ReactElement[] = [];
  for (let r = 0; r < REPEAT; r++) {
    words.forEach((w, i) => {
      items.push(<span data-w={w} key={`w${r}-${i}`} />, <i key={`i${r}-${i}`} />);
    });
  }
  return <div className="lp-ribbon__t">{items}</div>;
}

export default function RibbonsBand(): React.ReactElement {
  return (
    <div className="lp-ribbons" aria-hidden="true">
      <div className="lp-ribbon lp-ribbon--b"><Track words={SERVICES} /></div>
      <div className="lp-ribbon lp-ribbon--a"><Track words={METHOD} /></div>
    </div>
  );
}
