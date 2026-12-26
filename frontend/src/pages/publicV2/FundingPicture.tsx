import React, { useEffect, useRef, useState } from 'react';
import { simulate, MONTHS, BUILD_COST, type FundingMode } from './fundingModel';
import './growth.css';

/**
 * FundingPicture: "Watch one workflow pay for the next" on /pricing (Ali, 2026-12-13,
 * replacing the calculator he rejected). A 12-month stacked bar chart that plays,
 * with a toggle between funding the next build from value and from a budget.
 *
 * Illustrative units only, labeled "not a forecast", no dollars. Identity is never
 * color alone: a legend names each workflow and every bar segment carries a title
 * (hover tooltip). A visually hidden table carries the same numbers for screen readers.
 */
const COLORS = ['#2E6A86', '#4B9B2F', '#B7791F'];
const NAMES = ['🧾 Workflow 1', '⚙️ Workflow 2', '🎧 Workflow 3'];
const W = 640;
const H = 330;
const L = 36;
const B = 290;
const T = 16;
const MAX = 32;
const BW = 36;
const GAP = (W - L - MONTHS * BW) / MONTHS;
const STEP_MS = 700;

function FundingPicture(): React.ReactElement {
  const [mode, setMode] = useState<FundingMode>('self');
  const [upTo, setUpTo] = useState<number>(MONTHS);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const run = simulate(mode);

  const stop = (): void => {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
  };
  useEffect(() => stop, []);

  const pick = (m: FundingMode): void => {
    stop();
    setMode(m);
    setUpTo(MONTHS);
  };
  const play = (): void => {
    stop();
    setUpTo(1);
    timer.current = setInterval(() => {
      setUpTo((m) => {
        if (m + 1 >= MONTHS) stop();
        return Math.min(m + 1, MONTHS);
      });
    }, STEP_MS);
  };

  const cur = run.months[Math.min(upTo, MONTHS) - 1];
  const pct = Math.round(Math.min(100, (cur.fund / BUILD_COST) * 100));

  return (
    <section className="cbv2-section cbv2-section--soft" aria-labelledby="cbv2-fund-title">
      <div className="cbv2-wrap">
        <div className="cbv2-section__head">
          <p className="cbv2-eyebrow">Optional &middot; how one win can fund the next</p>
          <h2 id="cbv2-fund-title">
            Watch one workflow <span className="cbv2-it">pay for the next.</span>
          </h2>
          <p className="cbv2-lede">
            An illustration of the two ways to grow. Press play, then switch between them.
          </p>
        </div>

        <div className="cbv2-snow">
          <div className="cbv2-snow__ctl">
            <div className="cbv2-seg2" role="group" aria-label="How the next builds are funded">
              <button type="button" aria-pressed={mode === 'self'} onClick={() => pick('self')}>
                🌱 Fund as you go
              </button>
              <button
                type="button"
                aria-pressed={mode === 'budget'}
                onClick={() => pick('budget')}
              >
                🚀 Fund from a budget
              </button>
            </div>
            <button type="button" className="cbv2-btn cbv2-btn--line" onClick={play}>
              ▶ Play the year
            </button>
          </div>

          <div className="cbv2-snow__grid">
            <div>
              <p className="cbv2-snow__leg">
                {NAMES.map((n, k) => (
                  <span key={n}>
                    <i style={{ background: COLORS[k] }} />
                    {n}
                  </span>
                ))}
              </p>
              <svg
                className="cbv2-snow__svg"
                viewBox={`0 0 ${W} ${H}`}
                role="img"
                aria-label="Value returned each month, stacked by workflow"
              >
                {[0, 10, 20, 30].map((t) => {
                  const y = B - (t / MAX) * (B - T);
                  return (
                    <g key={t}>
                      <line x1={L} x2={W} y1={y} y2={y} stroke="#ECECEA" strokeWidth={1} />
                      <text x={L - 8} y={y + 4} fontSize={11} fill="#6B7280" textAnchor="end">
                        {t}
                      </text>
                    </g>
                  );
                })}
                {run.months.map((d, i) => {
                  const x = L + GAP / 2 + i * (BW + GAP);
                  const show = d.m <= upTo;
                  const top = d.v.reduce((acc, v, k) => (v > 0 ? k : acc), -1);
                  let y = B;
                  const segs = d.v.map((v, k) => {
                    if (!v) return null;
                    const h = (v / MAX) * (B - T);
                    y -= h;
                    return (
                      <rect
                        key={k}
                        x={x}
                        y={y + 1}
                        width={BW}
                        height={Math.max(h - 2, 0)}
                        rx={k === top ? 4 : 0}
                        fill={COLORS[k]}
                      >
                        <title>{`Month ${d.m} · ${NAMES[k]}: ${v} units of value`}</title>
                      </rect>
                    );
                  });
                  const starter = run.start.findIndex((s, k) => k > 0 && s === d.m);
                  return (
                    <g key={d.m}>
                      <g className="cbv2-snow__bar" style={{ opacity: show ? 1 : 0.12 }}>
                        {segs}
                        {show && starter > 0 && (
                          <text x={x + BW / 2} y={y - 8} fontSize={16} textAnchor="middle">
                            {starter === 1 ? '⚙️' : '🎧'}
                          </text>
                        )}
                      </g>
                      <text x={x + BW / 2} y={B + 18} fontSize={11} fill="#6B7280" textAnchor="middle">
                        M{d.m}
                      </text>
                    </g>
                  );
                })}
                <text x={L} y={H - 2} fontSize={11} fill="#6B7280">
                  Value returned per month (illustrative units)
                </text>
              </svg>
              <p className="cbv2-snow__fine">
                Illustration only, not a forecast. Bars show the value each workflow returns per
                month; the jar shows the share set aside for the next build.
              </p>
              <table className="cbv2-sr-only">
                <caption>Value returned per month by workflow (illustrative units)</caption>
                <thead>
                  <tr>
                    <th scope="col">Month</th>
                    {NAMES.map((n) => (
                      <th scope="col" key={n}>{n}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {run.months.map((d) => (
                    <tr key={d.m}>
                      <th scope="row">{d.m}</th>
                      {d.v.map((v, k) => (
                        <td key={k}>{v}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div>
              <div className="cbv2-jar">
                <p className="cbv2-jar__lbl">🫙 Next-build fund</p>
                <div className="cbv2-jar__body">
                  <div
                    className="cbv2-jar__fill"
                    style={{ width: `${mode === 'self' ? pct : 0}%` }}
                  />
                </div>
                <p className="cbv2-snow__fine" aria-live="polite">
                  {mode !== 'self'
                    ? 'Not used: the next builds are paid from your budget.'
                    : run.start[2] !== null && upTo >= (run.start[2] as number)
                      ? `Month ${Math.min(upTo, MONTHS)}: workflows 2 and 3 were both paid for from value. The jar keeps filling for whatever is next.`
                      : `Month ${Math.min(upTo, MONTHS)}: ${pct}% of the next build saved up.`}
                </p>
              </div>
              <ol className="cbv2-fundlog">
                {run.events
                  .filter((e) => e.m <= upTo)
                  .map((e) => (
                    <li key={`${e.m}-${e.text}`} className={e.big ? 'cbv2-fundlog__big' : undefined}>
                      <b>M{e.m}</b>
                      <span>{e.text}</span>
                    </li>
                  ))}
              </ol>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

export default FundingPicture;
