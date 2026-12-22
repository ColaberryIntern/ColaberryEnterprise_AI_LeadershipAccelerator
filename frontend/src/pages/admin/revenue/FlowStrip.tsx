import React from 'react';
import { Link } from 'react-router-dom';
import { FLOW_BOXES, type FlowKey, type RevenueScreen, type RevenueScreenId, screenById, screenHref } from './screens';
import { LOADING_TEXT, UNAVAILABLE_TEXT, boxIsReturned, boxText, type BoxText } from './flowBoxes';
import type { SummaryState } from './revenueSummary';

/**
 * RV2.2: the flow strip under the section bar on every Revenue screen, first visit to cash
 * (design #flow). Each box links to its section and the open section's box is highlighted.
 *
 * Which boxes render:
 *  - the viewer must be able to reach the box's section (the same `reachable` rule as the bar);
 *  - once the summary has loaded, the endpoint must also have returned one of the box's fields,
 *    so a box never stands empty for a number the viewer's sections do not cover.
 * The whole strip is absent when the summary is off (a login the endpoint refuses) or denied.
 */
interface Props {
  state: SummaryState;
  activeId: RevenueScreenId | null;
  held: readonly string[];
  reachable: (s: RevenueScreen) => boolean;
}

export default function FlowStrip({ state, activeId, held, reachable }: Props): React.ReactElement | null {
  if (state.status === 'off' || state.status === 'denied') return null;
  const boxes = FLOW_BOXES.filter((b) => reachable(screenById(b.screen)) && (state.status !== 'ready' || boxIsReturned(b.key, state.data)));
  if (boxes.length === 0) return null;

  const textFor = (key: FlowKey): BoxText => {
    if (state.status === 'ready') return boxText(key, state.data);
    return state.status === 'loading' ? LOADING_TEXT : UNAVAILABLE_TEXT;
  };

  return (
    <nav className="rev-flow mb-3" aria-label="Revenue flow, first visit to cash" aria-busy={state.status === 'loading'} data-testid="rev-flow">
      {boxes.map((b) => {
        const t = textFor(b.key);
        const on = activeId === b.screen;
        return (
          <Link
            key={b.key}
            to={screenHref(b.screen, held)}
            className={`rev-flow-box${on ? ' on' : ''}`}
            aria-current={on ? 'page' : undefined}
            title={t.hint}
            data-testid={`rev-flow-${b.key}`}
          >
            <span className="rev-flow-k">{b.label}</span>
            <span className="rev-flow-v">{t.value}</span>
            <span className="rev-flow-s">{t.sub}</span>
          </Link>
        );
      })}
    </nav>
  );
}
