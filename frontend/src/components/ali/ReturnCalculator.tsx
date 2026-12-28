import React, { useEffect, useRef } from 'react';
import type { BlueprintInputs } from '../../services/aliCardApi';
import { CAPACITY_LINE, clampInput, recoveryPercent, tableRows } from '../../pages/ali/blueprintView';
import { RETURN_LIMITS, type ReturnFigures } from '../../pages/ali/returnModel';
import { useTap } from './cardTaps';

/**
 * SC4.2: "Adjust your numbers": four native range sliders (so arrow keys, Page Up/Down and Home/End work with no
 * extra code; each has a label and a spoken value) and the five-row table. The capacity line sits under the table.
 */
interface Props {
  inputs: BlueprintInputs;
  unitWord: string;
  figures: ReturnFigures;
  onChange: (next: BlueprintInputs) => void;
}

type Field = keyof typeof RETURN_LIMITS;
const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

export const SLIDER_SETTLE_MS = 800;

export default function ReturnCalculator({ inputs, unitWord, figures, onChange }: Props): React.ReactElement {
  const tap = useTap();
  // A drag fires many input events: one tap per slider once it has been still for a moment.
  const settle = useRef<Partial<Record<Field, ReturnType<typeof setTimeout>>>>({});
  useEffect(() => () => { Object.values(settle.current).forEach((t) => t && clearTimeout(t)); }, []);
  const pct = recoveryPercent(inputs);
  const sliders: Array<{ field: Field; label: string; value: number; shown: string; spoken: string }> = [
    { field: 'perWeek', label: `${cap(unitWord)} per week`, value: inputs.perWeek, shown: String(inputs.perWeek), spoken: `${inputs.perWeek} ${unitWord} a week` },
    { field: 'minutesEach', label: 'Minutes each, today', value: inputs.minutesEach, shown: `${inputs.minutesEach} min`, spoken: `${inputs.minutesEach} minutes each` },
    { field: 'hourlyRate', label: 'Hourly labor cost', value: inputs.hourlyRate, shown: `$${inputs.hourlyRate}`, spoken: `${inputs.hourlyRate} dollars an hour` },
    { field: 'recoveryPercent', label: 'Time AI takes off each one', value: pct, shown: `${pct}%`, spoken: `${pct} percent` },
  ];
  const set = (field: Field, raw: number): void => {
    const v = clampInput(field, raw);
    const pending = settle.current[field];
    if (pending) clearTimeout(pending);
    settle.current[field] = setTimeout(() => { settle.current[field] = undefined; tap('slider_change', field); }, SLIDER_SETTLE_MS);
    onChange(field === 'recoveryPercent' ? { ...inputs, recovery: v / 100 } : { ...inputs, [field]: v });
  };
  return (
    <section aria-label="Adjust your numbers">
      <h2 className="ac-h">Adjust your numbers</h2>
      <div className="ac-calc">
        {sliders.map((s) => {
          const l = RETURN_LIMITS[s.field];
          return (
            <label key={s.field} className="ac-sl">
              <span>{s.label}</span>
              <output>{s.shown}</output>
              <input type="range" min={l.min} max={l.max} step={l.step} value={s.value} aria-valuetext={s.spoken}
                data-field={s.field} onChange={(e) => set(s.field, Number(e.target.value))} />
            </label>
          );
        })}
        <table className="ac-tbl">
          <tbody>
            {tableRows(figures).map((r) => (
              <tr key={r.label} className={r.key ? 'ac-key' : undefined}><th scope="row">{r.label}</th><td>{r.value}</td></tr>
            ))}
          </tbody>
        </table>
        <p className="ac-fine">{CAPACITY_LINE}</p>
      </div>
    </section>
  );
}
