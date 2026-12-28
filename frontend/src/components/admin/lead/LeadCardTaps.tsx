import React, { useEffect, useState } from 'react';
import api from '../../../utils/api';
import { SectionCard } from '../shell';

/**
 * "Explored on the card" (SC8.2, R5_DESIGN_NOTE.md D3): what this lead tapped on Ali's card, visit by visit, in order
 * (GET /api/admin/leads/:id/card-taps). Each visit is labelled "email not yet confirmed" until the visitor signs in
 * and claims it (SC8.3): before that, a typed email linked the visit, not a sign-in.
 * Quiet on failure, on a lead with no card visits, and with Synapse Connect off (404): nothing renders.
 * SC9.3: above the visits, the stage line: opened the card, signed up, intake n of N (or sent), demo started.
 */
export interface CardTap { name: string; label: string; target: string | null; at: string }
export interface CardVisit { session_id: string; started_at: string; confirmed: boolean; taps: CardTap[] }
export interface CardStage { key: string; label: string; done: boolean }

const CENTRAL: Intl.DateTimeFormatOptions = { timeZone: 'America/Chicago', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' };
const TIME: Intl.DateTimeFormatOptions = { timeZone: 'America/Chicago', hour: 'numeric', minute: '2-digit', second: '2-digit' };
export const formatVisit = (iso: string): string => `${new Date(iso).toLocaleString('en-US', CENTRAL)} CT`;
const formatTime = (iso: string): string => new Date(iso).toLocaleTimeString('en-US', TIME);

export function LeadCardTapsSection({ leadId }: { leadId: number }): React.ReactElement | null {
  const [visits, setVisits] = useState<CardVisit[]>([]);
  const [stages, setStages] = useState<CardStage[]>([]);
  useEffect(() => {
    let live = true;
    setVisits([]); setStages([]);
    api.get<{ visits: CardVisit[]; stages?: CardStage[] }>(`/api/admin/leads/${leadId}/card-taps`, { quiet: true })
      .then((res) => { if (live) { setVisits(res.data.visits ?? []); setStages(res.data.stages ?? []); } })
      .catch(() => { /* lookup failed or switch off: the section stays hidden, the lead page still works */ });
    return () => { live = false; };
  }, [leadId]);
  if (visits.length === 0) return null;
  return (
    <div className="mb-4" data-testid="lead-card-taps">
      <SectionCard title="Explored on the card">
        {stages.length > 0 && (
          <ol className="list-unstyled d-flex flex-wrap gap-3 small mb-3" data-testid="lead-card-stages" aria-label="Where this contact stands">
            {stages.map((s) => (
              <li key={s.key} data-done={s.done ? 'true' : 'false'} className={s.done ? 'fw-medium' : 'text-muted'}>
                <i className={`${s.done ? 'ri-checkbox-circle-fill text-success' : 'ri-checkbox-blank-circle-line'} me-1`} aria-hidden="true" />
                {s.label}{s.done && <span className="visually-hidden"> (done)</span>}
              </li>
            ))}
          </ol>
        )}
        {visits.map((v) => (
          <div key={v.session_id} className="mb-3" data-visit={v.session_id}>
            <div className="d-flex align-items-center gap-2 mb-1">
              <span className="fw-medium">Visit on {formatVisit(v.started_at)}</span>
              {!v.confirmed && <span className="badge bg-light text-dark border" title="A typed email linked this visit; the person has not signed in to confirm it.">email not yet confirmed</span>}
              <span className="text-muted small">{v.taps.length} tap{v.taps.length === 1 ? '' : 's'}</span>
            </div>
            <ol className="small mb-0 ps-3">
              {v.taps.map((t, i) => (
                <li key={`${v.session_id}-${i}`}>
                  <span className="text-muted me-2">{formatTime(t.at)}</span>{t.label}{t.target && <span className="text-muted"> ({t.target})</span>}
                </li>
              ))}
            </ol>
          </div>
        ))}
      </SectionCard>
    </div>
  );
}
