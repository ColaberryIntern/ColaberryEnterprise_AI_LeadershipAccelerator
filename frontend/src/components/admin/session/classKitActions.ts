import api from '../../../utils/api';

/**
 * Present and the teaching guide, shared by the Accelerator sessions table and the Studio class
 * workspace (WL4.3) so both open the deck the same way.
 *
 * Present opens the tab synchronously (inside the click, so pop-up blockers allow it), then writes the
 * kit-doc into it; the server injects the live connection for 'live' and leaves it off for 'rehearse'.
 */
type Toast = (message: string, tone: 'success' | 'error') => void;
const slug = (title: string) => (title || 'session').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);

export async function openKitDeck(sessionId: string, mode: 'live' | 'rehearse', toast: Toast): Promise<void> {
  const w = window.open('', '_blank');
  if (!w) { toast('Allow pop-ups to open the Class Kit deck', 'error'); return; }
  const label = mode === 'rehearse' ? 'Rehearsal (live sync off)' : 'Class Kit';
  w.document.write(`<!doctype html><title>Loading…</title><body style="font-family:system-ui,sans-serif;padding:2rem;color:#334">Loading the ${label}…</body>`);
  try {
    const q = mode === 'rehearse' ? '?mode=rehearse' : '';
    const res = await api.get(`/api/admin/accelerator/sessions/${sessionId}/kit-doc${q}`, { responseType: 'text' });
    w.document.open();
    w.document.write(res.data as string);
    w.document.close();
  } catch {
    try { w.document.body.innerHTML = '<div style="font-family:system-ui,sans-serif;padding:2rem;color:#c00">Could not load the Class Kit. Close this tab and try again.</div>'; } catch { /* window may be gone */ }
    toast('Failed to open the Class Kit deck', 'error');
  }
}

/** Download the teaching guide: it is read before class, often on another device, so it lands in Downloads. */
export async function downloadTeachingGuide(sessionId: string, title: string, toast: Toast): Promise<void> {
  try {
    const res = await api.get(`/api/admin/accelerator/sessions/${sessionId}/teaching-guide`, { responseType: 'text' });
    const blob = new Blob([res.data as string], { type: 'text/html' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `teaching-guide-${slug(title)}.html`;
    a.click();
    URL.revokeObjectURL(a.href);
    toast('Downloaded the teaching guide', 'success');
  } catch { toast('Failed to download the teaching guide', 'error'); }
}
