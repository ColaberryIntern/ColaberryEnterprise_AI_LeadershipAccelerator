import React from 'react';
import type { CardContent, OfferingKey } from '../../services/aliCardApi';

/** "How can I help you?": the six offerings, three by two, all on the first screen at 390 x 760 (SC2.1). */
interface Props {
  tiles: CardContent['tiles'];
  onSelect: (key: OfferingKey, opener: HTMLButtonElement) => void;
}

export default function OfferingTiles({ tiles, onSelect }: Props): React.ReactElement {
  return (
    <div className="ac-tiles">
      {tiles.map((t) => (
        <button key={t.key} type="button" className="ac-tile" data-offering={t.key} onClick={(e) => onSelect(t.key, e.currentTarget)}>
          <i className={t.icon} aria-hidden="true" />
          <b>{t.label}</b>
          <span className="ac-sr">{t.hint}</span>
        </button>
      ))}
    </div>
  );
}
