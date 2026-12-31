import React, { useCallback, useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { errorText, fetchPack, startDemo, statusOf, type PackResponse, type StartResponse, type TryItBody } from '../../services/solutionPackApi';
import CallMePanel from './CallMePanel';
import DemoChat from './DemoChat';
import TryItForm from './TryItForm';
import './solutionPack.css';

/**
 * /solutions/:slug, a Solution Pack's try-it page (SP1.2). The flyer's QR opens it with ?s=<code>, which attributes
 * the visit to that flyer's field source. Only a live pack is public; a draft is "not available" to everyone except a
 * signed-in admin, who sees it as a preview. A preview or a missing pack adds a robots noindex tag (best effort: the
 * API's X-Robots-Tag header is the authoritative control for crawlers that do not run JavaScript).
 */
type Load = 'loading' | 'ready' | 'notfound' | 'error';

function useNoindex(active: boolean): void {
  useEffect(() => {
    if (!active) return undefined;
    const tag = document.createElement('meta');
    tag.name = 'robots';
    tag.content = 'noindex, nofollow';
    document.head.appendChild(tag);
    return () => { document.head.removeChild(tag); };
  }, [active]);
}

export default function SolutionPackPage(): React.ReactElement {
  const { slug = '' } = useParams();
  const [params] = useSearchParams();
  const code = params.get('s');
  const [load, setLoad] = useState<Load>('loading');
  const [data, setData] = useState<PackResponse | null>(null);
  const [started, setStarted] = useState<StartResponse | null>(null);
  const [agency, setAgency] = useState('');
  const [busy, setBusy] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);

  const loadPack = useCallback(async () => {
    try {
      setData(await fetchPack(slug, code));
      setLoad('ready');
    } catch (err) {
      setLoad(statusOf(err) === 404 ? 'notfound' : 'error');
    }
  }, [slug, code]);
  useEffect(() => { void loadPack(); }, [loadPack]);
  useNoindex(load === 'notfound' || Boolean(data?.preview));
  useEffect(() => { if (data) document.title = data.pack.names.card_label; }, [data]);

  const begin = async (body: TryItBody) => {
    if (!data) return;
    setBusy(true);
    setStartError(null);
    try {
      setStarted(await startDemo(slug, data.session_id, body));
      setAgency(body.agency);
    } catch (err) {
      setStartError(errorText(err, 'The demo could not start. Try again.'));
    } finally {
      setBusy(false);
    }
  };

  if (load === 'loading') return <main className="sp-page"><p className="sp-note" role="status">Loading...</p></main>;
  if (load === 'notfound') return <main className="sp-page"><h1>This demo is not available.</h1><p className="sp-note">Check the link, or ask whoever shared it.</p></main>;
  if (load === 'error' || !data) {
    return <main className="sp-page"><h1>Something went wrong.</h1><button type="button" className="btn btn-primary" onClick={() => { setLoad('loading'); void loadPack(); }}>Try again</button></main>;
  }

  const { pack } = data;
  return (
    <main className="sp-page">
      {data.preview && <p className="sp-preview" role="note">Preview: this pack is a draft. Only signed-in admins can see it.</p>}
      <header className="sp-head">
        <span className="sp-kicker">{pack.names.card_tag}</span>
        <h1>{pack.flyer.headline}</h1>
        <p className="sp-promise">{pack.names.promise}</p>
      </header>
      <section className="sp-how" aria-label="How it works">
        <ol>{pack.flyer.steps.map((s) => <li key={s}>{s}</li>)}</ol>
      </section>
      {!started ? (
        <section aria-label="Set up your demo">
          <h2>Set it up for your agency</h2>
          <TryItForm pack={pack} busy={busy} error={startError} onSubmit={begin} />
        </section>
      ) : (
        <DemoChat slug={slug} sessionId={data.session_id} turnsMax={started.turns_max} siteStatus={started.site_status} agency={agency} />
      )}
      {started && pack.call_available && <CallMePanel slug={slug} sessionId={data.session_id} agency={agency} />}
      <section className="sp-get" aria-label="What you get">
        <h2>What you get</h2>
        <ul>{pack.flyer.what_you_get.map((w) => <li key={w}>{w}</li>)}</ul>
        {pack.flyer.price_line && <p className="sp-price">{pack.flyer.price_line}</p>}
        {pack.sample_phone && <p className="sp-phone">Or call our sample agency: <a href={`tel:${pack.sample_phone.replace(/[^0-9+]/g, '')}`}>{pack.sample_phone}</a></p>}
        {pack.flyer.fine_print && <p className="sp-fine">{pack.flyer.fine_print}</p>}
      </section>
    </main>
  );
}
