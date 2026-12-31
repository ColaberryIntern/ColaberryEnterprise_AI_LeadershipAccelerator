import React, { useCallback, useEffect, useRef, useState } from 'react';
import { fetchPackForCard, statusOf, type PackResponse } from '../../services/solutionPackApi';
import PackDemo from '../../pages/solutions/PackDemo';
import '../../pages/solutions/solutionPack.css';

/**
 * SP2.1: a Solution Pack's demo opened inside the card (/ali), the same PackDemo the /solutions page uses.
 *
 * Session decision: the pack is read with the card's own visit id, so the server resumes the card's session instead of
 * opening a second one; the demo's pack_demo_started then counts on the card's source. The id the server answers with
 * is the one the demo uses (it is the card's, unless that visit expired and a fallback opened on the card's code).
 * A draft or unknown pack answers 404 here ("not available"), the same as the public page. A late reply for a pack the
 * visitor already left is dropped.
 */
type Load = 'loading' | 'ready' | 'notfound' | 'error';

interface Props { slug: string; code: string | null; cardSessionId: string; onBack: () => void }

export default function CardPackDemo({ slug, code, cardSessionId, onBack }: Props): React.ReactElement {
  const [load, setLoad] = useState<Load>('loading');
  const [data, setData] = useState<PackResponse | null>(null);
  const reading = useRef(0);

  const read = useCallback(async () => {
    const mine = ++reading.current;
    setLoad('loading');
    try {
      const res = await fetchPackForCard(slug, code, cardSessionId);
      if (mine === reading.current) { setData(res); setLoad('ready'); }
    } catch (err) {
      if (mine === reading.current) setLoad(statusOf(err) === 404 ? 'notfound' : 'error');
    }
  }, [slug, code, cardSessionId]);
  useEffect(() => { void read(); return () => { reading.current += 1; }; }, [read]);

  const pack = data?.pack ?? null;
  return (
    <section className="ac-main" aria-label="Solution Pack demo" aria-busy={load === 'loading'}>
      <button type="button" className="ac-back" onClick={onBack}><i className="ri-arrow-left-line" aria-hidden="true" />Back</button>
      {load === 'loading' && <p className="ac-pack-note" role="status">Loading the demo...</p>}
      {load === 'notfound' && <p className="ac-error" role="alert">This demo is not available right now.</p>}
      {load === 'error' && (
        <>
          <p className="ac-error" role="alert">The demo did not load.</p>
          <button type="button" className="ac-btn" onClick={() => { void read(); }}>Try again</button>
        </>
      )}
      {load === 'ready' && data && pack && (
        <div className="ac-pack-panel">
          <header className="sp-head">
            <span className="sp-kicker">{pack.names.card_tag}</span>
            <h2>{pack.flyer.headline}</h2>
            <p className="sp-promise">{pack.names.promise}</p>
          </header>
          <section className="sp-how" aria-label="How it works">
            <ol>{pack.flyer.steps.map((s) => <li key={s}>{s}</li>)}</ol>
          </section>
          <PackDemo slug={slug} sessionId={data.session_id} pack={pack} />
          <section className="sp-get" aria-label="What you get">
            <h3>What you get</h3>
            <ul>{pack.flyer.what_you_get.map((w) => <li key={w}>{w}</li>)}</ul>
            {pack.flyer.price_line && <p className="sp-price">{pack.flyer.price_line}</p>}
            {pack.flyer.fine_print && <p className="sp-fine">{pack.flyer.fine_print}</p>}
          </section>
        </div>
      )}
    </section>
  );
}
