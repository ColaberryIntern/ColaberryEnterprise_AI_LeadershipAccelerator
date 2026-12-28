import React, { useCallback, useMemo, useState } from 'react';
import type { BlueprintDetails, BlueprintInputs, SavedLink, SelectedOpportunity } from '../../services/aliCardApi';
import { figuresOf, peopleKeep, type ReturnUnit } from '../../pages/ali/blueprintView';
import BlueprintHero from './BlueprintHero';
import GetBlueprint from './GetBlueprint';
import ReturnCalculator from './ReturnCalculator';
import SplitTheWork from './SplitTheWork';
import WorkforceRun from './WorkforceRun';
import QuickSignup from './QuickSignup';
import { useTap } from './cardTaps';

/**
 * SC4.2: "Your AI Blueprint" (06_EXPERIENCE_SPEC.md Screen 3). It owns the four inputs; the hero, the three facts and
 * the table all read the same figures, so moving any slider moves every number on the screen together. It starts from
 * the library's numbers (the select route's inputs). The parent remounts it (key) for a different opportunity.
 * SC4.3: "Watch them work" sits between the facts and Split the Work; a finished run makes the hero recount.
 * SC4.4: with onSave (a library pick), "Get my AI Blueprint" opens the save panel (GetBlueprint) under the actions;
 * without it (the visitor's own problem) it calls onGetBlueprint. The saved page (/ali/b/:token) passes neither and no
 * onOthers, so it shows no Back, no Get and no "See the other opportunities", and puts its own line in `note`.
 */
interface Props {
  opportunity: SelectedOpportunity;
  crumb: string;
  onBuild: (inputs: BlueprintInputs) => void;
  onSave?: (inputs: BlueprintInputs, details: BlueprintDetails) => Promise<SavedLink>;
  onGetBlueprint?: (inputs: BlueprintInputs) => void;
  onOthers?: () => void;
  note?: React.ReactNode;
  /** SC8.4: the live card's visit id, so the saved state can offer "Create my account". The saved page passes none. */
  signupSessionId?: string | null;
  /** SC9.4 (D7): "Build this with Ali" also opens the sign-up form here (the live card, signed out). */
  buildSignup?: boolean;
}

export default function AiBlueprint({ opportunity, crumb, onBuild, onSave, onGetBlueprint, onOthers, note, signupSessionId, buildSignup = false }: Props): React.ReactElement {
  const [inputs, setInputs] = useState<BlueprintInputs>(opportunity.inputs);
  const [unit, setUnit] = useState<ReturnUnit>('usd');
  const figures = useMemo(() => figuresOf(inputs), [inputs]);
  const [recount, setRecount] = useState(0);
  const onRunDone = useCallback(() => setRecount((n) => n + 1), []);
  const [saving, setSaving] = useState(false);
  const [building, setBuilding] = useState(false);
  const signupOnBuild = buildSignup && Boolean(signupSessionId);
  const tap = useTap();
  const onGet = (): void => { if (onSave) { tap('blueprint_get'); setSaving(true); } else onGetBlueprint?.(inputs); };
  return (
    <section className="ac-main ac-blueprint" aria-label="Your AI Blueprint">
      {onOthers && <button type="button" className="ac-back" onClick={onOthers}><i className="ri-arrow-left-line" aria-hidden="true" />Back</button>}
      {note}
      <BlueprintHero crumb={crumb} inputs={inputs} unitWord={opportunity.unit} figures={figures} unit={unit} onUnit={setUnit} recount={recount} />
      <WorkforceRun opportunity={opportunity} inputs={inputs} onDone={onRunDone} />
      <SplitTheWork aiDo={opportunity.ai_verbs} peopleKeep={peopleKeep(opportunity)} />
      <ReturnCalculator inputs={inputs} unitWord={opportunity.unit} figures={figures} onChange={setInputs} />
      <div className="ac-ctas">
        {(onSave || onGetBlueprint) && (
          <button type="button" className="ac-primary" aria-expanded={onSave ? saving : undefined} onClick={onGet}>Get my AI Blueprint</button>
        )}
        <button type="button" className="ac-btn" aria-expanded={signupOnBuild ? building : undefined} onClick={() => { onBuild(inputs); if (signupOnBuild) setBuilding(true); }}><i className="ri-calendar-check-line" aria-hidden="true" />Build this with Ali</button>
        {onOthers && <button type="button" className="ac-btn ac-quiet" onClick={onOthers}>See the other opportunities</button>}
      </div>
      {onSave && saving && <GetBlueprint inputs={inputs} onSave={onSave} signupSessionId={signupSessionId} />}
      {signupOnBuild && building && <QuickSignup sessionId={signupSessionId!} startOpen />}
      <p className="ac-powered">Split the Work, powered by Synapse</p>
    </section>
  );
}
