import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { editBlueprint, editProblems, getBlueprint, unlockBlueprint, type BlueprintEdit, type BlueprintView } from '../../../../services/weeklyLiveWorkspaceApi';
import { planFailure } from '../../../../services/weeklyLivePlanApi';
import { changedEdits, pathLabel, planFields, slideFields, type Field } from './deckEditorFields';

/**
 * Edit the session plan behind a Studio deck (WL9.6). Each saved change is checked by the server against
 * the same rules a written plan must pass, kept (locked) so "Write a new plan" puts it back, and the deck
 * is rebuilt from it. The topic graphic replaces Ali's photo on slide 1.
 */
const MAX_EDITS = 20;
const MAX_SVG = 200_000;
interface Props { planId: string; onSaved: () => void }

function Input({ f, value, locked, onChange }: { f: Field; value: string; locked: boolean; onChange: (v: string) => void }) {
  const id = `bp-${f.path.replace(/\./g, '-')}`;
  return (
    <div className="clw-field">
      <label htmlFor={id}>{f.label}{locked && <span className="clw-lock" title="Kept on a new plan"> (kept)</span>}</label>
      {typeof f.value === 'number' ? <input id={id} type="number" min={1} max={25} className="form-control form-control-sm" value={value} onChange={(e) => onChange(e.target.value)} />
        : f.long ? <textarea id={id} rows={2} className="form-control form-control-sm" value={value} onChange={(e) => onChange(e.target.value)} />
          : <input id={id} type="text" className="form-control form-control-sm" value={value} onChange={(e) => onChange(e.target.value)} />}
    </div>
  );
}

export default function DeckEditor({ planId, onSaved }: Props): React.ReactElement {
  const [view, setView] = useState<BlueprintView | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [svg, setSvg] = useState<string | null>(null);
  const [alt, setAlt] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setView(await getBlueprint(planId)); setDraft({}); } catch (e) { setError(planFailure(e).message); }
  }, [planId]);
  useEffect(() => { void load(); }, [load]);

  const plan = useMemo(() => (view ? planFields(view.blueprint) : []), [view]);
  const slides = useMemo(() => (view ? slideFields(view.blueprint) : []), [view]);
  const all = useMemo(() => [...plan, ...slides.flatMap((s) => s.fields)], [plan, slides]);
  const edits = changedEdits(all, draft);
  const locked = new Set(view?.locked ?? []);
  const graphic = view?.blueprint.graphic as { svg: string; alt: string } | null | undefined;

  const send = async (list: BlueprintEdit[], done: string) => {
    setBusy(true); setError(null); setProblems([]); setSaved(null);
    try { setView(await editBlueprint(planId, list)); setDraft({}); setSvg(null); setAlt(''); setSaved(done); onSaved(); } catch (e) { setError(planFailure(e).message); setProblems(editProblems(e)); }
    setBusy(false);
  };
  const unlock = async (path: string) => {
    setBusy(true); setError(null);
    try { setView(await unlockBlueprint(planId, [path])); onSaved(); } catch (e) { setError(planFailure(e).message); }
    setBusy(false);
  };
  const pick = async (file: File | undefined) => {
    setError(null); setSvg(null);
    if (!file) return;
    if (file.size > MAX_SVG) { setError('The graphic is too large (200 KB at most).'); return; }
    const text = await file.text();
    if (!/<svg[\s>]/i.test(text)) { setError('Choose an SVG file.'); return; }
    setSvg(text);
  };

  if (!view) return <div data-testid="deck-editor">{error ? <p className="cls-note cls-note-error" role="alert">{error}</p> : <p className="cls-sub">Loading the plan.</p>}</div>;
  const field = (f: Field) => <Input key={f.path} f={f} locked={locked.has(f.path)} value={draft[f.path] ?? String(f.value)} onChange={(v) => setDraft((d) => ({ ...d, [f.path]: v }))} />;

  return (
    <div className="clw-editor" data-testid="deck-editor">
      {view.locked.length > 0 && (
        <div className="clw-locks">
          <span className="cls-sub">Kept on a new plan:</span>
          {view.locked.map((p) => (
            <span key={p} className="clw-chip">{pathLabel(p)} <button type="button" className="cls-btn" disabled={busy} aria-label={`Unlock ${pathLabel(p)}`} onClick={() => unlock(p)}>Unlock</button></span>
          ))}
        </div>
      )}
      {view.notPlaced.length > 0 && <p className="cls-note" role="status">The new plan had no matching slide for: {view.notPlaced.map(pathLabel).join(', ')}. They are still kept; check those slides.</p>}

      <fieldset className="clw-graphic">
        <legend>Topic graphic (slide 1)</legend>
        {graphic ? <img className="clw-graphic-img" src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(graphic.svg)}`} alt={graphic.alt} /> : <p className="cls-sub">None. Slide 1 shows Ali's photo.</p>}
        <label htmlFor="bp-graphic-file">SVG file</label>
        <input id="bp-graphic-file" type="file" accept=".svg,image/svg+xml" onChange={(e) => { void pick(e.target.files?.[0]); }} />
        <label htmlFor="bp-graphic-alt">Describe it in a few words</label>
        <input id="bp-graphic-alt" type="text" maxLength={160} className="form-control form-control-sm" value={alt} onChange={(e) => setAlt(e.target.value)} />
        <div className="clw-actions">
          <button type="button" className="cls-btn cls-btn-primary" disabled={busy || !svg || !alt.trim()} onClick={() => send([{ path: 'graphic', value: { svg: svg!, alt: alt.trim() } }], 'Graphic saved. The deck was rebuilt.')}>Use this graphic</button>
          {graphic && <button type="button" className="cls-btn" disabled={busy} onClick={() => send([{ path: 'graphic', value: null }], 'Graphic removed. Slide 1 shows Ali\'s photo.')}>Remove the graphic</button>}
        </div>
      </fieldset>

      <details className="clw-slide" open><summary>The plan</summary>{plan.map(field)}</details>
      {slides.map((s) => <details key={s.index} className="clw-slide"><summary>{s.heading}</summary>{s.fields.map(field)}</details>)}

      <div className="clw-actions clw-editor-save">
        <button type="button" className="cls-btn cls-btn-primary" disabled={busy || edits.length === 0 || edits.length > MAX_EDITS} onClick={() => send(edits, `${edits.length} ${edits.length === 1 ? 'change' : 'changes'} saved. The deck was rebuilt.`)}>
          {edits.length ? `Save ${edits.length} ${edits.length === 1 ? 'change' : 'changes'} and rebuild` : 'No changes yet'}
        </button>
        {edits.length > 0 && <button type="button" className="cls-btn" disabled={busy} onClick={() => setDraft({})}>Discard</button>}
        {edits.length > MAX_EDITS && <span className="cls-sub">Save at most {MAX_EDITS} changes at a time.</span>}
      </div>
      {saved && <p className="cls-note" role="status">{saved}</p>}
      {error && <div role="alert"><p className="cls-note cls-note-error">{error}</p>{problems.length > 0 && <ul className="clw-problems">{problems.slice(0, 8).map((p, i) => <li key={i}>{p}</li>)}</ul>}</div>}
    </div>
  );
}
