/**
 * Option lists for the tracked-campaign create and edit modals on the Marketing Performance
 * page. Shared so the two modals cannot offer different types or channels.
 */

export const CAMPAIGN_TYPES = [
  { value: 'warm_nurture', label: 'Warm Nurture' },
  { value: 'cold_outbound', label: 'Cold Outbound' },
  { value: 're_engagement', label: 'Re-engagement' },
  { value: 'behavioral_trigger', label: 'Behavioral Trigger' },
  { value: 'alumni', label: 'Alumni' },
  { value: 'alumni_re_engagement', label: 'Alumni Re-engagement' },
];

export const CHANNELS = [
  { value: 'email', label: 'Email' },
  { value: 'sms', label: 'SMS' },
  { value: 'social', label: 'Social' },
  { value: 'paid_search', label: 'Paid Search' },
  { value: 'paid_social', label: 'Paid Social' },
  { value: 'direct_mail', label: 'Direct Mail' },
  { value: 'referral', label: 'Referral' },
  { value: 'organic', label: 'Organic' },
];
