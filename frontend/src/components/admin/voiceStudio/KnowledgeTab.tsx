import React, { useCallback, useEffect, useState } from 'react';
import { EmptyState, SectionCard } from '../shell';
import KnowledgeImportPanel from './KnowledgeImportPanel';
import KnowledgeTryQuestion from './KnowledgeTryQuestion';
import KnowledgeTopicGroup from './KnowledgeTopicGroup';
import KnowledgeEntryRow, { type Editing } from './KnowledgeEntryRow';
import { groupByTopic } from './knowledgeTopics';
import {
  addKnowledgeEntry, changeKnowledgeEntry, createKnowledgeSource, listKnowledgeEntries, listKnowledgeSources, statusOf, studioErrorMessage,
  type KnowledgeEntry, type KnowledgeSource,
} from '../../../services/voiceStudioApi';

/**
 * Knowledge (AB3.2): the answers an agent may look up on a call. A source holds approved entries; an agent
 * searches a source only when its version lists it under Knowledge sources (and the agent_knowledge tool).
 * Retired entries are never used. Any admin can read; adding, editing and retiring need a full admin, and
 * every change is recorded. Admissions answers live in Maya's own base, not here. The answers card says which
 * agents read the source on calls, offers "Try a question" (the call's own lookup), and groups answers by topic
 * (open while there are few, collapsed once there are many), with retired answers in their own closed group.
 */
const OPEN_ALL_UP_TO = 10;
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const keyFrom = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^[^a-z]+/, '').slice(0, 40);

