import React, { useCallback, useEffect, useState } from 'react';
import portalApi from '../../utils/portalApi';

/**
 * BadgeLinkField — record the PUBLIC Claude Academy badge link beside the
 * uploaded badge image.
 *
 * WHY IT IS OPTIONAL AND DOES NOT COMPLETE THE CARD: an uploaded image can be
 * edited, so a link on Anthropic's own domain is better evidence for whoever
 * reviews it. But we never fetch the link, so on its own it proves less than
 * the upload, which is checked by a model. Completing the card on a link we
 * have not read would be a downgrade dressed up as a feature. The copy here
 * says exactly that, so no student thinks pasting a link finishes the card.
 *
 * NOT EVERY STUDENT HAS ONE: a badge from a private course has no public link,
 * in Academy's own words. This field is therefore additive and never a gate.
 *
 * Its own component rather than more lines in SkillsJarPanel, which is already
 * rendering two upload modes and a share row.
 */

interface BadgeLinkStatus {
  url: string | null;
  verification: string | null;
  first_submitted_at: string | null;
}

interface Props {
  cardId: string;
  /** Admin preview: render the explanation, never call the API. */
  preview?: boolean;
}

const BadgeLinkField: React.FC<Props> = ({ cardId, preview }) => {
  const [saved, setSaved] = useState<string | null>(null);
  const [value, setValue] = useState('');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (preview) return;
    try {
      const r = await portalApi.get(`/api/portal/runtime/cards/${cardId}/badge-link`);
      setSaved(((r.data || {}) as BadgeLinkStatus).url || null);
    } catch { /* nothing recorded yet */ }
  }, [cardId, preview]);

  useEffect(() => { setSaved(null); setValue(''); setError(null); setOpen(false); load(); }, [cardId, load]);

  const submit = async () => {
    if (preview || busy) return;
    setBusy(true); setError(null);
    try {
      const r = await portalApi.post(`/api/portal/runtime/cards/${cardId}/badge-link`, { url: value.trim() });
      setSaved(((r.data || {}) as BadgeLinkStatus).url || null);
      setValue(''); setOpen(false);
    } catch (err: any) {
      // The server's message is the useful one: it names the button to press.
      setError(err?.response?.data?.error || 'Could not save that link — please try again.');
    } finally { setBusy(false); }
  };

  if (preview) {
    return (
      <div className="tld-note" style={{ marginTop: 10 }}>
        Students can also record the <b>public badge link</b> from Claude Academy here. It is kept as
        evidence a reviewer can open, and does not complete the card on its own.
      </div>
    );
  }

  if (saved && !open) {
    return (
      <div className="tld-note" style={{ marginTop: 10 }}>
        <b>Badge link on file:</b>{' '}
        <a href={saved} target="_blank" rel="noreferrer">{saved}</a>
        <button
          type="button"
          className="tl-btn ghost"
          style={{ marginLeft: 8, padding: '2px 8px', fontSize: 12 }}
          onClick={() => { setOpen(true); setValue(saved); }}
        >
          Replace
        </button>
      </div>
    );
  }

  if (!open) {
    return (
      <button
        type="button"
        className="tl-btn ghost"
        style={{ marginTop: 10, padding: '4px 10px', fontSize: 13 }}
        onClick={() => setOpen(true)}
      >
        + Add your public badge link (optional)
      </button>
    );
  }

  return (
    <div className="tld-upload" style={{ marginTop: 10 }}>
      <div className="tld-uplab">Your public badge link</div>
      <p className="tld-desc muted" style={{ margin: '0 0 10px', fontSize: 13 }}>
        On Claude Academy, open your badge and press <b>Copy link</b> under <b>Badge actions</b>, then paste
        it here. That link proves the badge is yours to anyone who opens it. It is stored alongside your
        upload and does not complete the card by itself. If your course was private it has no public link,
        and the upload is all you need.
      </p>
      <input
        type="url"
        className="tld-linkinput"
        value={value}
        onChange={(e) => { setValue(e.target.value); setError(null); }}
        onKeyDown={(e) => { if (e.key === 'Enter') submit(); }}
        placeholder="https://academy.claude.com/verify/..."
        aria-label="Your public Claude Academy badge link"
        disabled={busy}
      />
      <div className="tld-sharerow" style={{ marginTop: 8 }}>
        <button type="button" className="tl-btn primary" onClick={submit} disabled={busy || !value.trim()}>
          {busy ? 'Saving…' : 'Save link'}
        </button>
        <button type="button" className="tl-btn ghost" onClick={() => { setOpen(false); setError(null); setValue(''); }} disabled={busy}>
          Cancel
        </button>
      </div>
      {error && <div className="tld-certmsg err" role="alert">✗ {error}</div>}
    </div>
  );
};

export default BadgeLinkField;
