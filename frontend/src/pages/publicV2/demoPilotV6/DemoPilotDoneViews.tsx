import React from 'react';
import { Link } from 'react-router-dom';
import SeoV2 from '../../../components/publicV2/SeoV2';
import DemoPilotIntake from '../DemoPilotIntake';
import { SENT_TITLE } from '../demoPilotDraft';

/**
 * What /demo-pilot shows once the form is sent. Moved out of DemoPilotV2 unchanged (WS2.7 ports
 * the form, not these): the intake step (`?intake=`, W28) and the signed-in "already sent" view
 * (SC9.4). Both keep the V2 markup and its styles. /demo-pilot is now a v6 route, so <html> can be
 * dark; `data-theme="light"` plus `dp6-light-island` (demoPilotV6.css) keep these V2 bodies exactly as
 * they are in light (ws27-island.js: 0% difference at 1440). They are ported with the intake, not here.
 */

export function IntakeStepView({ token, phone }: { token: string; phone?: string }): React.ReactElement {
  return (
    <>
      <SeoV2 title="Plan your demo pilot" description="Your AI interview, our research and your meeting with Business Development, planned in one visit." />
      <section className="cbv2-prhero5 cbv2-dp5 dp6-light-island" data-theme="light" aria-labelledby="cbv2-dp-done">
        <div className="cbv2-wrap">
          <p className="cbv2-k5">Thank you. Two minutes to plan the rest</p>
          <h1 id="cbv2-dp-done">Plan your AI interview and your meeting with Business Development.</h1>
          <p className="cbv2-lede">
            A 10-minute AI interview tells us how your process works. We research your company,
            your industry and where AI fits, then meet you with pilot options ranked by what each
            could return.
          </p>
          <DemoPilotIntake token={token} phone={phone} />
        </div>
      </section>
    </>
  );
}

export function DraftSentView(): React.ReactElement {
  return (
    <section className="cbv2-prhero5 cbv2-dp5 dp6-light-island" data-theme="light" aria-labelledby="cbv2-dp-sent">
      <div className="cbv2-wrap">
        <h1 id="cbv2-dp-sent">{SENT_TITLE}</h1>
        <p className="cbv2-lede">
          We have your answers. Your AI project page shows what happens next. <Link to="/ai-project">Go to your AI project</Link>
        </p>
      </div>
    </section>
  );
}
