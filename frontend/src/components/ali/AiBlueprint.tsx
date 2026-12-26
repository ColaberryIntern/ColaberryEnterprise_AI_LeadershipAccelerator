import React, { useMemo, useState } from 'react';
import type { BlueprintInputs, SelectedOpportunity } from '../../services/aliCardApi';
import { figuresOf, peopleKeep, type ReturnUnit } from '../../pages/ali/blueprintView';
import BlueprintHero from './BlueprintHero';
import ReturnCalculator from './ReturnCalculator';
import SplitTheWork from './SplitTheWork';

/**
 * SC4.2: "Your AI Blueprint" (06_EXPERIENCE_SPEC.md Screen 3). It owns the four inputs; the hero, the three facts and
 * the table all read the same figures, so moving any slider moves every number on the screen together. It starts from
 * the library's numbers (the select route's inputs). The parent remounts it (key) for a different opportunity.
 * "Watch them work" (SC4.3) and the saved blueprint link (SC4.4) plug in here later.
 */
interface Props {
  opportunity: SelectedOpportunity;
  crumb: string;
  onGetBlueprint: (inputs: BlueprintInputs) => void;
  onBuild: (inputs: BlueprintInputs) => void;
  onOthers: () => void;
}

export default function AiBlueprint({ opportunity, crumb, onGetBlueprint, onBuild, onOthers }: Props): React.ReactElement {
  const [inputs, setInputs] = useState<BlueprintInputs>(opportunity.inputs);
  const [unit, setUnit] = useState<ReturnUnit>('usd');
  const figures = useMemo(() => figuresOf(inputs), [inputs]);
  return (
    <section className="ac-main ac-blueprint" aria-label="Your AI Blueprint">
      <button type="button" className="ac-back" onClick={onOthers}><i className="ri-arrow-left-line" aria-hidden="true" />Back</button>
      <BlueprintHero crumb={crumb} inputs={inputs} unitWord={opportunity.unit} figures={figures} unit={unit} onUnit={setUnit} />
      <SplitTheWork aiDo={opportunity.ai_verbs} peopleKeep={peopleKeep(opportunity)} />
      <ReturnCalculator inputs={inputs} unitWord={opportunity.unit} figures={figures} onChange={setInputs} />
      <div className="ac-ctas">
        <button type="button" className="ac-primary" onClick={() => onGetBlueprint(inputs)}>Get my AI Blueprint</button>
        <button type="button" className="ac-btn" onClick={() => onBuild(inputs)}><i className="ri-calendar-check-line" aria-hidden="true" />Build this with Ali</button>
        <button type="button" className="ac-btn ac-quiet" onClick={onOthers}>See the other opportunities</button>
      </div>
      <p className="ac-powered">Split the Work, powered by Synapse</p>
    </section>
  );
}
