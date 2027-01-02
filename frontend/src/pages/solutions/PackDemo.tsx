import React, { useState } from 'react';
import { errorText, startDemo, type PublicPack, type StartResponse, type TryItBody } from '../../services/solutionPackApi';
import CallMePanel from './CallMePanel';
import DemoChat from './DemoChat';
import TryItForm from './TryItForm';

/**
 * The try-it form, then the live demo, for one pack on one Connect session (SP1.2, extracted for SP2.1). Shared by the
 * /solutions/:slug page and the demo the card (/ali) opens inside itself, so both show the same thing and record the
 * same pack_demo_started event on whichever session they pass in. "Call me now" (SP1.10) shows under the chat when the
 * pack has it switched on, so the card offers the same call the page does.
 */
export interface PackDemoProps { slug: string; sessionId: string; pack: PublicPack }

export default function PackDemo({ slug, sessionId, pack }: PackDemoProps): React.ReactElement {
  const [started, setStarted] = useState<StartResponse | null>(null);
  const [agency, setAgency] = useState('');
  const [busy, setBusy] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);

  const begin = async (body: TryItBody) => {
    setBusy(true);
    setStartError(null);
    try {
      setStarted(await startDemo(slug, sessionId, body));
      setAgency(body.agency);
    } catch (err) {
      setStartError(errorText(err, 'The demo could not start. Try again.'));
    } finally {
      setBusy(false);
    }
  };

  if (started) {
    return (
      <>
        <DemoChat slug={slug} sessionId={sessionId} turnsMax={started.turns_max} siteStatus={started.site_status} agency={agency} />
        {pack.call_available && <CallMePanel slug={slug} sessionId={sessionId} agency={agency} />}
      </>
    );
  }
  return (
    <section aria-label="Set up your demo">
      <h2>Set it up for your business</h2>
      <TryItForm pack={pack} busy={busy} error={startError} onSubmit={begin} />
    </section>
  );
}
