import React from 'react';
import type { BlueprintInputs } from '../../services/aliCardApi';
import { UNITS, heroValue, inputsLine, recoveryPercent, type ReturnUnit } from '../../pages/ali/blueprintView';
import type { ReturnFigures } from '../../pages/ali/returnModel';

/**
 * SC4.2: the top of "Your AI Blueprint": the breadcrumb, the return as the largest element (Leaf Green), its label,
 * the four inputs in one line, the Dollars / Hours / Workdays / Per week switch, and the three facts. The chosen unit
 * is marked with aria-pressed and a filled background, never by color alone.
 */
interface Props {
  crumb: string;
  inputs: BlueprintInputs;
  unitWord: string;
  figures: ReturnFigures;
  unit: ReturnUnit;
  onUnit: (u: ReturnUnit) => void;
}

export default function BlueprintHero({ crumb, inputs, unitWord, figures, unit, onUnit }: Props): React.ReactElement {
  const hero = heroValue(unit, figures);
  return (
    <>
      <p className="ac-crumb"><i className="ri-building-2-line" aria-hidden="true" />{crumb}</p>
      <div className="ac-hero">
        <p className="ac-big" aria-live="polite">{hero.value}</p>
        <p className="ac-biglab">{hero.label}</p>
        <p className="ac-bigsub">{inputsLine(inputs, unitWord)}</p>
        <div className="ac-seg" role="group" aria-label="Show the return as">
          {UNITS.map((u) => (
            <button key={u.unit} type="button" aria-pressed={u.unit === unit} onClick={() => onUnit(u.unit)}>{u.label}</button>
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
