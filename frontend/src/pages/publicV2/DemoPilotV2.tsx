import React, { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import SeoV2 from '../../components/publicV2/SeoV2';
import { getUTMParams } from '../../services/utmService';
import { identifyVisitor, trackEvent } from '../../utils/tracker';
import { createIntake } from '../../services/enterpriseIntakeApi';
import { DEMO_PILOT_EVENTS, funnelProps } from './demoPilotFunnel';
import { fillEmpty, sendDraft, useDraftMode } from './demoPilotDraft';
import { EMPTY, FIELD_LABELS, FIELD_LIMITS, PilotForm, toIntakeBody, validate } from './demoPilotModel';
import { submitProblem, SubmitProblem } from './demoPilotSubmitError';
import DemoPilotHeroBand from './demoPilotV6/DemoPilotHeroBand';
import DemoPilotMoreBand from './demoPilotV6/DemoPilotMoreBand';
import DemoPilotFormCard from './demoPilotV6/DemoPilotFormCard';
import { DraftSentView, IntakeStepView } from './demoPilotV6/DemoPilotDoneViews';
import type { FieldChange } from './demoPilotV6/demoPilotFields';
import './demoPilotV6/demoPilotV6.css';

/**
 * DemoPilotV2 - /demo-pilot. The single conversion page, and the start of the Enterprise intake.
 * WS2.7: Aleem's v6 demo-pilot.html (demoPilotV6/), every behavior of the live form kept.
 *
 * Ali, 2026-11-20: "an intake process that starts from the moment they decide to fill out
 * the form... upon completing that they can have the AI call them." So the page has two
 * steps: this short form, then (DemoPilotIntake) their own time figure and a 10-minute AI
 * interview, by phone or typed. The form asks only what the interview cannot.
 *
 * CONSENT IS NOT OPTIONAL. The tick to be contacted blocks submission, as /contact always has.
 * The phone NUMBER is required (PH1). The call/text permission beside it is a separate tick,
 * always shown, unticked and NOT required. No tick means no AI call is offered.
 *
 * It posts to /api/enterprise/intake (createIntake, body from demoPilotModel.toIntakeBody), which
 * writes the same lead /api/leads wrote and opens an intake record. Its random id goes in the URL
 * as `?intake=`, so a reload, or a link we email later, picks the interview back up. A refused
 * send names the field (demoPilotSubmitError, PR #5010). Signed in with a draft, the submit
 * promotes the draft instead (demoPilotDraft, SC9.4). /contact and /lab redirect here keeping the
 * query (App.tsx).
 *
 * This file holds the state and the send; the markup is in demoPilotV6/. '/demo-pilot' is in
 * V6_PORTED_ROUTES.
 */

const FORM_TYPE = 'demo_pilot_request';

/** The send itself: the draft's promotion when signed in with one, else the public intake. Returns the interview token. */
async function sendForm(form: PilotForm, intoDraft: boolean): Promise<string> {
  const utm = getUTMParams();
  const created = intoDraft
    ? { token: await sendDraft(form) }
    : await createIntake(
        toIntakeBody(form, {
          utmSource: utm.utmSource,
          utmMedium: utm.utmMedium,
          utmCampaign: utm.utmCampaign,
          pageUrl: window.location.href,
        }),
      );
  trackEvent(DEMO_PILOT_EVENTS.submit, funnelProps(utm, { service: form.service }));
  identifyVisitor(form.email.trim(), {
    name: form.fullName.trim(),
    company: form.company.trim(),
    metadata: { source_form: FORM_TYPE, title: form.role.trim() },
  });
  return created.token;
}

/** A refused send in the buyer's words, with the lengths they sent so a too-long field says how long. */
function refusal(failure: unknown, form: PilotForm): SubmitProblem {
  const sentLengths = Object.fromEntries(
    Object.keys(FIELD_LIMITS).map((f) => [f, String(form[f as keyof PilotForm] ?? '').trim().length]),
  );
  return submitProblem(failure, sentLengths);
}

/** The form's state, its change handler and its send. */
function useDemoPilotForm(token: string | null, onSent: (token: string) => void) {
  const [form, setForm] = useState<PilotForm>(EMPTY);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [serverError, setServerError] = useState('');
  // SC9.4 (D7): signed in with a draft, the form fills from it and the submit promotes it (demoPilotDraft.ts).
  const mode = useDraftMode(!token);
  // One send at a time, on both paths: a second submit before the first settles is dropped, so a
  // double click (or Enter pressed twice) sends once. The button's `disabled` alone cannot stop two
  // submit events dispatched before React re-renders.
  const sending = useRef(false);
  useEffect(() => {
    if (mode.kind === 'draft') setForm((p) => fillEmpty(p, mode.prefill));
  }, [mode]);
  // W50: funnel events, each once per visit (see demoPilotFunnel).
  const started = useRef(false);
  useEffect(() => {
    if (!token) trackEvent(DEMO_PILOT_EVENTS.view, funnelProps(getUTMParams()));
    // Only the first render of the form page counts as a view, so this runs once.
  }, []);

  const change: FieldChange = (e) => {
    if (!started.current) {
      started.current = true;
      trackEvent(DEMO_PILOT_EVENTS.start, funnelProps(getUTMParams(), { first_field: e.target.name }));
    }
    const { name, value, type } = e.target;
    const checked = (e.target as HTMLInputElement).checked;
    setForm((p) => ({ ...p, [name]: type === 'checkbox' ? checked : value }));
    if (errors[name]) setErrors((p) => ({ ...p, [name]: '' }));
  };

  const submit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (sending.current) return;
    setServerError('');
    const next = validate(form);
    if (Object.keys(next).length > 0) {
      setErrors(next);
      // The red text sits under each field, often scrolled out of sight; say here which ones.
      const named = Object.keys(next).map((f) => FIELD_LABELS[f as keyof PilotForm] || f);
      setServerError(`Please fix: ${named.join(', ')} (marked in red above).`);
      return;
    }
    sending.current = true;
    setSubmitting(true);
    try {
      onSent(await sendForm(form, mode.kind === 'draft'));
    } catch (failure) {
      const problem = refusal(failure, form);
      if (Object.keys(problem.fields).length > 0) setErrors((p) => ({ ...p, ...problem.fields }));
      setServerError(problem.message);
    } finally {
      sending.current = false;
      setSubmitting(false);
    }
  };

  return { form, errors, submitting, serverError, mode, change, submit };
}

