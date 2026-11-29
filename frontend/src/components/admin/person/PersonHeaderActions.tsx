import React from 'react';
import { StatusBadge } from '../shell';
import type { Profile } from '../../../adminOs/personTypes';
import { STAGE_LABEL, STAGE_TONE, TEMPERATURE_TONE } from '../../../adminOs/personStages';

/** The badges and buttons beside a person's name (moved out of PersonProfilePage in AO4.2). */
export default function PersonHeaderActions({ profile, onSchedule }: { profile: Profile | null; onSchedule: () => void }): React.ReactElement {
  const acq = profile?.acquisition;
  return (
    <div className="d-flex align-items-center gap-2">
      {profile && (
        <StatusBadge label={STAGE_LABEL[profile.stage] ?? profile.stage} tone={STAGE_TONE[profile.stage] ?? 'neutral'} icon="user-follow-line" />
      )}
      {/* Absent for enrolled people by design — see intentSuppressedReason. */}
      {acq?.temperature && (
        <span className={`badge text-bg-${TEMPERATURE_TONE[acq.temperature] ?? 'secondary'}`}>{acq.temperature}</span>
      )}
      {profile && !profile.tracedToLead && <span className="badge text-bg-warning">No acquisition record</span>}

      {/*
        Open this person in GoHighLevel (Ali, 2026-10-23: "put it next to the name"). Rendered ONLY when the server
        resolved a URL: which location holds a person depends on their lead source, so a URL built here would eventually
        point at the wrong sub-account, where GHL answers with an empty record that reads as "not in the CRM".
      */}
      {acq?.ghlContactUrl && (
        <a
          href={acq.ghlContactUrl}
          target="_blank"
          rel="noreferrer"
          className="btn btn-sm d-inline-flex align-items-center gap-1 text-white"
          style={{ backgroundColor: '#FF7A00', borderColor: '#FF7A00' }}
          title="Open this contact in GoHighLevel"
          data-testid="ghl-contact-link"
        >
          <i className="ri-external-link-line" aria-hidden="true" />
          GHL
        </a>
      )}

      {acq?.leadId && (
        <button type="button" className="btn btn-sm btn-outline-primary" onClick={onSchedule}>
          Schedule appointment
        </button>
      )}
    </div>
  );
}
