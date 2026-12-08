import React, { useCallback, useEffect, useState } from 'react';
import api from '../../utils/api';
import { useCoryAvailable } from '../../hooks/useCoryAvailable';

/**
 * WC2.0 (CC-20261205-sch1): the owner-only "Discord office bot" form. The bot token is sent once, sealed on the server
 * (credential vault) and never shown again: the field is a password input that is never prefilled, and the page only
 * ever shows the last 4 characters and when it was saved. The request field is `botSecret` so the admin audit log
 * redacts it. Clear removes the token and stops the live office (Release 2's kill switch).
 */
interface BotStatus { saved: boolean; last4: string | null; savedAt: string | null; guildId: string | null }
interface ApiError { response?: { data?: { error?: string } } }

const errorText = (e: unknown, fallback: string): string => (e as ApiError)?.response?.data?.error || fallback;
const when = (iso: string | null): string => (iso ? new Date(iso).toLocaleString('en-US', { timeZone: 'America/Chicago', dateStyle: 'medium', timeStyle: 'short' }) + ' CT' : '');

export default function DiscordOfficeBotPage(): React.ReactElement {
  const owner = useCoryAvailable();
  const [status, setStatus] = useState<BotStatus | null>(null);
  const [secret, setSecret] = useState('');
  const [guildId, setGuildId] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ kind: 'success' | 'danger'; text: string } | null>(null);

  const load = useCallback(async () => {
    try { const r = await api.get<BotStatus>('/api/admin/discord-office-bot'); setStatus(r.data); setGuildId(r.data.guildId || ''); }
    catch (e) { setNote({ kind: 'danger', text: errorText(e, 'The bot settings could not be read.') }); }
  }, []);
  useEffect(() => { if (owner) void load(); }, [owner, load]);

  if (!owner) return <div className="container py-4"><p className="text-muted">This page is for the owner.</p></div>;

  const act = async (fn: () => Promise<string>) => {
    setBusy(true); setNote(null);
    try { setNote({ kind: 'success', text: await fn() }); } catch (e) { setNote({ kind: 'danger', text: errorText(e, 'That did not work. Try again.') }); }
    finally { setBusy(false); }
  };
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    void act(async () => {
      const r = await api.put<BotStatus>('/api/admin/discord-office-bot', { botSecret: secret.trim(), guildId: guildId.trim() });
      setStatus(r.data); setSecret(''); // the token leaves the page as soon as it is saved
      return 'Saved.';
    });
  };
  const test = () => act(async () => {
    const r = await api.post<{ ok: true; botName: string; guildName: string }>('/api/admin/discord-office-bot/test', {});
    return `Connected: ${r.data.botName} is in ${r.data.guildName}.`;
  });
  const clear = () => act(async () => { const r = await api.delete<BotStatus>('/api/admin/discord-office-bot'); setStatus(r.data); return 'Cleared. The office shows Join links only.'; });

  return (
    <div className="container py-4" style={{ maxWidth: 640 }}>
      <h1 className="h4 mb-1">Discord office bot</h1>
      <p className="text-muted small mb-3">The read-only bot that shows who is in which Discord room on the Work Connect page. Only you can see this page.</p>
      {status?.saved
        ? <p data-testid="bot-saved" className="mb-3">Saved, last 4: <code>····{status.last4}</code>, saved {when(status.savedAt)}</p>
        : <p data-testid="bot-none" className="mb-3 text-muted">No bot saved yet.</p>}
      <form onSubmit={save} className="card card-body mb-3">
        <label className="form-label" htmlFor="bot-secret">Bot token</label>
        <input id="bot-secret" type="password" className="form-control mb-2" autoComplete="off" value={secret} onChange={(e) => setSecret(e.target.value)}
          placeholder={status?.saved ? 'Paste a new token to replace the saved one' : 'Paste the bot token'} />
        <label className="form-label" htmlFor="bot-guild">Server id</label>
        <input id="bot-guild" className="form-control mb-3" inputMode="numeric" value={guildId} onChange={(e) => setGuildId(e.target.value)} placeholder="17 to 20 digits" />
        <div className="d-flex gap-2">
          <button type="submit" className="btn btn-primary" disabled={busy || !secret.trim() || !guildId.trim()}>Save</button>
          <button type="button" className="btn btn-outline-secondary" disabled={busy || !status?.saved} onClick={() => void test()}>Test connection</button>
          <button type="button" className="btn btn-outline-danger ms-auto" disabled={busy || !status?.saved} onClick={() => void clear()}>Clear</button>
        </div>
      </form>
      {note && <div role="status" className={`alert alert-${note.kind}`}>{note.text}</div>}
    </div>
  );
}
