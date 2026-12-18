import React, { useState } from 'react';
import { profileLink, type ProfileLink } from '../../../../services/brandEngineApi';
import { errorText } from './queueView';

/**
 * The tracked link for the LinkedIn profile's featured section (BE7.1, BCE-25). Most posts carry no link and point here
 * instead. The first press makes it; every later press shows the same link with its current clicks.
 */
export default function ProfileLinkCard({ brandId }: { brandId: string }) {
  const [link, setLink] = useState<ProfileLink | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const show = async () => {
    setBusy(true);
    setError(null);
    try { setLink(await profileLink(brandId)); } catch (err) { setError(errorText(err, 'Could not get the profile link. Try again.')); } finally { setBusy(false); }
  };
  const copy = async () => {
    if (!link) return;
    // No clipboard on an insecure page or when the browser refuses it: the link is on screen to copy by hand.
    try { await navigator.clipboard.writeText(link.url); setNote('Copied.'); } catch { setNote('Select the link and copy it.'); }
  };

  return (
    <section className="border rounded-3 p-3 mt-3 bg-white" data-testid="profile-link" aria-busy={busy}>
      <h2 className="h6 mb-1">Your LinkedIn profile link</h2>
      <p className="small text-secondary mb-2">Put this in your profile's featured section. Posts that are not offers carry no link, so this is where they send people.</p>
      {link ? (
        <div className="d-flex flex-wrap align-items-center gap-2">
          <code className="text-break" data-testid="profile-link-url">{link.url}</code>
          <button type="button" className="btn btn-sm btn-outline-primary be-tap" data-action="copy-profile-link" onClick={copy}>Copy</button>
          <span className="small text-secondary">{link.clicks === 1 ? '1 click' : `${link.clicks} clicks`}</span>
        </div>
      ) : (
        <button type="button" className="btn btn-sm btn-outline-primary be-tap" data-action="profile-link" disabled={busy} onClick={show}>Show my link</button>
      )}
      {note && <div className="small text-secondary mt-1" role="status">{note}</div>}
      {error && <div className="small text-danger mt-1" role="alert">{error}</div>}
    </section>
  );
}
