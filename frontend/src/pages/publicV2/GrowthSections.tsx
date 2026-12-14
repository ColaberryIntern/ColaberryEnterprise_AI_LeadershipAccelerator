import React from 'react';
import './growth.css';

/**
 * GrowthSections: the two How-it-works sections for the self-funding model
 * (Ali, 2026-12-13). Both keep the route optional: value CAN fund the next step,
 * a budget can too, and nobody has to wait for ROI to go bigger.
 */

export const FUND_STEPS: readonly { em: string; title: string; body: string; green?: boolean }[] = [
  { em: '🧪', title: 'Prove', body: 'A Pilot builds one workflow, with a value estimate you agree to first.' },
  {
    em: '📈',
    title: 'Measure',
    body: 'Once it runs, we compare what it returns with what we estimated.',
    green: true,
  },
  {
    em: '💰',
    title: 'Reinvest',
    body: 'You decide how much of that value goes toward the next build. Zero is fine.',
    green: true,
  },
  { em: '🔁', title: 'Expand', body: 'The next workflow starts, and the cycle repeats.' },
];

export function FundItself(): React.ReactElement {
  return (
    <section className="cbv2-section cbv2-ink5" aria-labelledby="cbv2-funditself-title">
      <div className="cbv2-wrap">
        <div className="cbv2-section__head">
          <p className="cbv2-eyebrow">Optional: let it fund itself</p>
          <h2 id="cbv2-funditself-title">
            Each win can help <span className="cbv2-it">pay for the next.</span>
          </h2>
        </div>
        <div className="cbv2-fund4">
          {FUND_STEPS.map((s) => (
            <article
              key={s.title}
              className={`cbv2-fund4__c${s.green ? ' cbv2-fund4__c--green' : ''}`}
            >
              <span className="cbv2-fund4__em" aria-hidden="true">{s.em}</span>
              <h3>{s.title}</h3>
              <p>{s.body}</p>
            </article>
          ))}
        </div>
        <p className="cbv2-fund4__pill">
          🚀 Have a budget already? You can go straight to a larger partnership after the pilot.
        </p>
      </div>
    </section>
  );
}

export const VALUE_KINDS: readonly {
  em: string;
  title: string;
  body: string;
  example: string;
  verdict: string;
  counts: boolean;
}[] = [
  {
    em: '💵',
    title: 'Hard savings',
    body: 'Money you stop spending: overtime, vendor fees, software you no longer need.',
    example: 'For example: fewer overtime hours to close the month.',
    verdict: 'Counts toward the next build.',
    counts: true,
  },
  {
    em: '📈',
    title: 'Added profit',
    body: 'New sales, after what it costs to deliver them.',
    example: 'For example: quotes that go out the same day and win more jobs.',
    verdict: 'Counts toward the next build.',
    counts: true,
  },
  {
    em: '⏱️',
    title: 'Hours freed up',
    body: 'Time your people get back. It counts once it turns into money.',
    example: 'For example: those hours now go to calls that bring in revenue.',
    verdict: 'Counts once it turns into money.',
    counts: false,
  },
];

export function ValueKinds(): React.ReactElement {
  return (
    <section className="cbv2-section cbv2-section--soft" aria-labelledby="cbv2-valuekinds-title">
      <div className="cbv2-wrap">
        <div className="cbv2-section__head">
          <p className="cbv2-eyebrow">How we count value</p>
          <h2 id="cbv2-valuekinds-title">
            Three kinds of value. <span className="cbv2-it">We keep them apart.</span>
          </h2>
          <p className="cbv2-lede">
            Saving your team 100 hours is not the same as having the money in the bank. We show
            which is which, so you always know what AI is really returning.
          </p>
        </div>
        <div className="cbv2-vk">
          {VALUE_KINDS.map((v) => (
            <article key={v.title} className="cbv2-vk__c">
              <span className="cbv2-vk__em" aria-hidden="true">{v.em}</span>
              <h3>{v.title}</h3>
              <p>{v.body}</p>
              <p className="cbv2-vk__ex">{v.example}</p>
              <p className={`cbv2-vk__verdict${v.counts ? '' : ' cbv2-vk__verdict--amber'}`}>
                {v.verdict}
              </p>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
