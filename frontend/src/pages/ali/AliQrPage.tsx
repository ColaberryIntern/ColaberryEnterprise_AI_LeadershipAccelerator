import React, { useEffect, useState } from 'react';
import './aliCard.css';

/**
 * /ali/qr: Ali's QR to hold up when he has no printed cards (asked 2026-12-26). One screen, nothing to tap: his name,
 * a large QR and one line. The QR comes from /api/ali/qr and encodes only <site>/ali?s=phone, the public card.
 * Bookmark it or add it to the phone's home screen. Standalone like /ali: no site chrome, no tracker.
 */
export const QR_SRC = '/api/ali/qr';

export default function AliQrPage(): React.ReactElement {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const previous = document.title;
    document.title = 'Ali Muwwakkil: scan for my card';
    return () => { document.title = previous; };
  }, []);

  return (
    <div className="ali-card ac-qrpage">
      <main className="ac-qrmain">
        <h1>Ali Muwwakkil</h1>
        <p className="ac-role">Managing Director and Forward Deployed Engineer</p>
        <div className="ac-qrbox">
          {failed ? (
            <p role="alert">The QR code did not load. Check your connection and reload.</p>
          ) : (
            <img src={QR_SRC} alt="QR code that opens Ali Muwwakkil's card" width={280} height={280} onError={() => setFailed(true)} />
          )}
        </div>
        <p className="ac-qrline">Scan to get my card</p>
        <p className="ac-qrurl">enterprise.colaberry.ai/ali</p>
      </main>
    </div>
  );
}
