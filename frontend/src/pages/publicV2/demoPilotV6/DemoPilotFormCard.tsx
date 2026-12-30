import React from 'react';
import { Ic } from '../../../components/publicV2/chrome/chromeParts';
import { PHONE_CONSENT_TEXT } from '../../../config/consentText';
import { DEPARTMENTS, GROWTH_CHOICES, START_TIMINGS } from '../demoPilotModel';
import { PrivacyNote } from '../DemoPilotTrust';
import { asChoices, ErrText, FieldKit, HeardFromField, Opt, ProcessField, SelectField, ServiceChoices, TextField } from './demoPilotFields';
import { DP } from './demoPilotStyles';

/**
 * The /demo-pilot form card: Aleem's form (kit demo-pilot.html, `lp-demo__form`), wired to the
 * live form's state. Order, names and rules are the live form's:
 *   - W50: the process first, contact details last, the privacy note by the button.
 *   - PH1: the phone is required; the call/text tick beside it is always shown, unticked, never
 *     required, and is the grant the AI interview call rests on.
 *   - The tick to be contacted blocks the send (DemoPilotV2 validate), as /contact always has.
 *   - SC9.4: signed in with a draft, the email is shown read-only and the two optional extras the
 *     draft cannot hold (growth, "what brought you here") are not asked.
 * The one line above the button (`serverError`) is his danger alert; its words are the live
 * form's (demoPilotSubmitError.ts, the per-field reasons from PR #5010).
 */

export interface DemoPilotFormCardProps {
  kit: FieldKit;
  draft: boolean;
  notice: string | null;
  serverError: string;
  submitting: boolean;
  onSubmit: (e: React.FormEvent) => void;
}

export default function DemoPilotFormCard({ kit, draft, notice, serverError, submitting, onSubmit }: DemoPilotFormCardProps): React.ReactElement {
  const { form, onChange } = kit;
  return (
    <form className="lp-swap b-card" style={DP.card} onSubmit={onSubmit} noValidate aria-labelledby="cbv2-dp-form">
      <h2 className="h3" id="cbv2-dp-form" style={DP.formTitle}>Book a demo pilot</h2>
      {notice ? <p className="b-alert b-alert--info" role="status" style={DP.flush}>{notice}</p> : null}
      <p className="b-eyebrow" style={DP.part}>Part 1 of 2 · Your process</p>
      <ServiceChoices kit={kit} />
      <div style={DP.grid}>
        <SelectField kit={kit} name="department" id="dp-dept" label="Department" choices={asChoices(DEPARTMENTS)} />
        <SelectField kit={kit} name="startTiming" id="dp-start" label="When do you want to start?" choices={asChoices(START_TIMINGS)} />
      </div>
      {draft ? null : (
        <SelectField kit={kit} name="growthPreference" id="dp-growth" label={<>How would you like to grow after the pilot? <Opt /></>} choices={GROWTH_CHOICES} />
      )}
      <ProcessField kit={kit} />

      {/* The two figures: what the process costs today (people and hours, so we can show it back
          as hours a year), and what AI has to return. */}
      <fieldset style={DP.figures}>
        <legend className="b-sr">The two figures</legend>
        <div>
          <p className="b-eyebrow" style={DP.figuresKicker}>The two figures</p>
          <p className="body-sm" style={DP.flush}>They are how we pick the pilot, and how you will judge it. Rough is fine.</p>
        </div>
        <div style={DP.grid}>
          <TextField kit={kit} name="peopleCount" id="dp-people" label="People who do this today" extra={{ inputMode: 'numeric', placeholder: 'e.g. 4' }} />
          <TextField kit={kit} name="hoursPerWeek" id="dp-hours" label="Hours a week in total" extra={{ inputMode: 'decimal', placeholder: 'e.g. 20' }} />
        </div>
        <TextField kit={kit} name="requiredReturn" id="dp-return" label="What AI needs to return" extra={{ placeholder: 'e.g. hours back, faster close' }} />
      </fieldset>
      <TextField kit={kit} name="otherDeciders" id="dp-deciders" label={<>Who else decides? <Opt /></>} extra={{ placeholder: 'e.g. our CFO and IT lead' }} />

      <p className="b-eyebrow" style={DP.partTwo}>Part 2 of 2 · How we reach you</p>
      <div style={DP.grid}>
        <TextField kit={kit} name="fullName" id="dp-name" label="Your name" extra={{ autoComplete: 'name' }} />
        <TextField kit={kit} name="email" id="dp-email" label="Work email" extra={{ type: 'email', autoComplete: 'email', readOnly: draft }} />
      </div>
      <div style={DP.grid}>
        <TextField kit={kit} name="company" id="dp-company" label="Company" extra={{ autoComplete: 'organization' }} />
        <TextField kit={kit} name="role" id="dp-role" label="Your role" extra={{ autoComplete: 'organization-title' }} />
      </div>
      <div style={DP.grid}>
        <TextField kit={kit} name="website" id="dp-website" label={<>Company website <Opt /></>} extra={{ autoComplete: 'url', placeholder: 'e.g. acme.com' }} />
        <TextField kit={kit} name="phone" id="dp-phone" label="Mobile number" extra={{ type: 'tel', inputMode: 'tel', autoComplete: 'tel', required: true }} />
      </div>
      <label className="b-choice" htmlFor="dp-phone-consent" style={DP.smsConsent}>
        <input type="checkbox" id="dp-phone-consent" name="callConsent" checked={form.callConsent} onChange={onChange} style={DP.smsBox} />
        {PHONE_CONSENT_TEXT}
      </label>

      {draft ? null : <HeardFromField kit={kit} />}
      <label className="b-choice" htmlFor="dp-consent" style={DP.agree}>
        <input
          type="checkbox"
          id="dp-consent"
          name="consentContact"
          checked={form.consentContact}
          onChange={onChange}
          aria-invalid={Boolean(kit.errors.consentContact)}
          aria-describedby={kit.errors.consentContact ? 'dp-consent-err' : undefined}
        />
        I agree that Colaberry may contact me about this request.
      </label>
      <ErrText kit={kit} name="consentContact" id="dp-consent-err" />

      <PrivacyNote />
      {serverError ? (
        <div className="b-alert b-alert--danger lp-form-fail" role="alert">
          <Ic name="i-alert" />
          <div className="b-alert__body">{serverError}</div>
        </div>
      ) : null}

      <button className="b-btn b-btn--block" type="submit" data-action="submit" disabled={submitting} aria-busy={submitting || undefined}>
        {submitting ? <><Ic name="i-load" />Sending…</> : <>Book my demo pilot<Ic name="i-arrow" cls="b-icon b-icon--trail" /></>}
      </button>
      <p className="caption" style={DP.note}>
        Prefer email? <a href="mailto:info@colaberry.com">info@colaberry.com</a>
      </p>
    </form>
  );
}
