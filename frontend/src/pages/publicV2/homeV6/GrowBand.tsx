import React from 'react';
import { Ic } from '../../../components/publicV2/chrome/chromeParts';
import { css, ICON_BOX } from './homeV6Css';

/**
 * "Two ways to grow" (kit src/pages/index.html, `.lp-deep`): the two routes after the pilot, each
 * with a drawn step chart. The charts are shapes, not data: no axis values, and the band says so
 * with its "Illustration" badge ("The shape of each route, not a forecast."). The motion layer
 * draws each line, then its dots and area (showcaseSections.ts details()); without motion the
 * finished chart is the still.
 */

const S = {
  section: css('background-color: var(--chart-seq-1); color: var(--fg)'),
  head: css('display: flex; flex-wrap: wrap; gap: var(--space-6) var(--space-16); justify-content: space-between; align-items: flex-end; margin-bottom: var(--space-12)'),
  headText: css('flex: 999 1 520px; min-width: 0; max-width: 780px'),
  title: css('margin: 0'),
  accent: css('color: var(--accent)'),
  lead: css('flex: 1 1 280px; max-width: 360px'),
  grid: css('display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 300px), 1fr)); gap: var(--space-6)'),
  card: css('background: var(--bg); box-shadow: none; padding: var(--space-8); display: flex; flex-direction: column; gap: var(--space-3)'),
  cardTop: css('display: flex; align-items: center; gap: var(--space-3)'),
  cardH: css('margin: var(--space-3) 0 0; font-size: 31px; letter-spacing: -0.015em'),
  cardText: css('margin: 0; color: var(--fg-muted); flex: 1'),
};

interface Route {
  icon: string; badge: string; title: string; text: string;
  area: string; line: string; dots: readonly [number, number][]; axis: readonly string[];
}

/* Aleem's two charts, point for point. The last dot is "now"; the short stroke after it, "more". */
const ROUTES: readonly Route[] = [
  {
    icon: 'i-cycle', badge: 'Good fit if cash is tight', title: 'Let each win fund the next',
    text: 'We measure what each workflow returns. You can set aside part of that value for the next build, so AI pays for more of its own growth.',
    area: 'M6 78H106V60H206V42H306V22H372V90H6Z', line: 'M6 78H106V60H206V42H306V22H372',
    dots: [[6, 78], [106, 60], [206, 42], [306, 22]], axis: ['Pilot', 'Value measured', 'Part reinvested', 'Next workflow'],
  },
  {
    icon: 'i-up', badge: 'Good fit if you have a budget', title: 'Go bigger right away',
    text: 'Like how we work after the pilot? Start a larger partnership straight away: a full system, an application, or a whole department. You don’t have to wait for the numbers.',
    area: 'M6 78H106V22H372V90H6Z', line: 'M6 78H106V22H372',
    dots: [[6, 78], [106, 22], [206, 22], [306, 22]], axis: ['Pilot', 'Partnership', 'System or application', 'Department'],
  },
];

function RouteChart({ route }: { readonly route: Route }): React.ReactElement {
  const last = route.dots.length - 1;
  return (
    <div className="lp-grow">
      <svg className="lp-chart" viewBox="0 0 400 96" aria-hidden="true" focusable="false">
        <path className="c-area" d={route.area} />
        <path className="c-base" d="M0 90H400" />
        <path className="c-line" pathLength={1000} d={route.line} />
        {route.dots.map(([cx, cy], i) => (
          <circle className={i === last ? 'c-dot c-dot--now' : 'c-dot'} cx={cx} cy={cy} r={5} key={`${cx}-${cy}`} />
        ))}
        <path className="c-line c-more" d="M372 22H394" />
      </svg>
      <ol className="lp-axis" aria-label={`${route.title}, step by step`}>
        {route.axis.map((a) => <li key={a}>{a}</li>)}
      </ol>
    </div>
  );
}

export default function GrowBand(): React.ReactElement {
  return (
    <section className="b-section lp-sec lp-deep" data-theme="dark" aria-labelledby="g-t" style={S.section}>
      <div className="b-section__inner">
        <div style={S.head}>
          <div style={S.headText}>
            <p className="b-eyebrow">Two ways to grow</p>
            <h2 className="b-section__title" id="g-t" style={S.title}>Everyone starts with a pilot. <span style={S.accent}>How you grow after that is up to you.</span></h2>
          </div>
          <p className="b-section__lead" style={S.lead}>Either way, we measure the value of everything we build, so you always know what AI is returning.</p>
        </div>
        <div style={S.grid}>
          {ROUTES.map((r) => (
            <article className="b-card lp-lift" style={S.card} key={r.title}>
              <div style={S.cardTop}>
                <span className="b-feature__icon" style={ICON_BOX}><Ic name={r.icon} /></span>
                <span className="b-badge">{r.badge}</span>
              </div>
              <h3 style={S.cardH}>{r.title}</h3>
              <p style={S.cardText}>{r.text}</p>
              <RouteChart route={r} />
            </article>
          ))}
        </div>
        <p className="lp-note"><span className="b-badge">Illustration</span>The shape of each route, not a forecast.</p>
      </div>
    </section>
  );
}
