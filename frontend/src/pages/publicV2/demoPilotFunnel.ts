/**
 * demoPilotFunnel - the /demo-pilot funnel events (W50).
 *
 * Before this, the only thing recorded before a submit was the generic page view, so nobody could
 * tell how many people opened the form, started it, or stopped half way, or which source they came
 * from. Four events, each sent once per page visit, all through the existing tracker (which already
 * respects the visitor's tracking consent):
 *
 *   demo_pilot_view    the form page rendered (not the post-submit intake view)
 *   demo_pilot_start   the first field they touched, and which one
 *   demo_pilot_submit  the intake was created
 *   demo_pilot_sample  they opened the sample demo
 *
 * Each carries the UTM source, medium and campaign the visitor arrived with, so a channel's starts
 * and finishes can be compared, not just its submissions.
 */

export const DEMO_PILOT_EVENTS = {
  view: 'demo_pilot_view',
  start: 'demo_pilot_start',
  submit: 'demo_pilot_submit',
  sample: 'demo_pilot_sample',
} as const;

export interface FunnelUtm {
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
}

/** The properties every funnel event carries. Blank UTM values become 'direct' / null, never undefined. */
export function funnelProps(utm: FunnelUtm, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    utm_source: utm.utmSource || 'direct',
    utm_medium: utm.utmMedium || null,
    utm_campaign: utm.utmCampaign || null,
    ...extra,
  };
}
