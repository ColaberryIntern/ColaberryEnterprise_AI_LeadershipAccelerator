import React from 'react';
import type { CampaignSettings } from './campaignSettingsTypes';

/**
 * Call schedule, call limits and behavior switches of the campaign settings form. Lifted
 * out of SettingsTab (past the 500-line ceiling) when the brand card was added; the markup
 * is unchanged.
 */

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const TIMEZONES = [
  'America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles',
  'America/Phoenix', 'America/Anchorage', 'Pacific/Honolulu', 'UTC',
];

interface Props {
  settings: CampaignSettings;
  updateSetting: <K extends keyof CampaignSettings>(key: K, value: CampaignSettings[K]) => void;
  toggleDay: (day: number) => void;
}

export default function CallAndBehaviorSettings({ settings, updateSetting, toggleDay }: Props) {
  return (
    <>
      {/* Call Schedule */}
      <div className="card border-0 shadow-sm mb-4">
        <div className="card-header bg-white fw-semibold">Call Schedule</div>
        <div className="card-body">
          <div className="row g-3 mb-3">
            <div className="col-md-4">
              <label className="form-label small fw-medium">Call Time Start</label>
              <input
                type="time"
                className="form-control form-control-sm"
                value={settings.call_time_start}
                onChange={(e) => updateSetting('call_time_start', e.target.value)}
              />
            </div>
            <div className="col-md-4">
              <label className="form-label small fw-medium">Call Time End</label>
              <input
                type="time"
                className="form-control form-control-sm"
                value={settings.call_time_end}
                onChange={(e) => updateSetting('call_time_end', e.target.value)}
              />
            </div>
            <div className="col-md-4">
              <label className="form-label small fw-medium">Timezone</label>
              <select
                className="form-select form-select-sm"
                value={settings.call_timezone}
                onChange={(e) => updateSetting('call_timezone', e.target.value)}
              >
                {TIMEZONES.map((tz) => (
                  <option key={tz} value={tz}>{tz.replace(/_/g, ' ')}</option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="form-label small fw-medium mb-2">Active Days</label>
            <div className="d-flex gap-2">
              {DAYS.map((day, i) => (
                <button
                  key={i}
                  className={`btn btn-sm ${settings.call_active_days.includes(i) ? 'btn-primary' : 'btn-outline-secondary'}`}
                  onClick={() => toggleDay(i)}
                  style={{ minWidth: 44 }}
                >
                  {day}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Call Limits */}
      <div className="card border-0 shadow-sm mb-4">
        <div className="card-header bg-white fw-semibold">Call Limits</div>
        <div className="card-body">
          <div className="row g-3">
            <div className="col-md-6">
              <label className="form-label small fw-medium">Max Call Duration (seconds)</label>
              <input
                type="number"
                className="form-control form-control-sm"
                value={settings.max_call_duration}
                onChange={(e) => updateSetting('max_call_duration', parseInt(e.target.value) || 60)}
                min={30}
              />
            </div>
            <div className="col-md-6">
              <label className="form-label small fw-medium">Max Daily Calls</label>
              <input
                type="number"
                className="form-control form-control-sm"
                value={settings.max_daily_calls}
                onChange={(e) => updateSetting('max_daily_calls', parseInt(e.target.value) || 1)}
                min={1}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Behavior */}
      <div className="card border-0 shadow-sm mb-4">
        <div className="card-header bg-white fw-semibold">Behavior</div>
        <div className="card-body">
          <div className="d-flex flex-column gap-3">
            <div className="form-check form-switch">
              <input
                className="form-check-input"
                type="checkbox"
                checked={settings.auto_dnc_on_request}
                onChange={(e) => updateSetting('auto_dnc_on_request', e.target.checked)}
                id="sw-dnc"
              />
              <label className="form-check-label small" htmlFor="sw-dnc">
                <span className="fw-medium">Auto DNC on Request</span>
                <br />
                <span className="text-muted">Automatically remove leads who request unsubscription</span>
              </label>
            </div>
            <div className="form-check form-switch">
              <input
                className="form-check-input"
                type="checkbox"
                checked={settings.voicemail_enabled}
                onChange={(e) => updateSetting('voicemail_enabled', e.target.checked)}
                id="sw-vm"
              />
              <label className="form-check-label small" htmlFor="sw-vm">
                <span className="fw-medium">Voicemail Enabled</span>
                <br />
                <span className="text-muted">Allow leaving voicemails when calls go unanswered</span>
              </label>
            </div>
            <div className="form-check form-switch">
              <input
                className="form-check-input"
                type="checkbox"
                checked={settings.pass_prior_conversations}
                onChange={(e) => updateSetting('pass_prior_conversations', e.target.checked)}
                id="sw-prior"
              />
              <label className="form-check-label small" htmlFor="sw-prior">
                <span className="fw-medium">Pass Prior Conversations</span>
                <br />
                <span className="text-muted">Include conversation history in AI context for personalization</span>
              </label>
            </div>
            <div className="form-check form-switch">
              <input
                className="form-check-input"
                type="checkbox"
                checked={settings.auto_reply_enabled}
                onChange={(e) => updateSetting('auto_reply_enabled', e.target.checked)}
                id="sw-reply"
              />
              <label className="form-check-label small" htmlFor="sw-reply">
                <span className="fw-medium">Auto-Reply Enabled</span>
                <br />
                <span className="text-muted">Automatically respond to incoming replies using AI</span>
              </label>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
