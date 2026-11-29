import { useCallback, useEffect, useState } from 'react';
import api from '../../../utils/api';
import type { Profile, TempEntry, VisitorData } from '../../../adminOs/personTypes';

/**
 * The person profile's data (moved out of PersonProfilePage in AO4.2 so Student 360 reads the SAME profile rather than
 * a second copy of it). Two passes:
 *   1. GET /api/admin/people/profile?ref=  the profile itself; a 404 or 403 becomes a message, never a blank page.
 *   2. The lead-sourced panels (website activity, temperature history, the Journey touchpoint count) from the Lead
 *      page's own endpoints, so the two surfaces cannot disagree. Only when the person HAS a lead, and only when the
 *      caller asks for them (`leadPanels`); each fails soft, because those endpoints are requireSalesOrAdmin and a
 *      scoped identity simply does not get the panels.
 */
export interface PersonProfileState {
  profile: Profile | null;
  error: string | null;
  loading: boolean;
  load: () => Promise<void>;
  visitor: VisitorData | null;
  tempHistory: TempEntry[] | null;
  /** The Journey card's OWN touchpoint figure (the length of its event set), so the tab badge reads the same number. */
  journeyTouchpoints: number | null;
}

export function profileErrorMessage(status: number | undefined): string {
  if (status === 404) return 'No such person, or not visible to your role.';
  if (status === 403) return 'Your role does not include access to person records.';
  return 'Could not load this profile.';
}

export function usePersonProfile(personRef: string, opts: { leadPanels: boolean } = { leadPanels: true }): PersonProfileState {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [visitor, setVisitor] = useState<VisitorData | null>(null);
  const [tempHistory, setTempHistory] = useState<TempEntry[] | null>(null);
  const [journeyTouchpoints, setJourneyTouchpoints] = useState<number | null>(null);

  const load = useCallback(async () => {
    // No ref, no request (Student 360 passes none for a sample person, who has no profile).
    if (!personRef) { setProfile(null); setLoading(false); return; }
    setLoading(true);
    setError(null);
    try {
      const res = await api.get(`/api/admin/people/profile?ref=${encodeURIComponent(personRef)}`);
      setProfile(res.data);
    } catch (err) {
      setProfile(null);
      setError(profileErrorMessage((err as { response?: { status?: number } })?.response?.status));
    } finally {
      setLoading(false);
    }
  }, [personRef]);

  useEffect(() => { void load(); }, [load]);

  const leadId = opts.leadPanels ? profile?.acquisition?.leadId ?? null : null;
  useEffect(() => {
    if (leadId === null) { setVisitor(null); setTempHistory(null); setJourneyTouchpoints(null); return; }
    let cancelled = false;
    (async () => {
      try {
        const res = await api.get(`/api/admin/leads/${leadId}`);
        if (!cancelled) setVisitor(res.data?.visitor ?? null);
      } catch { if (!cancelled) setVisitor(null); }
      try {
        const res = await api.get(`/api/admin/leads/${leadId}/temperature-history`);
        const rows = Array.isArray(res.data) ? res.data : res.data?.history;
        if (!cancelled) setTempHistory(Array.isArray(rows) ? rows : null);
      } catch { if (!cancelled) setTempHistory(null); }
      try {
        const res = await api.get(`/api/admin/leads/${leadId}/journey`);
        const n = res.data?.metrics?.total_touchpoints;
        if (!cancelled) setJourneyTouchpoints(typeof n === 'number' ? n : null);
      } catch { if (!cancelled) setJourneyTouchpoints(null); }
    })();
    return () => { cancelled = true; };
  }, [leadId]);

  return { profile, error, loading, load, visitor, tempHistory, journeyTouchpoints };
}
