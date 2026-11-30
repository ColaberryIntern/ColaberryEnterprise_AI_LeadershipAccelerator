import React, { useEffect, useMemo, useState } from 'react';
import { SectionCard } from '../shell';
import { getCatalog, listCustomTools, listKnowledgeSources, saveDraft, studioErrorMessage, validateContent, type AgentVersion, type CatalogVoice, type ValidateResult, type VersionContent } from '../../../services/voiceStudioApi';
import { lineDiff } from './voiceStudioFormat';

/**
 * Draft editor (VS3.3). Edits never change an existing version: Save creates a new DRAFT (the same
 * content twice returns the same draft). Validate is a dry run on the server: schema, the rendered
 * call (system prompt + greeting) and the tools the call would actually get. The diff is against the
 * agent's active (published) version.
 */
export const KNOWN_TOOLS = ['next_open_strategy_slots', 'admissions_knowledge', 'agent_knowledge', 'transfer_to_human'] as const;
/** AB1.2: Maya's admissions base; AB3.2 adds the console's own sources (loaded from the server). And the languages offered. */
export const KB_SOURCES = ['admissions_knowledge'] as const;
export const LANGUAGES = ['en-US', 'es-US', 'en-GB'] as const;

/** AB3.3: "name = default" lines to variables, or null if a line is malformed. Pure. */
export function parseVars(text: string): Array<{ name: string; default: string }> | null {
  const out: Array<{ name: string; default: string }> = [];
  for (const line of text.split('\n').map((l) => l.trim()).filter(Boolean)) {
    const m = line.match(/^([a-z_]{1,40})\s*=\s*(.{0,200})$/);
    if (!m || m[1] === 'prompt' || out.some((x) => x.name === m[1])) return null;
    out.push({ name: m[1], default: m[2].trim() });
  }
  return out.length <= 10 ? out : null;
}

export function contentOf(v: AgentVersion): VersionContent {
  return {
    prompt: v.prompt, first_message: v.first_message, disclosure: v.disclosure, kb_refs: v.kb_refs, tool_permissions: v.tool_permissions,
    engine: v.engine, engine_config: v.engine_config, voice_id: v.voice_id, language: v.language, safety_policy: v.safety_policy, max_call_seconds: v.max_call_seconds,
  };
}

interface Props {
  profileId: string;
  base: AgentVersion;
  active: AgentVersion | null;
  onSaved: () => void;
}