export default function KnowledgeTab(): React.ReactElement {
  const [sources, setSources] = useState<KnowledgeSource[] | null>(null);
  const [off, setOff] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [entries, setEntries] = useState<KnowledgeEntry[]>([]);
  const [msg, setMsg] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [newName, setNewName] = useState('');
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [editing, setEditing] = useState<Editing>(null);
  const [open, setOpen] = useState<Set<string> | null>(null); // null = the default for this many answers

  const load = useCallback(() => {
    listKnowledgeSources().then((s) => { setSources(s); setOff(false); setSelected((cur) => cur ?? s[0]?.source_key ?? null); })
      .catch((e) => { if (statusOf(e) === 404) setOff(true); else setMsg({ tone: 'danger', text: studioErrorMessage(e, 'Knowledge sources could not be loaded.') }); });
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { setOpen(null); if (selected) listKnowledgeEntries(selected).then(setEntries).catch(() => setEntries([])); }, [selected]);

  const run = async (fn: () => Promise<string>, fallback: string) => {
    setBusy(true); setMsg(null);
    try { setMsg({ tone: 'success', text: await fn() }); } catch (e) {
      setMsg({ tone: 'danger', text: statusOf(e) === 403 ? 'Changing knowledge needs a full administrator.' : studioErrorMessage(e, fallback) });
    } finally { setBusy(false); }
  };
  const createSource = (e: React.FormEvent) => { e.preventDefault(); void run(async () => {
    const key = keyFrom(newName);
    const r = await createKnowledgeSource(key, newName.trim());
    setNewName(''); load(); setSelected(key);
    return r.created ? `Source "${newName.trim()}" created. Add answers to it, then list it in an agent version.` : 'That source already exists.';
  }, 'The source was not created.'); };
  const addEntry = (e: React.FormEvent) => { e.preventDefault(); void run(async () => {
    await addKnowledgeEntry(selected!, title.trim(), content.trim());
    setTitle(''); setContent(''); setEntries(await listKnowledgeEntries(selected!)); load();
    return 'Answer added. The next call of an agent using this source can find it.';
  }, 'The answer was not added.'); };
  const saveEdit = (en: KnowledgeEntry) => run(async () => {
    await changeKnowledgeEntry(en.source_key, en.id, { title: editing!.title.trim(), content: editing!.content.trim() });
    setEditing(null); setEntries(await listKnowledgeEntries(en.source_key));
    return `"${editing!.title.trim()}" updated. The next call uses the new wording.`;
  }, 'The answer was not changed.');
  const setStatus = (en: KnowledgeEntry, status: 'active' | 'retired') => run(async () => {
    await changeKnowledgeEntry(en.source_key, en.id, { status });
    setEntries(await listKnowledgeEntries(en.source_key)); load();
    return status === 'retired' ? `"${en.title}" retired: calls no longer use it.` : `"${en.title}" is active again.`;
  }, 'The answer was not changed.');

  const active = entries.filter((e) => e.status === 'active');
  const retired = entries.filter((e) => e.status !== 'active');
  const groups = [
    ...groupByTopic(active).map((g) => ({ id: slug(g.topic), title: g.topic, items: g.items })),
    ...(retired.length ? [{ id: 'retired', title: 'Retired', items: retired }] : []),
  ];
  const isOpen = (id: string) => (open ? open.has(id) : id !== 'retired' && active.length <= OPEN_ALL_UP_TO);
  const flip = (id: string) => setOpen(new Set(groups.map((g) => g.id).filter((g) => (g === id ? !isOpen(g) : isOpen(g)))));

  if (off) return <EmptyState icon="toggle-line" title="Voice Studio is switched off on this server" description="An administrator turns it on with VOICE_STUDIO_UI_ENABLED. Calls are not affected either way." />;
  if (!sources) return <div className="text-center py-5"><div className="spinner-border text-primary" role="status"><span className="visually-hidden">Loading</span></div></div>;

  return (
    <div className="row g-3">
      <div className="col-12" role="status" aria-live="polite">{msg && <div className={`alert alert-${msg.tone} small mb-0`} data-testid="kb-msg">{msg.text}</div>}</div>
      <div className="col-lg-4">
        <SectionCard title="Sources" icon="book-2-line" subtitle="An agent reads a source only if its version lists it.">
          {sources.length === 0 ? <p className="small text-muted" data-testid="kb-none">No sources yet.</p> : (
            <div className="d-grid gap-1 mb-3" role="list" aria-label="Knowledge sources">
              {sources.map((s) => (
                <div role="listitem" key={s.source_key}>
                  <button type="button" aria-current={s.source_key === selected} className={`btn btn-sm w-100 text-start ${s.source_key === selected ? 'btn-primary' : 'btn-outline-secondary'}`} onClick={() => setSelected(s.source_key)}>
                    {s.name} <span className="small">({s.entries} active)</span>
                  </button>
                </div>
              ))}
            </div>
          )}
          <form onSubmit={createSource} aria-label="New knowledge source">
            <label className="form-label small" htmlFor="kb-new">New source</label>
            <div className="d-flex gap-2">
              <input id="kb-new" className="form-control form-control-sm" required minLength={3} maxLength={120} value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Program policies" />
              <button type="submit" className="btn btn-sm btn-outline-primary" disabled={busy || keyFrom(newName).length < 2}>Create</button>
            </div>
          </form>
        </SectionCard>
      </div>
      <div className="col-lg-8">
        {selected && (
          <SectionCard title={`Answers in ${sources.find((s) => s.source_key === selected)?.name ?? selected}`} icon="file-list-3-line">
            <ReadBy source={sources.find((s) => s.source_key === selected)} />
            <KnowledgeImportPanel key={selected} sourceKey={selected} onApplied={() => { listKnowledgeEntries(selected).then(setEntries).catch(() => setEntries([])); load(); }} />
            <KnowledgeTryQuestion key={`try-${selected}`} sourceKey={selected} />
            {entries.length === 0 ? <p className="small text-muted" data-testid="kb-entries-none">No answers yet.</p> : (
              <div className="mb-3" data-testid="kb-entries">
                {groups.map((g) => (
                  <KnowledgeTopicGroup key={g.id} id={`answers-${g.id}`} title={g.title} count={g.items.length} open={isOpen(g.id)} onToggle={() => flip(g.id)}
                    note={g.id === 'retired' ? 'Calls never use retired answers.' : undefined}>
                    {g.items.map((en) => <KnowledgeEntryRow key={en.id} en={en} editing={editing} setEditing={setEditing} busy={busy} onSave={(x) => { void saveEdit(x); }} onStatus={(x, st) => { void setStatus(x, st); }} />)}
                  </KnowledgeTopicGroup>
                ))}
              </div>
            )}
            <form onSubmit={addEntry} aria-label="Add an answer">
              <div className="mb-2"><label className="form-label small" htmlFor="kb-title">Question or topic</label>
                <input id="kb-title" className="form-control form-control-sm" required minLength={3} maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} /></div>
              <div className="mb-2"><label className="form-label small" htmlFor="kb-content">Approved answer</label>
                <textarea id="kb-content" className="form-control form-control-sm" rows={3} required minLength={10} maxLength={4000} value={content} onChange={(e) => setContent(e.target.value)} /></div>
              <button type="submit" className="btn btn-sm btn-primary" disabled={busy}>Add answer</button>
            </form>
          </SectionCard>
        )}
      </div>
    </div>
  );
}

/** Which agents can look this source up on a call: those whose LIVE version lists it. */
function ReadBy({ source }: { source?: KnowledgeSource }): React.ReactElement | null {
  if (!source?.read_by) return null;
  return source.read_by.length === 0 ? (
    <p className="small text-warning-emphasis mb-2" data-testid="kb-read-by">
      No agent reads this source on calls yet. List it under Knowledge sources in an agent version, then publish that version.
    </p>
  ) : (
    <p className="small mb-2" data-testid="kb-read-by">
      <i className="ri-links-line me-1" aria-hidden="true" />Read on calls by {source.read_by.map((a) => `${a.name} (live version ${a.version})`).join(', ')}.
      {source.read_by[0]?.id && <> <a href={`/admin/voice-studio/lab?agent=${encodeURIComponent(source.read_by[0].id)}`} data-testid="kb-practice-link">Practice with {source.read_by.length === 1 ? 'this agent' : source.read_by[0].name} in Voice Lab</a></>}
    </p>
  );
}
