import React, { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import SeoV2 from '../../components/publicV2/SeoV2';
import Icon from '../../components/publicV2/Icon';
import { getUTMParams } from '../../services/utmService';
import { identifyVisitor, trackEvent } from '../../utils/tracker';
import { fromBrandPage, HEARD_FROM_CHOICES } from '../../services/brandPage';
import { createIntake } from '../../services/enterpriseIntakeApi';
import { PHONE_CONSENT_TEXT } from '../../config/consentText';
import DemoPilotIntake from './DemoPilotIntake';
import { PrivacyNote, SampleBuild } from './DemoPilotTrust';
import { DEMO_PILOT_EVENTS, funnelProps } from './demoPilotFunnel';
import { fillEmpty, SENT_TITLE, sendDraft, useDraftMode } from './demoPilotDraft';
import {
  DEPARTMENTS,
  EMPTY,
  PilotForm,
  SERVICE_CHOICES,
  START_TIMINGS,
  GROWTH_CHOICES,
  WHAT_HAPPENS,
  toIntakeBody,
  validate,
  FIELD_LABELS,
  FIELD_LIMITS,
} from './demoPilotModel';
import { submitProblem } from './demoPilotSubmitError';

const PROCESS_LIMIT = FIELD_LIMITS.process ?? 5000;

/** Characters used in the process box; turns red past the limit so the cause is visible before sending. */
function ProcessCount({ length }: { length: number }): React.ReactElement {
  const over = length > PROCESS_LIMIT;
  return (
    <p
      id="dp-process-count"
      className={over ? 'cbv2-field5__err' : 'small text-muted mb-0'}
      aria-live="polite"
      data-testid="dp-process-count"
    >
      {length.toLocaleString('en-US')} / {PROCESS_LIMIT.toLocaleString('en-US')} characters
      {over ? ' (too long, please shorten)' : ''}
    </p>
  );
}

/**
 * DemoPilotV2 - /demo-pilot. The single conversion page, and since W28 the start of the
 * Enterprise intake.
 *
 * Ali, 2026-11-20: "an intake process that starts from the moment they decide to fill out
 * the form... upon completing that they can have the AI call them." So the page has two
 * steps: this short form, then (DemoPilotIntake) their own time figure and a 10-minute AI
 * interview, by phone or typed. The form asks only what the interview cannot: who they are,
 * the process, two numbers, and permission. The interview asks the rest.
 *
 * CONSENT IS NOT OPTIONAL. The tick to be contacted blocks submission, as /contact always has.
 * The phone NUMBER is required (PH1, Ali 2026-11-19: every public lead form requires one). The
 * call/text permission beside it is a separate tick, always shown, unticked and NOT required:
 * one sentence about being "contacted" must never authorize an automated call. No tick means
 * no AI call is offered; the interview is typed instead.
 *
 * It posts to /api/enterprise/intake, which writes the same lead /api/leads wrote (same form
 * type, same message, same pipeline) and opens an intake record. Its random id goes in the
 * URL as `?intake=`, so a reload, or a link we email later, picks the interview back up.
 */

const FORM_TYPE = 'demo_pilot_request';

/** BE7.2: "What brought you here?", asked only of visitors who came from the brand page. Its own component so
 * DemoPilotV2 (already over the 100-line ceiling, a disclosed deviation) grows by one line, not fourteen. */
function HeardFromField({ value, onChange }: { value: string; onChange: (e: React.ChangeEvent<HTMLSelectElement>) => void }): React.ReactElement | null {
  const [ask] = useState(() => fromBrandPage());
  if (!ask) return null;
  return (
    <div className="cbv2-field5">
      <label htmlFor="dp-heard">What brought you here? <small>optional</small></label>
      <select id="dp-heard" name="heardFrom" value={value} onChange={onChange}>
        <option value="">Choose one</option>
        {HEARD_FROM_CHOICES.map((c) => (
          <option key={c.value} value={c.value}>{c.label}</option>
        ))}
      </select>
    </div>
  );
}

export function DemoPilotV2(): React.ReactElement {
  const [params, setParams] = useSearchParams();
  const token = params.get('intake');
  const [form, setForm] = useState<PilotForm>(EMPTY);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [serverError, setServerError] = useState('');
  // SC9.4 (D7): signed in with a draft, the form fills from it and the submit promotes it (demoPilotDraft.ts).
  const mode = useDraftMode(!token);
  const sendingDraft = useRef(false);
  useEffect(() => {
    if (mode.kind === 'draft') setForm((p) => fillEmpty(p, mode.prefill));
  }, [mode]);
  // W50: funnel events, each once per visit (see demoPilotFunnel).
  const started = useRef(false);
  useEffect(() => {
    if (!token) trackEvent(DEMO_PILOT_EVENTS.view, funnelProps(getUTMParams()));
    // Only the first render of the form page counts as a view, so this runs once.
  }, []);

  const change = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>): void => {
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
    const intoDraft = mode.kind === 'draft';
    if (intoDraft && sendingDraft.current) return;
    setServerError('');
    const next = validate(form);
    if (Object.keys(next).length > 0) {
      setErrors(next);
      // The red text sits under each field, often scrolled out of sight; say here which ones.
      const named = Object.keys(next).map((f) => FIELD_LABELS[f as keyof PilotForm] || f);
      setServerError(`Please fix: ${named.join(', ')} (marked in red above).`);
      return;
    }
    if (intoDraft) sendingDraft.current = true;
    setSubmitting(true);
    try {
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
      setParams({ intake: created.token });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (failure) {
      const sentLengths = Object.fromEntries(
        Object.keys(FIELD_LIMITS).map((f) => [f, String(form[f as keyof PilotForm] ?? '').trim().length]),
      );
      const problem = submitProblem(failure, sentLengths);
      if (Object.keys(problem.fields).length > 0) setErrors((p) => ({ ...p, ...problem.fields }));
      setServerError(problem.message);
    } finally {
      sendingDraft.current = false;
      setSubmitting(false);
    }
  };

  const err = (name: string, id: string): React.ReactElement | null =>
    errors[name] ? (
      <p className="cbv2-field5__err" id={id}>
        {errors[name]}
      </p>
    ) : null;

  const field = (
    name: keyof PilotForm,
    id: string,
    label: React.ReactNode,
    extra: React.InputHTMLAttributes<HTMLInputElement> = {},
  ): React.ReactElement => (
    <div className="cbv2-field5">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        name={name}
        value={String(form[name])}
        onChange={change}
        aria-invalid={Boolean(errors[name])}
        aria-describedby={errors[name] ? `${id}-err` : undefined}
        {...extra}
      />
      {err(name, `${id}-err`)}
    </div>
  );

  if (token) {
    return (
      <>
        <SeoV2 title="Plan your demo pilot" description="Your AI interview, our research and your meeting with Business Development, planned in one visit." />
        <section className="cbv2-prhero5 cbv2-dp5" aria-labelledby="cbv2-dp-done">
          <div className="cbv2-wrap">
            <p className="cbv2-k5">Thank you. Two minutes to plan the rest</p>
            <h1 id="cbv2-dp-done">Plan your AI interview and your meeting with Business Development.</h1>
            <p className="cbv2-lede">
              A 10-minute AI interview tells us how your process works. We research your company,
              your industry and where AI fits, then meet you with pilot options ranked by what each
              could return.
            </p>
            <DemoPilotIntake token={token} phone={form.phone.trim() || undefined} />
          </div>
        </section>
      </>
    );
  }

  if (mode.kind === 'sent') {
    return (
      <section className="cbv2-prhero5 cbv2-dp5" aria-labelledby="cbv2-dp-sent">
        <div className="cbv2-wrap">
          <h1 id="cbv2-dp-sent">{SENT_TITLE}</h1>
          <p className="cbv2-lede">
            We have your answers. Your AI project page shows what happens next. <Link to="/ai-project">Go to your AI project</Link>
          </p>
        </div>
      </section>
    );
  }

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

      <section className="cbv2-prhero5 cbv2-dp5" aria-labelledby="cbv2-dp-title">
        <div className="cbv2-wrap">
          <p className="cbv2-crumb5">
            <Link to="/">Home</Link> / Book a demo pilot
          </p>
          <div className="cbv2-dp5__g">
            <div>
              <h1 id="cbv2-dp-title">See AI run on one of your processes.</h1>
              <p className="cbv2-lede">
                Tell us about one process and two numbers. Then talk to our AI for 10 minutes, so our
                first meeting starts with your pilot options.
              </p>
              <SampleBuild onOpen={(which) => trackEvent(DEMO_PILOT_EVENTS.sample, funnelProps(getUTMParams(), { which }))} />
              <h2 id="cbv2-dp-next" className="cbv2-sr-only">
                What happens after you send this
              </h2>
              <ol className="cbv2-next5" aria-labelledby="cbv2-dp-next">
                {WHAT_HAPPENS.map((s) => (
                  <li key={s.n}>
                    <b aria-hidden="true">{s.n}</b>
                    <p>
                      <strong>{s.title}</strong>
                      <span>{s.body}</span>
                    </p>
                  </li>
                ))}
              </ol>
            </div>

            <form className="cbv2-fcard5" onSubmit={submit} noValidate aria-labelledby="cbv2-dp-form">
              <h2 id="cbv2-dp-form" className="cbv2-sr-only">
                Book a demo pilot
              </h2>
              {mode.kind === 'public' && mode.notice ? (
                <p className="cbv2-fcard5__note" role="status">
                  {mode.notice}
                </p>
              ) : null}
              {/* W50: the process first, while they are interested; contact details last
                  (email and phone are the most-abandoned fields on a form, so they come once the
                  visitor has already invested in the answer). */}
              <p className="cbv2-dpx-part">Part 1 of 2 · Your process</p>

              {/* R23 Phase 5: an answer is required and the stored value is the plan key.
                  "Not sure yet" is a real answer, so requiring one asks for a click, not a
                  commitment. `aria-describedby` points at the error only when there is one,
                  because a dangling reference is read out as nothing by some screen readers
                  and as the whole form by others. */}
              <fieldset
                className="cbv2-field5 cbv2-field5--set"
                aria-invalid={Boolean(errors.service)}
                aria-describedby={errors.service ? 'dp-service-err' : undefined}
              >
                <legend>Which service are you considering?</legend>
                <div className="cbv2-chips5">
                  {SERVICE_CHOICES.map((choice) => {
                    const id = `dp-service-${choice.value.replace(/[^a-z]+/g, '-')}`;
                    return (
                      <label key={choice.value} htmlFor={id}>
                        <input
                          type="radio"
                          id={id}
                          name="service"
                          value={choice.value}
                          checked={form.service === choice.value}
                          onChange={change}
                        />
                        {choice.label}
                      </label>
                    );
                  })}
                </div>
                {err('service', 'dp-service-err')}
              </fieldset>

              <div className="cbv2-fgrid5">
                <div className="cbv2-field5">
                  <label htmlFor="dp-dept">Department</label>
                  <select id="dp-dept" name="department" value={form.department} onChange={change}>
                    <option value="">Choose one</option>
                    {DEPARTMENTS.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="cbv2-field5">
                  <label htmlFor="dp-start">When do you want to start?</label>
                  <select id="dp-start" name="startTiming" value={form.startTiming} onChange={change}>
                    <option value="">Choose one</option>
                    {START_TIMINGS.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* SC9.4: the draft has no place for the two optional extras, so a signed-in draft does not ask them. */}
              {mode.kind === 'draft' ? null : <div className="cbv2-field5">
                <label htmlFor="dp-growth">
                  How would you like to grow after the pilot? <small>optional</small>
                </label>
                <select id="dp-growth" name="growthPreference" value={form.growthPreference} onChange={change}>
                  <option value="">Choose one</option>
                  {GROWTH_CHOICES.map((g) => (
                    <option key={g.value} value={g.value}>
                      {g.label}
                    </option>
                  ))}
                </select>
              </div>}

              <div className="cbv2-field5">
                <label htmlFor="dp-process">The process you would start with</label>
                <textarea
                  id="dp-process"
                  name="process"
                  rows={4}
                  placeholder="What happens today, who does it, and where it hurts."
                  value={form.process}
                  onChange={change}
                  aria-invalid={Boolean(errors.process)}
                  aria-describedby={`dp-process-count${errors.process ? ' dp-process-err' : ''}`}
                />
                <ProcessCount length={form.process.trim().length} />
                {err('process', 'dp-process-err')}
              </div>

              {/* The two figures: what the process costs today (people and hours, so we can show
                  it back as hours a year), and what AI has to return. */}
              <fieldset className="cbv2-figs5">
                <legend className="cbv2-fig5">
                  <span className="cbv2-k5">The two figures</span>
                </legend>
                <p className="cbv2-fig5__p">They are how we pick the pilot, and how you will judge it. Rough is fine.</p>
                <div className="cbv2-fgrid5">
                  {field('peopleCount', 'dp-people', 'People who do this today', { inputMode: 'numeric', placeholder: 'e.g. 4' })}
                  {field('hoursPerWeek', 'dp-hours', <>Hours a week <small>in total</small></>, {
                    inputMode: 'decimal',
                    placeholder: 'e.g. 20',
                  })}
                </div>
                {field('requiredReturn', 'dp-return', 'What AI needs to return', { placeholder: 'e.g. hours back, faster close' })}
              </fieldset>

              {field('otherDeciders', 'dp-deciders', <>Who else decides? <small>optional</small></>, {
                placeholder: 'e.g. our CFO and IT lead',
              })}

              <p className="cbv2-dpx-part cbv2-dpx-part--two">Part 2 of 2 · How we reach you</p>
              <div className="cbv2-fgrid5">
                {field('fullName', 'dp-name', 'Your name', { autoComplete: 'name' })}
                {field('email', 'dp-email', 'Work email', { type: 'email', autoComplete: 'email', readOnly: mode.kind === 'draft' })}
              </div>
              <div className="cbv2-fgrid5">
                {field('company', 'dp-company', 'Company', { autoComplete: 'organization' })}
                {field('role', 'dp-role', 'Your role', { autoComplete: 'organization-title' })}
              </div>
              <div className="cbv2-fgrid5">
                {field('website', 'dp-website', <>Company website <small>optional</small></>, {
                  autoComplete: 'url',
                  placeholder: 'e.g. acme.com',
                })}
                {field('phone', 'dp-phone', 'Mobile number', {
                  type: 'tel',
                  inputMode: 'tel',
                  autoComplete: 'tel',
                  required: true,
                })}
              </div>
              {/* PH1: always shown beside the phone, unticked, never required. It is also the
                  grant the AI interview call rests on: no tick, no "Call me now". */}
              <div className="cbv2-consent5">
                <input
                  type="checkbox"
                  id="dp-phone-consent"
                  name="callConsent"
                  checked={form.callConsent}
                  onChange={change}
                />
                <label htmlFor="dp-phone-consent">{PHONE_CONSENT_TEXT}</label>
              </div>

              {mode.kind === 'draft' ? null : <HeardFromField value={form.heardFrom} onChange={change} />}
              <div className="cbv2-consent5">
                <input
                  type="checkbox"
                  id="dp-consent"
                  name="consentContact"
                  checked={form.consentContact}
                  onChange={change}
                  aria-invalid={Boolean(errors.consentContact)}
                  aria-describedby={errors.consentContact ? 'dp-consent-err' : undefined}
                />
                <label htmlFor="dp-consent">I agree that Colaberry may contact me about this request.</label>
                {err('consentContact', 'dp-consent-err')}
              </div>

              {serverError ? (
                <p className="cbv2-field5__err" role="alert">
                  {serverError}
                </p>
              ) : null}

              <PrivacyNote />

              <button className="cbv2-btn cbv2-btn--primary cbv2-fcard5__go" type="submit" disabled={submitting}>
                {submitting ? 'Sending…' : 'Book my demo pilot'}
                {submitting ? null : <Icon name="arrowRight" size={16} />}
              </button>

              <p className="cbv2-fcard5__note">
                Prefer email? <a href="mailto:info@colaberry.com">info@colaberry.com</a>
              </p>
            </form>
          </div>
        </div>
      </section>
    </>
  );
}

export default DemoPilotV2;
