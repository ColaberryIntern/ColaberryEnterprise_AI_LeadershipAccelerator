import React, { useCallback, useEffect, useState } from 'react';
import {
  editErrorText, getProgram, getProgramHistory, saveProgram,
  type HistoryRow, type Program, type ProgramEdit, type ProgramFields,
} from '../../../services/brandContentApi';
import ProgramVoice from './ProgramVoice';
import ProgramLinkedIn from './ProgramLinkedIn';

/**
 * The Content program tab (BE1.4, BCE-02, BCE-23): view and edit the brand's content program, and see
 * who changed what and when. Settings, posting times, pillar caps and calls to action are editable
 * here; the slot assignments and the voice are shown read-only (edited through the API for now).
 * Every save goes through the server's validation. The one browser-side check is that no number box
 * is left empty: an empty box is never sent as 0.
 */

const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
/** An emptied number box holds NaN until it is filled again, so it can be refused rather than sent as 0. */
const num = (raw: string) => (raw.trim() === '' ? Number.NaN : Number(raw));
const shown = (n: number) => (Number.isFinite(n) ? n : '');
const fmt = (v: unknown) => (v === null || v === undefined ? 'none' : typeof v === 'object' ? JSON.stringify(v).slice(0, 80) : String(v));

export default function ContentProgramPanel({ brandId }: { brandId: string }) {
  const [program, setProgram] = useState<Program | null>(null);
  const [draft, setDraft] = useState<ProgramFields | null>(null);
  const [history, setHistory] = useState<HistoryRow[]>([]);
  const [status, setStatus] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>('loading');
  // BE6.2: the producer list as typed, so a comma or a space can be typed; parsed into ids on every change.
  const [producersText, setProducersText] = useState('');

  const load = useCallback(async () => {
    const p = await getProgram(brandId);
    setProgram(p);
    setDraft(p ? (JSON.parse(JSON.stringify(p.fields)) as ProgramFields) : null);
    setProducersText((p?.fields.producer_admin_ids ?? []).join(', '));
    setHistory(p ? await getProgramHistory(brandId) : []);
  }, [brandId]);

  const reload = useCallback(() => {
    setLoadState('loading');
    load().then(() => setLoadState('ready')).catch(() => setLoadState('error'));
  }, [load]);

  useEffect(() => { reload(); }, [reload]);

  if (loadState === 'loading' && !program) return <p className="text-muted small mb-0" role="status">Loading the content program...</p>;
  if (loadState === 'error') {
    return (
      <div className="alert alert-danger small d-flex align-items-center gap-2 mb-0" role="alert" data-testid="program-load-error">
        Could not load the content program. Nothing was changed.
        <button type="button" className="btn btn-outline-danger btn-sm ms-auto" onClick={reload}>Try again</button>
      </div>
    );
  }
  if (!program || !draft) return <p className="text-muted small mb-0" data-testid="program-empty">This brand has no content program.</p>;

  const set = <K extends keyof ProgramFields>(k: K, v: ProgramFields[K]) => setDraft({ ...draft, [k]: v });

  const save = async () => {
    const edit: ProgramEdit = {};
    for (const k of ['autonomy_level', 'link_placement', 'digest_time_local', 'daily_ai_cap_usd', 'approver_admin_id', 'producer_admin_ids', 'pillars', 'ctas', 'slot_grid'] as const) {
      if (JSON.stringify(draft[k] ?? null) !== JSON.stringify(program.fields[k] ?? null)) (edit as Record<string, unknown>)[k] = draft[k];
    }
    const blank = [
      ...(Number.isFinite(draft.daily_ai_cap_usd) ? [] : ['Daily AI cap']),
      ...draft.pillars.filter((p) => !Number.isFinite(p.min_per_week) || !Number.isFinite(p.max_per_week)).map((p) => p.label),
    ];
    if (blank.length) { setStatus({ tone: 'err', text: `Fill in every number before saving: ${blank.join(', ')}.` }); return; }
    if (Object.keys(edit).length === 0) { setStatus({ tone: 'ok', text: 'Nothing changed.' }); return; }
    setBusy(true);
    try {
      const r = await saveProgram(brandId, edit);
      setStatus({ tone: 'ok', text: `Saved: ${r.changed.join(', ') || 'nothing changed'}.` });
      await load();
    } catch (err) {
      setStatus({ tone: 'err', text: editErrorText(err) });
    } finally {
      setBusy(false);
    }
  };

  const times = draft.slot_grid.slot_times_local;
  return (
    <div data-testid="content-program">
      <ProgramLinkedIn brandId={brandId} onBound={() => { load().catch(() => setLoadState('error')); }} />
      <a className="btn btn-sm btn-primary mb-3" href={`/admin/marketing/brand-engine?brand=${brandId}`} data-testid="open-brand-engine">Approve this week&apos;s posts</a>
      <div className="row g-3 small">
        <div className="col-md-6">
          <h6 className="mb-2">Settings</h6>
          <label className="form-label mb-1" htmlFor="cp-am">Morning post (Central)</label>
          <input id="cp-am" className="form-control form-control-sm mb-2" value={times.am ?? ''}
            onChange={(e) => set('slot_grid', { ...draft.slot_grid, slot_times_local: { ...times, am: e.target.value } })} />
          <label className="form-label mb-1" htmlFor="cp-pm">Afternoon post (Central)</label>
          <input id="cp-pm" className="form-control form-control-sm mb-2" value={times.pm ?? ''}
            onChange={(e) => set('slot_grid', { ...draft.slot_grid, slot_times_local: { ...times, pm: e.target.value } })} />
          <label className="form-label mb-1" htmlFor="cp-digest">Evening email (Central)</label>
          <input id="cp-digest" className="form-control form-control-sm mb-2" value={draft.digest_time_local}
            onChange={(e) => set('digest_time_local', e.target.value)} />
          <fieldset className="mb-2">
            <legend className="form-label mb-1 fs-6">Autonomy level</legend>
            {[1, 2].map((n) => (
              <div className="form-check" key={n}>
                <input className="form-check-input" type="radio" id={`cp-auto-${n}`} checked={draft.autonomy_level === n}
                  onChange={() => set('autonomy_level', n as 1 | 2)} />
                <label className="form-check-label" htmlFor={`cp-auto-${n}`}>
                  {n === 1 ? '1: draft only, you post by hand' : '2: approve to post (the target)'}
                </label>
              </div>
            ))}
            <div className="form-check">
              <input className="form-check-input" type="radio" id="cp-auto-3" disabled />
              <label className="form-check-label text-muted" htmlFor="cp-auto-3">3: reserved, not built</label>
            </div>
          </fieldset>
          <label className="form-label mb-1" htmlFor="cp-link">Link placement on offer posts</label>
          <select id="cp-link" className="form-select form-select-sm mb-2" value={draft.link_placement}
            onChange={(e) => set('link_placement', e.target.value as ProgramFields['link_placement'])}>
            <option value="end_of_post">End of the post</option>
            <option value="first_comment">First comment (test mode)</option>
          </select>
          <label className="form-label mb-1" htmlFor="cp-cap">Daily AI cap (USD)</label>
          <input id="cp-cap" type="number" min={0} step="0.5" className="form-control form-control-sm mb-2" value={shown(draft.daily_ai_cap_usd)}
            onChange={(e) => set('daily_ai_cap_usd', num(e.target.value))} />
          <label className="form-label mb-1" htmlFor="cp-approver">Approver (admin id)</label>
          <input id="cp-approver" className="form-control form-control-sm mb-2" placeholder="none set" value={draft.approver_admin_id ?? ''}
            onChange={(e) => set('approver_admin_id', e.target.value.trim() || null)} />
          <label className="form-label mb-1" htmlFor="cp-producers">Video producers (admin ids, comma separated)</label>
          <input id="cp-producers" className="form-control form-control-sm mb-1" placeholder="none set" data-testid="cp-producers"
            value={producersText}
            onChange={(e) => { setProducersText(e.target.value); set('producer_admin_ids', e.target.value.split(/[\s,]+/).filter(Boolean)); }} />
          <div className="form-text mb-2">Producers see this brand's video briefs and upload the masters. They can never approve or publish. Only you or the approver can change this list.</div>
        </div>
        <div className="col-md-6">
          <h6 className="mb-2">Pillars (posts per week)</h6>
          <table className="table table-sm align-middle">
            <thead><tr><th>Pillar</th><th>Min</th><th>Max</th></tr></thead>
            <tbody>
              {draft.pillars.map((p, i) => (
                <tr key={p.key}>
                  <td>{p.label}</td>
                  {(['min_per_week', 'max_per_week'] as const).map((f) => (
                    <td key={f}><input aria-label={`${p.label} ${f}`} type="number" min={0} max={14} className="form-control form-control-sm"
                      value={shown(p[f])} onChange={(e) => set('pillars', draft.pillars.map((q, j) => (j === i ? { ...q, [f]: num(e.target.value) } : q)))} /></td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <h6 className="mb-2">Calls to action</h6>
          {Object.entries(draft.ctas).filter(([k]) => k !== 'none').map(([k, c]) => (
            <div className="mb-2" key={k}>
              <label className="form-label mb-1" htmlFor={`cp-cta-${k}`}>{k}</label>
              <input id={`cp-cta-${k}`} className="form-control form-control-sm" value={c.text}
                onChange={(e) => set('ctas', { ...draft.ctas, [k]: { ...c, text: e.target.value } })} />
              {c.destination === null && <div className="text-warning-emphasis">Destination not decided yet.</div>}
            </div>
          ))}
        </div>
      </div>

      <ProgramVoice voice={program.fields.voice} />

      <h6 className="mt-3 mb-2 small">The week ({draft.slot_grid.slots.length} slots, read-only here)</h6>
      <div className="table-responsive">
        <table className="table table-sm small" data-testid="program-grid">
          <thead><tr><th />{DAYS.map((d) => <th key={d}>{d}</th>)}</tr></thead>
          <tbody>
            {Object.keys(times).map((k) => (
              <tr key={k}>
                <th>{times[k]}</th>
                {DAYS.map((d) => {
                  const s = draft.slot_grid.slots.find((x) => x.day === d && x.slot_key === k);
                  return <td key={d}>{s ? `${s.pillar} · ${s.format}` : ''}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="d-flex align-items-center gap-2">
        <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={save} data-testid="program-save">Save changes</button>
        {status && <span className={`small ${status.tone === 'ok' ? 'text-success' : 'text-danger'}`} role="status" data-testid="program-status">{status.text}</span>}
      </div>

      <h6 className="mt-4 mb-2 small">History</h6>
      {history.length === 0 ? <p className="text-muted small">No edits yet.</p> : (
        <ul className="list-unstyled small" data-testid="program-history">
          {history.map((h) => (
            <li key={h.id} className="mb-1">
              <span className="text-muted">{new Date(h.created_at).toLocaleString('en-US', { timeZone: 'America/Chicago' })} CT</span>
              {' · '}{h.actor_admin_id ?? 'unknown'}{' · '}
              {Object.entries(h.diff).map(([f, d]) => `${f}: ${fmt(d.before)} -> ${fmt(d.after)}`).join('; ')}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
