import React, { useCallback, useEffect, useState } from 'react';
import { SectionCard, StatusBadge } from '../shell';
import {
  getOutboundAutomation, mayaErrorMessage, type MayaAutomationControl,
} from '../../../services/mayaConsoleApi';

/**
 * Every control that governs whether a message reaches a real person, with its real state.
 *
 * Ali, 2026-12-04: *"I want to be able to setup the automation controls here where I can set the
 * score on a slider to where you don't need approval to send the emails. How far they are spaced
 * a part. The velocity of the queue... Add all the controlls I would need to trust the
 * automation."* Asked how to sequence it, he chose *"Earn it: evidence, then shadow, then live"*.
 *
 * ## WHY THE SLIDER IS HERE AND DOES NOTHING YET
 *
 * It is drawn, with its value, disabled, and with the sentence that says what would make it real.
 * That is a deliberate choice over two alternatives that are both worse:
 *
 *   **Leave it out entirely.** Then the panel does not answer the question Ali actually asked,
 *   which is what controls exist. "There is an auto-approve threshold and it is off" is
 *   information; silence is not.
 *
 *   **Draw it as working.** Then the first thing the panel teaches is that it lies, and every
 *   real control on it inherits that distrust. Worse, the threshold would be a number chosen
 *   blind: the confidence score has five human decisions behind it as of 2026-12-04, which
 *   predicts nothing. The shadow record that comes next is what turns it into a number worth
 *   setting.
 *
 * Nothing on this panel posts anything. There is no setter behind it to post to.
 */

function stateBadge(control: MayaAutomationControl): React.ReactElement {
  switch (control.state) {
    case 'enforced': return <StatusBadge label="enforced" tone="success" />;
    case 'on': return <StatusBadge label="on" tone="success" />;
    case 'off': return <StatusBadge label="off" tone="neutral" />;
    case 'not_built': return <StatusBadge label="not built yet" tone="warning" />;
    // Never drawn as "off". An unreadable setting is an unknown, and showing an unknown as off
    // would state as fact that a safety control is disengaged when nobody knows.
    case 'unreadable': return <StatusBadge label="could not read" tone="danger" />;
    default: return <StatusBadge label={control.state} tone="neutral" />;
  }
}

/** The one control that is drawn as an input, so its disabled state is visible rather than told. */
function ThresholdSlider({ control }: { control: MayaAutomationControl }): React.ReactElement {
  return (
    <div className="mt-2">
      <label className="form-label small fw-medium mb-1" htmlFor="maya-auto-approve-threshold">
        Send without approval above this confidence
      </label>
      <input
        id="maya-auto-approve-threshold"
        type="range"
        className="form-range"
        min={0}
        max={100}
        // Pinned at the top rather than at a plausible-looking middle: a slider sitting at 70
        // reads as a setting somebody chose, and nobody has chosen anything.
        value={100}
        disabled
        aria-describedby="maya-auto-approve-help"
        onChange={() => { /* there is nothing to set: no route accepts a threshold */ }}
      />
      <div id="maya-auto-approve-help" className="form-text">
        {control.blocked_until}
      </div>
    </div>
  );
}

export default function AutomationControlsPanel(): React.ReactElement {
  const [controls, setControls] = useState<MayaAutomationControl[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await getOutboundAutomation();
      setControls(res.controls);
      setError(null);
    } catch (e) {
      setError(mayaErrorMessage(e, 'Could not read the automation controls.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const unreadable = controls.filter((c) => c.state === 'unreadable');

  return (
    <SectionCard
      title="Automation controls"
      icon="settings-3-line"
      className="mt-4"
      collapsible
      defaultOpen={false}
      subtitle="Everything that decides whether a message reaches a real person, and what it is set to."
      actions={(
        <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => void load()} disabled={loading}>
          <i className="ri-refresh-line" aria-hidden="true" /> Refresh
        </button>
      )}
    >
      {error && <div className="alert alert-danger" role="alert">{error}</div>}
      {loading && <p className="text-muted mb-0">Reading the controls...</p>}

      {!loading && controls.length > 0 && (
        <>
          <p className="small text-muted">
            Explorer auto-approval is changed in its own panel above. Nothing else here can be
            changed yet: each control says what it would do and what has to be true first.
          </p>

          {unreadable.length > 0 && (
            <div className="alert alert-warning small" role="alert">
              {unreadable.length === 1 ? 'One control could' : `${unreadable.length} controls could`} not
              be read. That is an unknown, not an off: treat {unreadable.length === 1 ? 'it' : 'them'} as
              unverified rather than disengaged.
            </div>
          )}

          <div className="list-group list-group-flush">
            {controls.map((control) => (
              <div className="list-group-item px-0" key={control.key}>
                <div className="d-flex gap-2 align-items-start">
                  <div className="flex-grow-1">
                    <div className="fw-medium">{control.label}</div>
                    <div className="small text-muted">{control.what_it_does}</div>
                    {control.value && (
                      <div className="small mt-1">
                        <span className="text-muted">Now: </span>
                        <span className="fw-medium">{control.value}</span>
                      </div>
                    )}
                    {control.key !== 'auto_approve_confidence' && control.blocked_until && (
                      <div className="small text-muted fst-italic mt-1">{control.blocked_until}</div>
                    )}
                    {control.key === 'auto_approve_confidence' && <ThresholdSlider control={control} />}
                  </div>
                  <div className="text-end">{stateBadge(control)}</div>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </SectionCard>
  );
}