export function DemoPilotV2(): React.ReactElement {
  const [params, setParams] = useSearchParams();
  const token = params.get('intake');
  const { form, errors, submitting, serverError, mode, change, submit } = useDemoPilotForm(token, (sent) => {
    setParams({ intake: sent });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  if (token) return <IntakeStepView token={token} phone={form.phone.trim() || undefined} />;
  if (mode.kind === 'sent') return <DraftSentView />;

  const notice = mode.kind === 'public' && mode.notice ? mode.notice : null;
  return (
    <>
      <SeoV2
        title="Book a demo pilot"
        description={
          'Tell us about one process and two numbers, then talk to our AI for 10 minutes. Our ' +
          'first meeting starts with options for your pilot, so you see AI running on your own ' +
          'work before you commit to anything.'
        }
      />
      <div data-v6="">
        <DemoPilotHeroBand
          more={<DemoPilotMoreBand onOpenSample={(which) => trackEvent(DEMO_PILOT_EVENTS.sample, funnelProps(getUTMParams(), { which }))} />}
          form={
            <DemoPilotFormCard
              kit={{ form, errors, onChange: change }}
              draft={mode.kind === 'draft'}
              notice={notice}
              serverError={serverError}
              submitting={submitting}
              onSubmit={submit}
            />
          }
        />
      </div>
    </>
  );
}

export default DemoPilotV2;
