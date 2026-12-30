import React, { useLayoutEffect, useRef, useState } from 'react';
import { Ic } from '../../../components/publicV2/chrome/chromeParts';
import { css, ICON_BOX, MUTED, FG } from './homeV6Css';

/**
 * "Your company, moving to AI": the dark rollout board inside the Home hero (kit
 * src/pages/index.html `.lp-boardbg`), with the department-by-department / company-wide switch.
 *
 * Sample data, labeled "Sample data" on the board itself: six departments that depict no real
 * customer. The switch is Aleem's site.js setMode() as React state: same STATUS and SLOTS tables,
 * same classes and labels, and the bar grows or shrinks from its old width as a transform, so
 * nothing around it moves (layout shift stays 0). Reduced motion: the bar just changes.
 * The initial render (department by department) is byte for byte his markup.
 */

type Mode = 'dept' | 'co';
type Slot = 's1' | 's2' | 's3' | 's4';
type Stage = 'auto' | 'pilot' | 'next' | 'none';

interface StageLook { cls: string; label: string; w: string; fill: string; icon: string }

/** site.js STATUS, unchanged. Every stage is a word as well as a color. */
export const STATUS: Record<Stage, StageLook> = {
  auto: { cls: 'b-badge b-badge--success', label: 'Automating', w: '90%', fill: 'var(--success)', icon: 'i-ok' },
  pilot: { cls: 'b-badge', label: 'Demo pilot', w: '55%', fill: 'var(--accent)', icon: 'i-flask' },
  next: { cls: 'b-badge b-badge--warning', label: 'Next leader', w: '0%', fill: 'var(--warning)', icon: 'i-target' },
  none: { cls: 'b-badge b-badge--neutral', label: 'Not started', w: '0%', fill: 'var(--line)', icon: 'i-clock' },
};

/** site.js SLOTS, unchanged. */
export const SLOTS: Record<Mode, Record<Slot, Stage>> = {
  dept: { s1: 'auto', s2: 'pilot', s3: 'next', s4: 'none' },
  co: { s1: 'auto', s2: 'pilot', s3: 'pilot', s4: 'pilot' },
};

interface Dept { n: string; name: string; role: string; icon: string; tasks: readonly string[]; slot: Slot }

const DEPTS: readonly Dept[] = [
  { n: '01', name: 'Finance', role: 'CFO', icon: 'i-bank', tasks: ['Invoice matching', 'Month-end close prep', 'Expense review'], slot: 's1' },
  { n: '02', name: 'Operations', role: 'COO', icon: 'i-flow', tasks: ['Order exception triage', 'Vendor onboarding', 'Scheduling'], slot: 's2' },
  { n: '03', name: 'Customer service', role: 'VP Support', icon: 'i-head', tasks: ['Ticket routing', 'Reply drafting', 'Refund checks'], slot: 's3' },
  { n: '04', name: 'Sales', role: 'CRO', icon: 'i-trend', tasks: ['Lead research', 'Proposal first drafts', 'CRM hygiene'], slot: 's4' },
  { n: '05', name: 'HR', role: 'CHRO', icon: 'i-users', tasks: ['Candidate screening', 'Policy questions', 'Onboarding'], slot: 's4' },
  { n: '06', name: 'IT & Data', role: 'CIO', icon: 'i-monitor', tasks: ['Access requests', 'Report requests', 'Data cleanup'], slot: 's4' },
];

const S = {
  board: css('margin-top: var(--space-16); background-color: var(--bg); color: var(--fg); border: 1px solid var(--line); border-radius: 20px; padding: clamp(20px, 3.4cqw, 40px); box-shadow: var(--shadow-overlay)'),
  head: css('display: flex; flex-wrap: wrap; gap: var(--space-6); justify-content: space-between; align-items: flex-end; margin-bottom: var(--space-8)'),
  headText: css('max-width: 620px'),
  lead: css('font-size: 16px'),
  controls: css('display: flex; flex-wrap: wrap; gap: var(--space-3); align-items: center'),
  group: css('display: flex; gap: var(--space-2); flex-wrap: wrap'),
  card: css('padding: var(--space-4); display: flex; flex-direction: column; gap: var(--space-3)'),
  cardTop: css('display: flex; justify-content: space-between; align-items: flex-start'),
  name: css('margin: 0'),
  role: css('margin: 2px 0 0; color: var(--fg-muted); text-transform: uppercase'),
  tasks: css('list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; font-size: 14px; line-height: 1.4; color: var(--fg-muted); flex: 1'),
  track: css('height: 6px; border-radius: var(--radius-pill); background: var(--line); overflow: hidden'),
  status: css('align-self: flex-start'),
  foot: css('display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-3); margin: var(--space-6) 0 0; padding-top: var(--space-6); border-top: 1px solid var(--line); font-size: 15px; color: var(--fg-muted)'),
  footNote: css('margin-left: auto'),
};

