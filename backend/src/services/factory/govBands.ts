/**
 * govBands (GV1.2, Gov Contracts process Release 1): one checked bid -> Recommended / Maybe / Pass, with up to three
 * reasons. PURE: no I/O, no clock. The verdict itself comes from govAiVerdict.decideVerdict (pursue needs the AI's
 * pursue AND coverage >= PURSUE_MIN_COVERAGE); this only names the band, so there is one rule, not two.
 *
 *   verdict pursue        -> recommended
 *   verdict pass          -> pass
 *   verdict inconclusive  -> maybe   (the AI could not call it: "needs your read")
 *   finished, no verdict  -> maybe   ("not scored")
 *   not finished          -> checking (queued or running; the overnight catch-up is the backup)
 *   no ZIP stored         -> no_zip
 */
export type GovBand = 'recommended' | 'maybe' | 'pass' | 'checking' | 'no_zip';

export interface BandInput {
  /** gov_ai_vettings.status, or null when the bid has no vetting row. */
  status: string | null;
  verdict: string | null;
  reason: string | null;
  quote: string | null;
  coveragePct: number | null;
  errorClass: string | null;
  /** False when no solicitation ZIP is stored for the bid. */
  hasZip: boolean;
}

export interface BandResult { band: GovBand; label: string; reasons: string[] }

export const BAND_LABELS: Record<GovBand, string> = {
  recommended: 'Recommended', maybe: 'Maybe', pass: 'Pass', checking: 'Checking', no_zip: 'No ZIP yet',
};
export const MAX_REASONS = 3;
const MAX_REASON_CHARS = 400;

const clip = (s: string | null | undefined): string | null => {
  const t = typeof s === 'string' ? s.replace(/\s+/g, ' ').trim() : '';
  return t ? (t.length > MAX_REASON_CHARS ? t.slice(0, MAX_REASON_CHARS - 1) + '…' : t) : null;
};

export function bandFor(input: BandInput): BandResult {
  const reasons: string[] = [];
  const push = (s: string | null) => { if (s && reasons.length < MAX_REASONS && !reasons.includes(s)) reasons.push(s); };
  const coverage = typeof input.coveragePct === 'number' && Number.isFinite(input.coveragePct)
    ? `We cover ${Math.round(input.coveragePct)}% of the capabilities this bid needs.` : null;

  if (!input.hasZip) {
    push('No solicitation ZIP is stored for this bid yet. Upload it, then run the check.');
    return { band: 'no_zip', label: BAND_LABELS.no_zip, reasons };
  }
  if (input.status !== 'completed') {
    push(input.errorClass === 'extraction_failed'
      ? 'Reading the ZIP failed; the check will retry it.'
      : 'The AI check is still running. The overnight run picks it up if it cannot finish now.');
    return { band: 'checking', label: BAND_LABELS.checking, reasons };
  }
  const band: GovBand = input.verdict === 'pursue' ? 'recommended' : input.verdict === 'pass' ? 'pass' : 'maybe';
  push(clip(input.reason));
  if (band === 'maybe' && !input.verdict) push('Not scored: the check finished without a verdict.');
  push(coverage);
  const quote = clip(input.quote);
  push(quote ? `From the solicitation: "${quote}"` : null);
  if (!reasons.length) {
    push(band === 'recommended' ? 'The AI recommends pursuing this bid.'
      : band === 'pass' ? 'The AI recommends passing on this bid.' : 'The AI could not call it. Please read it yourself.');
  }
  return { band, label: BAND_LABELS[band], reasons };
}

/** Display order: recommended, maybe, pass, checking, no ZIP; inside a band the soonest deadline first, unknown last. */
const ORDER: GovBand[] = ['recommended', 'maybe', 'pass', 'checking', 'no_zip'];
export function sortByBand<T extends { band: GovBand; daysLeft: number | null; title: string | null }>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => ORDER.indexOf(a.band) - ORDER.indexOf(b.band)
    || (a.daysLeft ?? Infinity) - (b.daysLeft ?? Infinity)
    || String(a.title ?? '').localeCompare(String(b.title ?? '')));
}
