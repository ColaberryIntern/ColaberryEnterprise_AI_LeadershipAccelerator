import type { OnCompleteValue } from './MembershipSettingsCard';

/** The per-campaign settings object edited by SettingsTab and its section components. */
export interface CampaignSettings {
  test_mode_enabled: boolean;
  test_email: string;
  test_phone: string;
  delay_between_sends: number;
  max_leads_per_cycle: number;
  agent_name: string;
  agent_greeting: string;
  sender_email: string;
  sender_name: string;
  call_time_start: string;
  call_time_end: string;
  call_timezone: string;
  call_active_days: number[];
  max_call_duration: number;
  max_daily_calls: number;
  auto_dnc_on_request: boolean;
  voicemail_enabled: boolean;
  pass_prior_conversations: boolean;
  auto_reply_enabled: boolean;
  /** OH1w: membership rules (MembershipSettingsCard). */
  on_complete?: OnCompleteValue;
  takes_precedence?: boolean;
}