/** The fill's inline style: Aleem's fixed parts, then the width and color of its stage. */
function fillStyle(look: StageLook): React.CSSProperties {
  return { ...css('height: 100%; border-radius: inherit'), width: look.w, background: look.fill };
}

function reducedMotion(): boolean {
  try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return true; }
}

export default function RolloutBoard(): React.ReactElement {
  const [mode, setMode] = useState<Mode>('dept');
  const fills = useRef<(HTMLDivElement | null)[]>([]);
  const before = useRef<number[] | null>(null);

  const choose = (next: Mode) => {
    if (next === mode) return;
    before.current = fills.current.map((el) => (el ? el.getBoundingClientRect().width : 0));
    setMode(next);
  };

  // site.js: the bar grows or shrinks from its old size, as a transform.
  useLayoutEffect(() => {
    const was = before.current;
    before.current = null;
    if (!was || reducedMotion()) return;
    fills.current.forEach((el, i) => {
      if (!el || typeof el.animate !== 'function') return;
      const after = el.getBoundingClientRect().width;
      if (after > 0 && Math.abs(after - was[i]) > 1) {
        el.animate([{ transform: `scaleX(${was[i] / after})` }, { transform: 'scaleX(1)' }], { duration: 480, easing: 'cubic-bezier(0,0,0.2,1)' });
      }
    });
  }, [mode]);

  return (
    <div className="lp-boardbg" data-theme="dark" style={S.board}>
      <div style={S.head}>
        <div style={S.headText}>
          <p className="b-eyebrow">Your company, moving to AI</p>
          <div className="lp-if" data-if="isDept" hidden={mode !== 'dept'}>
            <h2 className="lp-swap b-section__title">Department by department.</h2>
            <p className="lp-swap b-section__lead" style={S.lead}>Start where the return is clearest, prove it, then take the same method to the next leader. What one department saves can help fund the next.</p>
          </div>
          <div className="lp-if" data-if="isCo" hidden={mode !== 'co'}>
            <h2 className="lp-swap b-section__title">Company-wide.</h2>
            <p className="lp-swap b-section__lead" style={S.lead}>Or, if leadership is aligned, every department starts together once a single demo pilot has proven the approach.</p>
          </div>
        </div>
        <div style={S.controls}>
          <span className="b-badge b-badge--neutral">Sample data</span>
          <div role="group" aria-label="Rollout pace" style={S.group}>
            <button type="button" className="b-btn b-btn--secondary b-btn--sm lp-seg" aria-pressed={mode === 'dept'} data-mode="dept" onClick={() => choose('dept')}>Department by department</button>
            <button type="button" className="b-btn b-btn--secondary b-btn--sm lp-seg" aria-pressed={mode === 'co'} data-mode="co" onClick={() => choose('co')}>Company-wide</button>
          </div>
        </div>
      </div>
      <div className="lp-depts">
        {DEPTS.map((d, i) => {
          const look = STATUS[SLOTS[mode][d.slot]];
          return (
            <article className="b-card lp-lift" style={S.card} key={d.n}>
              <div style={S.cardTop}>
                <span className="b-feature__icon" style={ICON_BOX}><Ic name={d.icon} /></span>
                <span className="caption b-tabular" style={MUTED}>{d.n}</span>
              </div>
              <div>
                <h3 className="h4" style={S.name}>{d.name}</h3>
                <p className="overline" style={S.role}>{d.role}</p>
              </div>
              <ul style={S.tasks}>{d.tasks.map((t) => <li key={t}>{t}</li>)}</ul>
              <div style={S.track}>
                <div className="lp-fill" style={fillStyle(look)} data-fill={d.slot} ref={(el) => { fills.current[i] = el; }} />
              </div>
              <span className={look.cls} data-status={d.slot} style={S.status}>
                <Ic name={look.icon} />
                <span data-status-label="">{look.label}</span>
              </span>
            </article>
          );
        })}
      </div>
      <p style={S.foot}>
        <strong style={FG}>Finance’s savings</strong><Ic name="i-arrow" cls="b-icon b-icon--sm b-icon--trail" />help fund
        <strong style={FG}>Operations’ pilot</strong><Ic name="i-arrow" cls="b-icon b-icon--sm b-icon--trail" />whose value helps fund
        <strong style={FG}>Customer service</strong>
        <span className="caption" style={S.footNote}>Optional. Some clients fund each step from a budget instead.</span>
      </p>
    </div>
  );
}
