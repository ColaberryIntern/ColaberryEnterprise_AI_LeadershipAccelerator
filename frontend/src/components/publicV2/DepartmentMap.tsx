import React, { useState } from 'react';
import { SampleBadge } from './Claim';
import './departmentMap.css';

/**
 * DepartmentMap - the rollout block from the v5 model's hero.
 *
 * WHAT CHANGED ON 2026-11-16, and why. Ali, looking at the deployed home page:
 * "what file are you looking at because nothing I gave you looks like this".
 * He was right, and the band-count checks could not see it: his file's hero is
 * this block, full width, with a colour legend and a working
 * department-by-department / company-wide toggle. What shipped was the grid
 * alone, squeezed into a column beside a system diagram that appears in
 * NEITHER file he has supplied.
 *
 * So the block now carries the three parts the model gives it: the bar with the
 * legend, the grid, and the mode toggle.
 *
 * THE TOGGLE IS REAL. The model encodes two statuses per department -- one for
 * each mode -- and this does the same. A control that looked switchable and
 * changed nothing would be worse than no control.
 *
 * THIS IS INVENTED DATA AND IS LABELLED AS SUCH. It depicts what the platform's
 * department view looks like for a company partway through a rollout. No
 * Colaberry customer is shown, no real rollout is described, and no figure
 * appears anywhere in it -- the status chips are states, not measurements. It
 * carries a <SampleBadge>, and the suite fails if that badge goes missing,
 * because an unlabelled mock of a customer dashboard is a fabricated proof
 * claim.
 */

export type DeptStatus = 'automating' | 'pilot' | 'next' | 'none';

export interface Dept {
  readonly n: string;
  /** Decorative only (aria-hidden). The name beside it carries the meaning. */
  readonly icon: string;
  readonly name: string;
  readonly leader: string;
  /** [department by department, company-wide] - the model's own two values. */
  readonly status: readonly [DeptStatus, DeptStatus];
  readonly processes: readonly [string, string, string];
  /** One decorative emoji per process, same order as `processes`. */
  readonly processIcons: readonly [string, string, string];
}

export const DEPARTMENTS: readonly Dept[] = [
  {
    n: '01',
    name: 'Finance',
    icon: '💰',
    leader: 'CFO',
    status: ['automating', 'automating'],
    processes: ['Invoice matching', 'Month-end close prep', 'Expense review'],
    processIcons: ['🧾', '📅', '💳'],
  },
  {
    n: '02',
    name: 'Operations',
    icon: '⚙️',
    leader: 'COO',
    status: ['pilot', 'pilot'],
    processes: ['Order exception triage', 'Vendor onboarding', 'Scheduling'],
    processIcons: ['🚨', '🤝', '🗓️'],
  },
  {
    n: '03',
    name: 'Customer service',
    icon: '🎧',
    leader: 'VP Support',
    status: ['next', 'pilot'],
    processes: ['Ticket routing', 'Reply drafting', 'Refund checks'],
    processIcons: ['🎫', '✍️', '↩️'],
  },
  {
    n: '04',
    name: 'Sales',
    icon: '📈',
    leader: 'CRO',
    status: ['none', 'pilot'],
    processes: ['Lead research', 'Proposal first drafts', 'CRM hygiene'],
    processIcons: ['🔎', '📝', '🧹'],
  },
  {
    n: '05',
    name: 'HR',
    icon: '👥',
    leader: 'CHRO',
    status: ['none', 'pilot'],
    processes: ['Candidate screening', 'Policy questions', 'Onboarding'],
    processIcons: ['📄', '❓', '👋'],
  },
  {
    n: '06',
    name: 'IT & Data',
    icon: '🖥️',
    leader: 'CIO',
    status: ['none', 'pilot'],
    processes: ['Access requests', 'Report requests', 'Data cleanup'],
    processIcons: ['🔑', '📊', '🧽'],
  },
];

/** Status chips carry a WORD, never colour alone. */
export const STATUS_LABEL: Readonly<Record<DeptStatus, string>> = {
  automating: 'Automating',
  pilot: 'Demo pilot',
  next: 'Next leader',
  none: 'Not started',
};

/** Decorative emoji per state (aria-hidden); the word in STATUS_LABEL is the meaning. */
export const STATUS_ICON: Readonly<Record<DeptStatus, string>> = {
  automating: '✅',
  pilot: '🧪',
  next: '🎯',
  none: '⏳',
};

/**
 * How far along each state is, drawn as a thin bar. A STATE, not a measurement:
 * no figure is printed and the grid stays labelled sample data.
 */
