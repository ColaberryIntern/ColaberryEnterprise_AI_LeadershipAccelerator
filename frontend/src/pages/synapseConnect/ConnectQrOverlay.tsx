import React, { useEffect, useState } from 'react';
import { fetchQrSvg, type ConnectSource } from '../../services/connectCardAdminApi';

/**
 * "Show my QR" full screen (SC1.3). The SVG comes from the server and is shown through an <img> data URL, so no server
 * markup is injected into the page (no dangerouslySetInnerHTML). It encodes only the source's short-code link.
 */
interface Props { source: ConnectSource; onClose: () => void }

export default function ConnectQrOverlay({ source, onClose }: Props): React.ReactElement {
  const [src, setSrc] = useState('');
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    fetchQrSvg(source.id)
      .then((svg) => { if (live) setSrc(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`); })
      .catch(() => { if (live) setFailed(true); });
    const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => { live = false; window.removeEventListener('keydown', onKey); };
  }, [source.id, onClose]);

  return (
    <div className="sc-qr" role="dialog" aria-modal="true" aria-label={`QR code for ${source.name}`}>
      <b>{source.name}</b>
      {src && <img src={src} alt={`QR code that opens ${source.connect_url}`} />}
      {!src && !failed && <p>Loading the code…</p>}
      {failed && <p className="sc-error" role="alert">The QR code did not load. Close and try again.</p>}
      <p>{source.connect_url}</p>
      <button type="button" className="sc-ghost" onClick={onClose}>Close</button>
    </div>
  );
}
