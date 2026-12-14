import React from 'react';
import './twoWaysToGrow.css';

/**
 * TwoWaysToGrow: "Everyone starts with a pilot. How you grow after that is up to you."
 *
 * Added 2026-12-13 from prototype v3, which Ali approved. It states the self-funding
 * model WITHOUT making it the only route. His words: mention "taking the ROI and using
 * that for the next build", "but not to where we are forcing them to go this route",
 * and "I don't want to stop a company that already has a budget from moving forward".
 * So both routes get equal weight, and both start with the pilot.
 *
 * No figures, no promised result, no timeframe. Emoji are decorative (aria-hidden).
 */

interface Way {
  readonly key: 'fund' | 'budget';
  readonly icon: string;
  readonly fit: string;
  readonly title: string;
  readonly body: string;
  readonly steps: readonly (readonly [string, string])[];
}

export const WAYS: readonly Way[] = [
  {
    key: 'fund',
    icon: '🌱',
    fit: 'Good fit if cash is tight',
    title: 'Let each win fund the next',
    body:
      'We measure what each workflow returns. You can set aside part of that value for the ' +
      'next build, so AI pays for more of its own growth.',
    steps: [
      ['🧪', 'Pilot'],
      ['📈', 'Value measured'],
      ['💰', 'Part reinvested'],
      ['🔁', 'Next workflow'],
    ],
  },
  {
    key: 'budget',
    icon: '🚀',
    fit: 'Good fit if you have a budget',
    title: 'Go bigger right away',
    body:
      'Like how we work after the pilot? Start a larger partnership straight away: a full ' +
      'system, an application, or a whole department. You don’t have to wait for the numbers.',
    steps: [
      ['🧪', 'Pilot'],
      ['🤝', 'Partnership'],
      ['🏗️', 'System or application'],
      ['🏢', 'Department'],
    ],
  },
];

export default function TwoWaysToGrow(): React.ReactElement {
  return (
    <section className="cbv2-rv cbv2-section cbv2-ways" aria-labelledby="cbv2-ways-title">
      <div className="cbv2-wrap">
        <p className="cbv2-eyebrow">Two ways to grow</p>
        <h2 id="cbv2-ways-title" className="cbv2-h2">
          Everyone starts with a pilot.{' '}
          <span className="cbv2-it">How you grow after that is up to you.</span>
        </h2>
        <div className="cbv2-ways__grid">
          {WAYS.map((w) => (
            <article className={`cbv2-way cbv2-way--${w.key}`} key={w.key}>
              <span className="cbv2-way__icon" aria-hidden="true">{w.icon}</span>
              <p className="cbv2-way__fit">{w.fit}</p>
              <h3 className="cbv2-way__h">{w.title}</h3>
              <p className="cbv2-way__body">{w.body}</p>
              <ol className="cbv2-way__steps" aria-label={`${w.title}, step by step`}>
                {w.steps.map(([icon, label]) => (
                  <li key={label}>
                    <span aria-hidden="true">{icon}</span> {label}
                  </li>
                ))}
              </ol>
            </article>
          ))}
        </div>
        <p className="cbv2-ways__both">
          Either way, <b>we measure the value of everything we build</b>, so you always know what
          AI is returning.
        </p>
      </div>
    </section>
  );
}
