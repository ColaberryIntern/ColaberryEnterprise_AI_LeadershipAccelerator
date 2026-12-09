import React, { useCallback, useEffect, useState } from 'react';
import api from '../../utils/api';
import { useCoryAvailable } from '../../hooks/useCoryAvailable';

/**
 * WC2.0 (CC-20261205-sch1): the owner-only "Discord office bot" form. The bot token is sent once, sealed on the server
 * (credential vault) and never shown again: the field is a password input that is never prefilled, and the page only
 * ever shows the last 4 characters and when it was saved. The request field is `botSecret` so the admin audit log
 * redacts it. Clear removes the token and stops the live office (Release 2's kill switch).
 *
 * WC3.1b: the GET also carries the gateway's state. When Discord refused the token (or the bot's settings) the gateway
 * stops for good, and this page says so, so the owner can paste a new token and save (a save restarts the gateway).
 * Save and Clear answer without it (the restart runs after the answer); "Check status" reads it again.
 */
export type GatewayState = 'dormant' | 'connecting' | 'live' | 'breaker_open' | 'stopped' | 'failed_auth' | 'failed_config';
interface BotStatus { saved: boolean; last4: string | null; savedAt: string | null; guildId: string | null; internRoleId?: string | null; gateway?: { state: GatewayState; closeCode: number | null } }

/** Pure: the one line the page shows for the gateway's state, or null when there is nothing to say. */
export function gatewayLine(g: BotStatus['gateway']): { kind: 'success' | 'danger' | 'warning' | 'secondary'; text: string } | null {
  if (!g) return null;
  const code = g.closeCode === null ? '' : ` (close code ${g.closeCode})`;
  switch (g.state) {
    case 'failed_auth': return { kind: 'danger', text: g.closeCode === 4004
      ? `Discord refused the bot token${code}, so the live view is off. Paste a new token and save to try again.`
      : `Discord refused the bot's connection${code}, so the live view is off. Check the bot, then save again.` };
    case 'failed_config': return { kind: 'danger', text: `Discord refused the bot's settings${code}, so the live view is off. Check the bot's intents in the Discord developer portal, then save again.` };
    case 'live': return { kind: 'success', text: 'Live: the office shows who is in each room.' };
    case 'connecting': return { kind: 'secondary', text: 'Connecting to Discord...' };
    case 'breaker_open': return { kind: 'warning', text: 'Discord is not answering. The bot tries again every 10 minutes.' };
    default: return null;
  }
}
interface ApiError { response?: { data?: { error?: string } } }

const errorText = (e: unknown, fallback: string): string => (e as ApiError)?.response?.data?.error || fallback;
const when = (iso: string | null): string => (iso ? new Date(iso).toLocaleString('en-US', { timeZone: 'America/Chicago', dateStyle: 'medium', timeStyle: 'short' }) + ' CT' : '');

export default function DiscordOfficeBotPage(): React.ReactElement {
  const owner = useCoryAvailable();
  const [status, setStatus] = useState<BotStatus | null>(null);
  const [secret, setSecret] = useState('');
  const [guildId, setGuildId] = useState('');
  const [internRoleId, setInternRoleId] = useState(''); // WC3.3-a: optional; empty = room audiences stay as seeded
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ kind: 'success' | 'danger'; text: string } | null>(null);

  const load = useCallback(async () => {
    try { const r = await api.get<BotStatus>('/api/admin/discord-office-bot'); setStatus(r.data); setGuildId(r.data.guildId || ''); setInternRoleId(r.data.internRoleId || ''); }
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
      const role = internRoleId.trim();
      const r = await api.put<BotStatus>('/api/admin/discord-office-bot', { botSecret: secret.trim(), guildId: guildId.trim(), ...(role ? { internRoleId: role } : {}) });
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
      {status?.saved && (() => {
        const line = gatewayLine(status.gateway);
        return (
          <div className="d-flex align-items-start gap-2 mb-3">
            {line && <div data-testid="bot-gateway" role="status" className={`alert alert-${line.kind} mb-0 flex-grow-1 py-2`}>{line.text}</div>}
            <button type="button" className="btn btn-link btn-sm ms-auto" disabled={busy} onClick={() => void load()}>Check status</button>
          </div>
        );
      })()}
      <form onSubmit={save} className="card card-body mb-3">
        <label className="form-label" htmlFor="bot-secret">Bot token</label>
        <input id="bot-secret" type="password" className="form-control mb-2" autoComplete="off" value={secret} onChange={(e) => setSecret(e.target.value)}
          placeholder={status?.saved ? 'Paste a new token to replace the saved one' : 'Paste the bot token'} />
        <label className="form-label" htmlFor="bot-guild">Server id</label>
        <input id="bot-guild" className="form-control mb-3" inputMode="numeric" value={guildId} onChange={(e) => setGuildId(e.target.value)} placeholder="17 to 20 digits" />
        <label className="form-label" htmlFor="bot-intern-role">Intern role id <span className="text-muted small">(optional)</span></label>
        <input id="bot-intern-role" className="form-control mb-1" inputMode="numeric" value={internRoleId} onChange={(e) => setInternRoleId(e.target.value)} placeholder="17 to 20 digits" aria-describedby="bot-intern-role-help" />
        <p id="bot-intern-role-help" className="form-text mt-0 mb-3">The Discord role your interns hold. Rooms that role can see are shown to interns; leave it empty to keep the rooms as they are.</p>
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
