import React from 'react';
import { StatCard } from '../shell';
import { fmtDate } from './primitives';
import type { Profile } from '../../../adminOs/personTypes';

/**
 * The relationship at a glance, before any detail (moved out of PersonProfilePage in AO4.2; Student 360 shows the same
 * row). A dash, not a zero, when a count was never taken (M24.2): these come from the lead side, so a person with no
 * lead record has no measurement at all, and 0 would claim we had looked and found nothing.
 */
export default function PersonKpiRow({ profile }: { profile: Profile }): React.ReactElement | null {
  const j = profile.journey;
  if (!j) return null;
  return (
    <div className="row g-3">
      <div className="col-6 col-md-4 col-xl-2">
        <StatCard
          label="Known for"
          value={j.daysKnown === null ? '—' : j.daysKnown}
          unit={j.daysKnown === null ? undefined : 'days'}
          icon="calendar-line" tone="info"
          hint={fmtDate(j.firstTouch) ? `since ${fmtDate(j.firstTouch)}` : undefined}
        />
      </div>
      <div className="col-6 col-md-4 col-xl-2">
        <StatCard label="Page events" value={j.pageEvents ?? '—'} icon="cursor-line" tone="primary" />
      </div>
      <div className="col-6 col-md-4 col-xl-2">
        <StatCard label="Sessions" value={j.sessions ?? '—'} icon="global-line" tone="primary" />
      </div>
      <div className="col-6 col-md-4 col-xl-2">
        <StatCard label="Emails sent" value={j.emailsSent ?? '—'} icon="mail-send-line" tone="neutral" />
      </div>
      <div className="col-6 col-md-4 col-xl-2">
        <StatCard label="Campaigns" value={j.campaigns ?? '—'} icon="megaphone-line" tone="neutral" />
      </div>
      {/* No intent tile once someone has converted: the tile does not belong on an enrolled person's header. */}
      {!profile.intentSuppressedReason && (
        <div className="col-6 col-md-4 col-xl-2">
          <StatCard
            label="Peak intent"
            value={j.intentScore ?? '—'}
            icon="fire-line"
            tone={(j.intentScore ?? 0) >= 50 ? 'danger' : 'neutral'}
          />
        </div>
      )}
      {profile.intentSuppressedReason && (
        <div className="col-6 col-md-4 col-xl-2">
          {/* M24.3 - null when the caller's grants narrowed the id list: a fact about the viewer, not the person. */}
          <StatCard label="Enrolments" value={j.enrollments ?? '—'} icon="graduation-cap-line" tone="success" />
        </div>
      )}
      {/* What they DID, beside what they were sent. Hidden for an absent count as well as a zero one. */}
      {(j.cardsCompleted ?? 0) > 0 && (
        <div className="col-6 col-md-4 col-xl-2">
          <StatCard label="Cards completed" value={j.cardsCompleted ?? '—'} icon="book-open-line" tone="success" />
        </div>
      )}
      {(j.sessionsAttended ?? 0) > 0 && (
        <div className="col-6 col-md-4 col-xl-2">
          <StatCard label="Classes attended" value={j.sessionsAttended ?? '—'} icon="calendar-check-line" tone="success" />
        </div>
      )}
    </div>
  );
}
