import React from 'react';
import { SectionCard } from '../../../components/admin/shell';
import { screenById, type RevenueScreenId } from './screens';

const RELEASE_WORD: Record<1 | 2 | 3, string> = { 1: 'first', 2: 'second', 3: 'third' };

/**
 * An honest placeholder (RV1.3, model admissionsOps/PlaceholderScreen.tsx): it says what the screen will hold and
 * when, and shows no figure of any kind, so nothing on it can be mistaken for data. Today used it until RV2.4 built the
 * real screen (its old-tab map now lives in today/OldTabMap.tsx).
 */
export default function RevenuePlaceholder({ id }: { id: RevenueScreenId }): React.ReactElement {
  const s = screenById(id);
  return (
    <SectionCard title={s.title} icon="time-line">
      <div data-testid={`rev-placeholder-${id}`}>
        <p className="mb-2">{s.holds}</p>
        <p className="rev-muted mb-0">
          This screen is built in the {RELEASE_WORD[s.release]} release of three. Until then it shows no records and no figures.
        </p>
      </div>
    </SectionCard>
  );
}
