import React from 'react';
import { Link } from 'react-router-dom';
import { SectionCard } from '../../../components/admin/shell';
import { SCREENS, screenById, type RevenueScreenId } from './screens';

const RELEASE_WORD: Record<1 | 2 | 3, string> = { 1: 'first', 2: 'second', 3: 'third' };

/**
 * An honest placeholder (RV1.3, model admissionsOps/PlaceholderScreen.tsx): it says what the screen will hold and
 * when, and shows no figure of any kind, so nothing on it can be mistaken for data. Today uses it until RV2.4, and
 * lists where each of the nine old Revenue links now lives, so nobody hunts for a page that moved.
 */
export default function RevenuePlaceholder({ id }: { id: RevenueScreenId }): React.ReactElement {
  const s = screenById(id);
  const moved = SCREENS.filter((x) => x.absorbs);
  return (
    <SectionCard title={s.title} icon="time-line">
      <div data-testid={`rev-placeholder-${id}`}>
        <p className="mb-2">{s.holds}</p>
        <p className="rev-muted mb-0">
          This screen is built in the {RELEASE_WORD[s.release]} release of three. Until then it shows no records and no figures.
        </p>
        {id === 'today' && (
          <div className="mt-3">
            <h3 className="h6 mb-2">Where the old Revenue links went</h3>
            <ul className="rev-moved-list" data-testid="rev-moved-list">
              {moved.map((x) => {
                const section = screenById(x.parent);
                const where = section.id === x.id ? section.title : `${section.title}, ${x.title}`;
                return (
                  <li key={x.id}>
                    <code>{x.absorbs}</code> is now <Link to={x.path}>{where}</Link>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>
    </SectionCard>
  );
}