export default function VersionEditor({ profileId, base, active, onSaved }: Props): React.ReactElement {
  const [draft, setDraft] = useState<VersionContent>(() => contentOf(base));
  const [result, setResult] = useState<ValidateResult | null>(null);
  const [message, setMessage] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [voices, setVoices] = useState<CatalogVoice[]>([]);
  useEffect(() => { getCatalog().then(setVoices).catch(() => setVoices([])); }, []); // no catalog = server default only
  const [sources, setSources] = useState<string[]>([]);
  useEffect(() => { listKnowledgeSources().then((s) => setSources(s.map((x) => x.source_key))).catch(() => setSources([])); }, []); // AB3.2: none loaded = Maya's base only
  const [customTools, setCustomTools] = useState<string[]>([]);
  useEffect(() => { listCustomTools(profileId).then((r) => setCustomTools(r.tools.filter((t) => t.status === 'active').map((t) => t.name))).catch(() => setCustomTools([])); }, [profileId]); // AB3.1
  const [varsText, setVarsText] = useState(() => (draft.engine_config.variables ?? []).map((v) => `${v.name} = ${v.default}`).join('\n'));
  const toolChoices = [...new Set<string>([...KNOWN_TOOLS, ...customTools, ...draft.tool_permissions])];
  const kbChoices = [...new Set<string>([...KB_SOURCES, ...sources, ...draft.kb_refs])];
  const diff = useMemo(() => (active ? lineDiff(active.prompt, draft.prompt) : []), [active, draft.prompt]);
  const changed = diff.filter((d) => d.kind !== 'same').length;

  const set = <K extends keyof VersionContent>(k: K, v: VersionContent[K]) => { setDraft((d) => ({ ...d, [k]: v })); setResult(null); };
  const toggleTool = (t: string) => set('tool_permissions', draft.tool_permissions.includes(t) ? draft.tool_permissions.filter((x) => x !== t) : [...draft.tool_permissions, t]);

  const run = async (fn: () => Promise<void>) => { setBusy(true); setMessage(null); try { await fn(); } finally { setBusy(false); } };
  const validate = () => run(async () => {
    try { setResult(await validateContent(profileId, draft)); } catch (e) { setMessage({ tone: 'danger', text: studioErrorMessage(e, 'Validation could not run. Try again.') }); }
  });
  const save = () => run(async () => {
    try {
      const r = await saveDraft(profileId, draft);
      setMessage({ tone: 'success', text: r.created ? `Saved as draft version ${r.version.version}. It needs a second person to approve it.` : `No change: this content is already version ${r.version.version}.` });
      onSaved();
    } catch (e) { setMessage({ tone: 'danger', text: studioErrorMessage(e, 'The draft was not saved. Try again.') }); }
  });

  return (
    <SectionCard title={`Edit, starting from version ${base.version}`} icon="edit-2-line">
      <div className="mb-3">
        <label className="form-label small fw-semibold" htmlFor="vs-prompt">Prompt</label>
        <textarea id="vs-prompt" className="form-control form-control-sm font-monospace" rows={8} value={draft.prompt} onChange={(e) => set('prompt', e.target.value)} />
        {draft.engine_config.promptShell && <div className="form-text">This agent is a prompt-only shell: {'{prompt}'} is replaced by each call's own script, and a call without one is refused.</div>}
      </div>
      <div className="row g-3 mb-3">
        <div className="col-md-6">
          <label className="form-label small fw-semibold" htmlFor="vs-first">First message</label>
          <input id="vs-first" className="form-control form-control-sm" value={draft.first_message ?? ''} onChange={(e) => set('first_message', e.target.value || null)} />
        </div>
        <div className="col-md-6">
          <label className="form-label small fw-semibold" htmlFor="vs-disclosure">AI disclosure (required)</label>
          <input id="vs-disclosure" className="form-control form-control-sm" value={draft.disclosure} onChange={(e) => set('disclosure', e.target.value)} />
        </div>
      </div>
      <fieldset className="mb-3">
        <legend className="form-label small fw-semibold">Call settings</legend>
        <div className="row g-3">
          <div className="col-md-4">
            <label className="form-label small" htmlFor="vs-engine">Engine</label>
            <select id="vs-engine" className="form-select form-select-sm" value={draft.engine}
              onChange={(e) => { const engine = e.target.value as VersionContent['engine']; setDraft((d) => ({ ...d, engine, voice_id: null })); setResult(null); }}>
              <option value="conversation_relay">Engine A: Relay and OpenAI</option>
              <option value="openai_realtime">Engine B: OpenAI Realtime (test calls only)</option>
            </select>
          </div>
          <div className="col-md-4">
            <label className="form-label small" htmlFor="vs-voice">Voice</label>
            <select id="vs-voice" className="form-select form-select-sm" value={draft.voice_id ?? ''} onChange={(e) => set('voice_id', e.target.value || null)}>
              <option value="">Server default</option>
              {voices.filter((x) => x.engine === draft.engine).map((x) => <option key={x.id} value={x.id}>{x.label}{x.recommended ? ' (recommended)' : ''}</option>)}
              {draft.voice_id && !voices.some((x) => x.id === draft.voice_id) && <option value={draft.voice_id}>{draft.voice_id} (not in the catalog)</option>}
            </select>
            <div className="form-text">Listen to voices in the Voice Lab tab.</div>
          </div>
          <div className="col-md-4">
            <label className="form-label small" htmlFor="vs-lang">Language</label>
            <select id="vs-lang" className="form-select form-select-sm" value={draft.language} onChange={(e) => set('language', e.target.value)}>
              {[...new Set<string>([...LANGUAGES, draft.language])].map((l) => <option key={l} value={l}>{l}</option>)}
            </select>
          </div>
          <div className="col-md-4">
            <label className="form-label small" htmlFor="vs-max">Longest call (minutes)</label>
            <input id="vs-max" type="number" min={1} max={60} className="form-control form-control-sm" style={{ maxWidth: 120 }}
              value={Math.round(draft.max_call_seconds / 60)} onChange={(e) => set('max_call_seconds', Math.min(3600, Math.max(60, Math.round(Number(e.target.value) || 1) * 60)))} />
          </div>
          <div className="col-md-4">
            <label className="form-label small" htmlFor="vs-tools-max">Most lookups per call</label>
            <input id="vs-tools-max" type="number" min={0} max={20} className="form-control form-control-sm" style={{ maxWidth: 120 }} aria-describedby="vs-tools-max-help"
              value={draft.safety_policy.maxToolCallsPerCall} onChange={(e) => set('safety_policy', { ...draft.safety_policy, maxToolCallsPerCall: Math.min(20, Math.max(0, Math.round(Number(e.target.value) || 0))) })} />
            <div id="vs-tools-max-help" className="form-text">0 to 20. Past it, the agent offers a follow-up instead.</div>
          </div>
          <div className="col-md-8">
            <span className="form-label small d-block">Knowledge sources</span>
            {kbChoices.map((k) => (
              <div className="form-check form-check-inline" key={k}>
                <input className="form-check-input" type="checkbox" id={`vs-kb-${k}`} checked={draft.kb_refs.includes(k)}
                  onChange={() => set('kb_refs', draft.kb_refs.includes(k) ? draft.kb_refs.filter((x) => x !== k) : [...draft.kb_refs, k])} />
                <label className="form-check-label small font-monospace" htmlFor={`vs-kb-${k}`}>{k}</label>
              </div>
            ))}
          </div>
        </div>
      </fieldset>
      <fieldset className="mb-3">
        <legend className="form-label small fw-semibold">Call variables</legend>
        <label className="form-label small" htmlFor="vs-vars">One per line as name = default. Use {'{name}'} in the prompt or the first message.</label>
        <textarea id="vs-vars" className="form-control form-control-sm font-monospace" rows={3} value={varsText} aria-describedby="vs-vars-help"
          onChange={(e) => { setVarsText(e.target.value); const v = parseVars(e.target.value); if (v) set('engine_config', { ...draft.engine_config, variables: v.length ? v : undefined }); }} />
        <div id="vs-vars-help" className="form-text">{parseVars(varsText) ? 'Each call fills these from its own values, else the default.' : 'Use lowercase names (letters and _), one "name = default" per line.'}</div>
      </fieldset>
      <fieldset className="mb-3">
        <legend className="form-label small fw-semibold">Tools this version may use</legend>
        <div className="d-flex flex-wrap gap-3">
          {toolChoices.map((t) => (
            <div className="form-check" key={t}>
              <input className="form-check-input" type="checkbox" id={`vs-tool-${t}`} checked={draft.tool_permissions.includes(t)} onChange={() => toggleTool(t)} />
              <label className="form-check-label small font-monospace" htmlFor={`vs-tool-${t}`}>{t}</label>
            </div>
          ))}
        </div>
        <div className="form-text">A tool also needs a grant for this agent and must be read-only; Validate shows what a call would really get.</div>
      </fieldset>

      {active && (
        <details className="mb-3" data-testid="diff">
          <summary className="small">Changes to the prompt against the active version {active.version}: {changed === 0 ? 'none' : `${changed} line${changed === 1 ? '' : 's'}`}</summary>
          <pre className="small bg-light border rounded p-2 mt-2 mb-0" style={{ maxHeight: 240, overflow: 'auto' }}>
            {diff.map((d, i) => <div key={i} className={d.kind === 'added' ? 'text-success' : d.kind === 'removed' ? 'text-danger' : 'text-muted'}>{d.kind === 'added' ? '+ ' : d.kind === 'removed' ? '- ' : '  '}{d.text}</div>)}
          </pre>
        </details>
      )}

      <div className="d-flex flex-wrap gap-2 mb-2">
        <button type="button" className="btn btn-sm btn-outline-primary" disabled={busy} onClick={() => { void validate(); }}>Validate</button>
        <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={() => { void save(); }}>Save as draft</button>
      </div>
      <div role="status" aria-live="polite">
        {message && <div className={`alert alert-${message.tone} small mb-2`}>{message.text}</div>}
        {result && !result.valid && (
          <div className="alert alert-warning small mb-0" data-testid="validate-issues"><strong>Not valid yet:</strong><ul className="mb-0">{result.issues.map((x) => <li key={x}>{x}</li>)}</ul></div>
        )}
        {result && result.valid && (
          <div className="small" data-testid="validate-ok">
            <p className="mb-1"><strong>Valid.</strong> Content hash <code>{result.hash.slice(0, 12)}</code>.</p>
            <p className="mb-1">Tools a call would get: {result.tools.allowed.length ? result.tools.allowed.map((t) => <code key={t} className="me-1">{t}</code>) : 'none'}</p>
            {result.tools.denied.length > 0 && <p className="mb-1 text-muted">Not available: {result.tools.denied.map((d) => `${d.name} (${d.reason.replace(/_/g, ' ')})`).join(', ')}</p>}
            {result.preview.ok ? <p className="mb-0">The call opens with: <em>{result.preview.greeting}</em></p> : <p className="mb-0 text-warning">Preview: {result.preview.reason.replace(/_/g, ' ')}</p>}
          </div>
        )}
      </div>
    </SectionCard>
  );
}
