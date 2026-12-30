import React, { useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { getFlyers, statusOf, type FlyerItem, type FlyerSheet } from '../../../services/solutionPackApi';
import './solutionPackFlyer.css';

/**
 * Printable flyers (SP1.4): /admin/card-performance/packs/:slug/flyer?codes=INS01,INS02. One 5.5 x 8.5 in half page per
 * code, two to a US letter sheet (@page letter, landscape halves side by side). Each flyer carries the pack's kicker,
 * headline, three steps, what you get, the price line (data, may be empty), Ali's photo or initials and name, the
 * code's area line, and a large QR to /solutions/<slug>?s=<code>. Outside AdminLayout so the print has no chrome.
 */
export function pairs<T>(items: readonly T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += 2) out.push(items.slice(i, i + 2));
  return out;
}

export function Flyer({ sheet, item }: { sheet: FlyerSheet; item: FlyerItem }) {
  const f = sheet.pack.flyer;
  const { identity } = sheet;
  return (
    <article className="spf-flyer" data-code={item.code}>
      <p className="spf-kicker">{f.kicker}</p>
      <h1 className="spf-headline">{f.headline}</h1>
      <ol className="spf-steps">{f.steps.map((s) => <li key={s}>{s}</li>)}</ol>
      <ul className="spf-get">{f.what_you_get.map((w) => <li key={w}>{w}</li>)}</ul>
      {f.price_line && <p className="spf-price">{f.price_line}</p>}
      <div className="spf-qr">
        <img src={item.qr_data_uri} alt={`QR code to ${item.url}`} />
        <p className="spf-cta">{f.qr_cta}</p>
      </div>
      <footer className="spf-foot">
        <span className="spf-who">
          {identity.portrait_url ? <img className="spf-photo" src={identity.portrait_url} alt="" /> : <span className="spf-initials" aria-hidden="true">{identity.initials}</span>}
          <b>{identity.name}</b>
        </span>
        {item.area && <span className="spf-area">{item.area}</span>}
        <span className="spf-footer">{f.footer}</span>
        {f.fine_print && <span className="spf-fine">{f.fine_print}</span>}
        <span className="spf-code">{item.code.toUpperCase()}</span>
      </footer>
    </article>
  );
}

export default function SolutionPackFlyerPage() {
  const { slug = '' } = useParams();
  const [params] = useSearchParams();
  const codes = params.get('codes');
  const [sheet, setSheet] = useState<FlyerSheet | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getFlyers(slug, codes)
      .then(setSheet)
      .catch((err) => setError(statusOf(err) === 404 ? 'No pack with that slug.' : statusOf(err) === 403 ? 'Your account does not have access.' : 'Could not load the flyers.'));
  }, [slug, codes]);

  if (error) return <main className="spf-screen"><p role="alert">{error}</p></main>;
  if (!sheet) return <main className="spf-screen"><p role="status">Loading...</p></main>;
  return (
    <main className="spf-root">
      <div className="spf-screen spf-noprint">
        <p><b>{sheet.flyers.length}</b> flyer(s), two per letter page. {sheet.pack.status !== 'live' && <span className="spf-warn">This pack is a draft: the QR codes will show "not available" until it is live.</span>}</p>
        {sheet.unknown_codes.length > 0 && <p className="spf-warn">Not codes of this pack: {sheet.unknown_codes.join(', ')}</p>}
        <button type="button" className="btn btn-primary btn-sm" onClick={() => window.print()} disabled={!sheet.flyers.length}>Print</button>
      </div>
      {pairs(sheet.flyers).map((pair) => (
        <section className="spf-sheet" key={pair.map((p) => p.code).join('-')}>
          {pair.map((item) => <Flyer key={item.code} sheet={sheet} item={item} />)}
        </section>
      ))}
    </main>
  );
}
