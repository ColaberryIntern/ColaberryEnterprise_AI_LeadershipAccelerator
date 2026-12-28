import React, { useEffect, useRef, useState } from 'react';

/**
 * "Share my QR code" on /ali (asked 2026-12-28): the visitor opens Ali's QR on their own phone so the person next to
 * them can scan it, then goes back to the card. It covers the card instead of leaving it, so the visit, the answer
 * typed so far and the scroll position stay as they were. The QR encodes <site>/ali?s=share (SHARE_QR_SRC), so a card
 * opened from a share can be told apart from one opened from Ali's own phone (?s=phone). Back is a real browser step
 * (the page sets #qr), so the phone's own back key returns to the card too.
 */
export const SHARE_QR_SRC = '/api/ali/qr?for=share';

interface Props { name: string; onBack: () => void }

export default function QrShare({ name, onBack }: Props): React.ReactElement {
  const [failed, setFailed] = useState(false);
  const backRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    backRef.current?.focus();
    const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape') onBack(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onBack]);

  return (
    <section className="ac-qrmain ac-qrshare" role="dialog" aria-modal="true" aria-labelledby="ac-qrshare-h">
      <button ref={backRef} type="button" className="ac-back" onClick={onBack}>
        <i className="ri-arrow-left-line" aria-hidden="true" />Back to the card
      </button>
      <h2 id="ac-qrshare-h">{name}</h2>
      <div className="ac-qrbox">
        {failed ? (
          <p role="alert">The QR code did not load. Check your connection and try again.</p>
        ) : (
          <img src={SHARE_QR_SRC} alt={`QR code that opens ${name}'s card`} width={280} height={280} onError={() => setFailed(true)} />
        )}
      </div>
      <p className="ac-qrline">Scan to get my card</p>
      <p className="ac-qrurl">enterprise.colaberry.ai/ali</p>
    </section>
  );
}
