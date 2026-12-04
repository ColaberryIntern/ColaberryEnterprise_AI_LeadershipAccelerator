import React, { useEffect, useState } from 'react';

/** Live countdown to the tonight-only offer deadline (an ISO instant from the server). */
export default function OfferCountdown({ endsAt, big = false }: { endsAt: string; big?: boolean }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);
  const left = Math.max(0, new Date(endsAt).getTime() - now);
  const h = Math.floor(left / 3600000);
  const m = Math.floor((left % 3600000) / 60000);
  const s = Math.floor((left % 60000) / 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    <div
      role="timer"
      aria-label="Time left on the tonight-only 50% scholarship"
      style={{
        background: '#1f3a5f', color: '#fff', borderRadius: 12, padding: big ? '14px 22px' : '8px 14px',
        display: 'inline-flex', alignItems: 'center', gap: 14, fontWeight: 600,
      }}
    >
      <span style={{ fontSize: big ? 18 : 13, opacity: 0.9 }}>
        {left > 0 ? '50% scholarship for everyone here tonight ends at midnight CST' : 'The tonight-only offer has ended'}
      </span>
      {left > 0 && (
        <span style={{ fontVariantNumeric: 'tabular-nums', fontSize: big ? 34 : 20, color: '#ffd166' }}>
          {pad(h)}:{pad(m)}:{pad(s)}
        </span>
      )}
    </div>
  );
}