const PROGRESS: Readonly<Record<DeptStatus, number>> = { automating: 90, pilot: 55, next: 20, none: 0 };

/** The four states, in the order the model's legend lists them. */
const LEGEND: readonly DeptStatus[] = ['automating', 'pilot', 'next', 'none'];

const MODES: readonly { readonly key: string; readonly label: string; readonly lede: string }[] = [
  {
    key: 'staggered',
    label: 'Department by department',
    lede:
      'Start where the return is clearest, prove it, then take the same method to the next ' +
      'leader. What one department saves can help fund the next.',
  },
  {
    key: 'company-wide',
    label: 'Company-wide',
    lede:
      'Or, if leadership is aligned, every department starts together once a single demo ' +
      'pilot has proven the approach.',
  },
];

export default function DepartmentMap(): React.ReactElement {
  const [mode, setMode] = useState(0);

  return (
    <div className="cbv2-rollout-block">
      <div className="cbv2-rollout-block__bar">
        <div>
          <p className="cbv2-eyebrow cbv2-eyebrow--onDark">Your company, moving to AI</p>
          <h2 id="cbv2-deptmap-title">{MODES[mode].label}.</h2>
        </div>
        {/* The legend names every state in words. Colour repeats it, and the
            chip on each card repeats it again, so nothing here depends on
            telling four dark blues apart. */}
        <ul className="cbv2-rollout-block__legend">
          {LEGEND.map((s) => (
            <li key={s}>
              <i className={`cbv2-dept__key cbv2-dept__key--${s}`} aria-hidden="true" />
              <span className="cbv2-dept__legem" aria-hidden="true">{STATUS_ICON[s]}</span>
              {STATUS_LABEL[s]}
            </li>
          ))}
        </ul>
      </div>

      <p className="cbv2-rollout-block__lede">{MODES[mode].lede}</p>

      <ul className="cbv2-deptmap cbv2-deptmap--em">
        {DEPARTMENTS.map((d, i) => {
          const status = d.status[mode];
          // In the staggered mode, a department whose value is proven helps fund the next one.
          const funds = mode === 0 && (status === 'automating' || status === 'pilot') && i < DEPARTMENTS.length - 1;
          return (
            <li className={`cbv2-dept cbv2-dept--${status}`} key={d.name}>
              {funds ? (
                <span className="cbv2-dept__fund" title="Its value can help fund the next department">
                  <span aria-hidden="true">💲</span>
                  <span className="cbv2-sr-only">Its value can help fund the next department</span>
                </span>
              ) : null}
              <span className="cbv2-dept__icon" aria-hidden="true">{d.icon}</span>
              <div className="cbv2-dept__head">
                <div>
                  <h3 className="cbv2-dept__name">{d.name}</h3>
                  <p className="cbv2-dept__leader">{d.leader}</p>
                </div>
                <span className="cbv2-dept__n" aria-hidden="true">
                  {d.n}
                </span>
              </div>
              <ul className="cbv2-dept__procs">
                {d.processes.map((p, k) => (
                  <li key={p}>
                    <span className="cbv2-dept__pem" aria-hidden="true">{d.processIcons[k]}</span>
                    {p}
                  </li>
                ))}
              </ul>
              <div className="cbv2-dept__bar" aria-hidden="true">
                <span style={{ width: `${PROGRESS[status]}%` }} />
              </div>
              <p className="cbv2-dept__status">{STATUS_LABEL[status]}</p>
            </li>
          );
        })}
      </ul>

      {mode === 0 ? (
        <p className="cbv2-fundline">
          <span aria-hidden="true">💰</span> <b>Finance&rsquo;s savings</b>
          <span aria-hidden="true"> ➜ </span>help fund <span aria-hidden="true">⚙️</span>{' '}
          <b>Operations&rsquo; pilot</b>
          <span aria-hidden="true"> ➜ </span>whose value helps fund{' '}
          <span aria-hidden="true">🎧</span> <b>Customer service</b>
          <span className="cbv2-fundline__opt">
            Optional. Some clients fund each step from a budget instead.
          </span>
        </p>
      ) : null}

      <div className="cbv2-rollout-block__foot">
        <div className="cbv2-rollout-block__modes" role="group" aria-label="Rollout pace">
          {MODES.map((m, i) => (
            <button
              type="button"
              key={m.key}
              className={`cbv2-rollout-block__mode${i === mode ? ' is-on' : ''}`}
              aria-pressed={i === mode}
              onClick={() => setMode(i)}
            >
              {m.label}
            </button>
          ))}
        </div>
        <SampleBadge inverse />
      </div>
    </div>
  );
}
