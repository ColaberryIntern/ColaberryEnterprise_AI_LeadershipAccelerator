import React, { useEffect, useState } from 'react';
import type { BlueprintInputs } from '../../services/aliCardApi';
import { UNITS, heroValue, inputsLine, recoveryPercent, type ReturnUnit } from '../../pages/ali/blueprintView';
import { prefersReducedMotion } from '../../pages/ali/opportunityView';
import type { ReturnFigures } from '../../pages/ali/returnModel';
import { useTap } from './cardTaps';

/**
 * SC4.2: the top of "Your AI Blueprint": the breadcrumb, the return as the largest element (Leaf Green), its label,
 * the four inputs in one line, the Dollars / Hours / Workdays / Per week switch, and the three facts. The chosen unit
 * is marked with aria-pressed and a filled background, never by color alone.
 *
 * SC4.3: each time `recount` goes up (a "Watch them work" run finished), the return counts up from zero and pulses.
 * Reduced motion: no count and no pulse; the figure simply stays correct.
 */
export const RECOUNT_MS = 900;
export const RECOUNT_STEPS = 30;
const scaled = (f: ReturnFigures, k: number): ReturnFigures => ({
  hoursAll: f.hoursAll * k, current: f.current * k, recovered: f.recovered * k, remaining: f.remaining * k, hours: f.hours * k, workdays: f.workdays * k, perWeek: f.perWeek * k,
});
interface Props {
  crumb: string;
  inputs: BlueprintInputs;
  unitWord: string;
  figures: ReturnFigures;
  unit: ReturnUnit;
  onUnit: (u: ReturnUnit) => void;
  recount?: number;
}

export default function BlueprintHero({ crumb, inputs, unitWord, figures, unit, onUnit, recount = 0 }: Props): React.ReactElement {
  const tap = useTap();
  const [k, setK] = useState(1);
  useEffect(() => {
    if (recount === 0 || prefersReducedMotion()) { setK(1); return undefined; }
    let n = 0;
    setK(0);
    const t = window.setInterval(() => {
      n += 1;
      setK(n >= RECOUNT_STEPS ? 1 : 1 - (1 - n / RECOUNT_STEPS) ** 3);
      if (n >= RECOUNT_STEPS) window.clearInterval(t);
    }, RECOUNT_MS / RECOUNT_STEPS);
    return () => window.clearInterval(t);
  }, [recount]);
  const counting = k < 1;
  const hero = heroValue(unit, counting ? scaled(figures, k) : figures);
  return (
    <>
      <p className="ac-crumb"><i className="ri-building-2-line" aria-hidden="true" />{crumb}</p>
      <div className="ac-hero">
        <p className={counting ? 'ac-big ac-pulse' : 'ac-big'} aria-live={counting ? 'off' : 'polite'}>{hero.value}</p>
        <p className="ac-biglab">{hero.label}</p>
        <p className="ac-bigsub">{inputsLine(inputs, unitWord)}</p>
        <div className="ac-seg" role="group" aria-label="Show the return as">
          {UNITS.map((u) => (
            <button key={u.unit} type="button" aria-pressed={u.unit === unit} onClick={() => { tap('unit_switch', u.unit); onUnit(u.unit); }}>{u.label}</button>
          ))}
        </div>
      </div>
      <div className="ac-stats">
        <div className="ac-stat ac-stat-time"><b>{recoveryPercent(inputs)}%</b><span>less time on each one</span></div>
        <div className="ac-stat ac-stat-ai"><b>4</b><span>AI employees on the job</span></div>
        <div className="ac-stat ac-stat-human"><b>2</b><span>decisions stay with you</span></div>
      </div>
    </>
  );
}
