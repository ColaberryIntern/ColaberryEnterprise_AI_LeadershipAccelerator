import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { BlueprintInputs, SelectedOpportunity } from '../../services/aliCardApi';
import { DURATION, GAP_MS, nodeStatus, resultLine, runNodes } from '../../pages/ali/workforceRun';
import { useTap } from './cardTaps';

/**
 * SC4.3: "Meet your AI workforce" and "Watch them work". One tap plays the eight nodes. The run stops at each "Your
 * decision" and nothing moves until the visitor taps Approve (focus moves to that button, so a keyboard user can press
 * Enter). Finished AI nodes turn green; decisions stay amber with a dashed square until approved. Each state is also
 * written out ("Waiting for you", "Approved by you"), so color is never the only signal. Reduced motion: the CSS drops
 * every animation and the same steps still run to the end. When the run finishes, onDone lets the hero recount.
 * State classes are ac-run-idle / ac-run-active / ac-run-done: a bare "ac-done" is the Exchange thank-you box's style
 * and would paint every finished node as a green card with an invisible icon.
 */
interface Props {
  opportunity: Pick<SelectedOpportunity, 'incoming' | 'ai_roles' | 'ai_verbs' | 'outputs' | 'human_gates' | 'unit'>;
  inputs: BlueprintInputs;
  onDone: () => void;
}

export default function WorkforceRun({ opportunity, inputs, onDone }: Props): React.ReactElement {
  const tap = useTap();
  const nodes = useMemo(() => runNodes(opportunity, inputs), [opportunity, inputs]);
  const [step, setStep] = useState(-1);
  const approveRef = useRef<HTMLButtonElement>(null);
  const finished = step >= nodes.length;
  const running = step >= 0 && !finished;
  const current = running ? nodes[step] : null;

  // Keyed on the step and its kind, not the node object: moving a slider mid-run must not restart a step's clock.
  const kind = current?.kind ?? null;
  useEffect(() => {
    if (!kind) return undefined;
    if (kind === 'hu') { approveRef.current?.focus(); return undefined; }
    const t = window.setTimeout(() => setStep((s) => s + 1), DURATION[kind] + GAP_MS);
    return () => window.clearTimeout(t);
  }, [kind, step]);

  const doneFired = useRef(false);
  useEffect(() => {
    if (finished && !doneFired.current) { doneFired.current = true; onDone(); }
  }, [finished, onDone]);

  const start = (): void => { tap('watch_run'); doneFired.current = false; setStep(0); };
  const r = resultLine(inputs);
  return (
    <section aria-label="Meet your AI workforce">
      <div className="ac-wf-head">
        <h2 className="ac-h">Meet your AI workforce</h2>
        <button type="button" className="ac-watch" onClick={start} disabled={running}>
          <i className={finished ? 'ri-restart-line' : 'ri-play-fill'} aria-hidden="true" />
          {running ? 'Working' : finished ? 'Watch again' : 'Watch them work'}
        </button>
      </div>
      <ol className="ac-pl" aria-live="polite">
        {nodes.map((n, i) => {
          const s = nodeStatus(n, i, step);
          return (
            <li key={`${n.kind}:${i}`} className={`ac-node ac-node-${n.kind} ac-run-${s.state}`} data-state={s.state}>
              <span className="ac-nd" aria-hidden="true"><i className={n.icon} /></span>
              <div>
                <span className="ac-who">{n.who}</span>
                <b>{n.name}</b>
                <span className="ac-st">{s.text}</span>
                {n.kind === 'hu' && s.state === 'active' && (
                  <button ref={approveRef} type="button" className="ac-approve" onClick={() => { tap('run_approve'); setStep(i + 1); }}>
                    <i className="ri-check-line" aria-hidden="true" />Approve
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      {finished && (
        <p className="ac-runres" role="status">
          That was one of {r.perWeek} this week. Today each takes <strong>{r.today} min</strong> of staff time. With this team it
          takes about <strong>{r.after} min</strong>, spent on the two decisions that matter.
        </p>
      )}
    </section>
  );
}
