/**
 * design_token_drift_scan: colour normalisation and CIEDE2000 (CC-20261218-cd73).
 *
 * Pure. Normalises a literal the way the L1 inventory did (R0 section 3.1): hex upper-cased and
 * expanded, `rgb()` written as hex, alpha written as ` a=<n>` rounded to three places. A value it
 * cannot read (a template such as `hsl(${h} 46% 42%)`) is returned unchanged and parses to null,
 * which the classifier reports as unclassified, never as a match.
 */

export interface Rgba { readonly r: number; readonly g: number; readonly b: number; readonly a: number }

const formatAlpha = (a: number): string => String(Math.round(a * 1000) / 1000);
const hexPair = (n: number): string => Math.round(n).toString(16).padStart(2, '0').toUpperCase();

/** `#abc`, `#aabbcc`, `#aabbccdd` → `#AABBCC` or `#AABBCC a=0.5`. */
export function normaliseHex(raw: string): string {
  let x = raw.slice(1).toUpperCase();
  if (x.length === 3 || x.length === 4) x = [...x].map((c) => c + c).join('');
  if (x.length === 8) {
    const alpha = x.slice(6);
    return alpha === 'FF' ? `#${x.slice(0, 6)}` : `#${x.slice(0, 6)} a=${formatAlpha(parseInt(alpha, 16) / 255)}`;
  }
  return `#${x}`;
}

/** `rgb(1, 2, 3)` → `#010203`; `rgba(0,0,0,.5)` → `#000000 a=0.5`; a template or hsl() stays as written. */
export function normaliseFunction(raw: string): string {
  const m = raw.match(/^(rgba?|hsla?)\((.*)\)$/i);
  if (!m) return raw;
  const fn = m[1].toLowerCase();
  const body = m[2].trim();
  if (/\$\{/.test(body)) return raw;
  if (!body) return '#';
  if (!fn.startsWith('rgb')) return raw;
  const parts = body.split(/[\s,/]+/).filter(Boolean);
  if (parts.length < 3 || parts.slice(0, 3).some((p) => !/^\d+(\.\d+)?$/.test(p))) return raw;
  const hex = `#${parts.slice(0, 3).map((p) => hexPair(Number(p))).join('')}`;
  if (parts.length < 4) return hex;
  const alpha = parts[3].endsWith('%') ? parseFloat(parts[3]) / 100 : parseFloat(parts[3]);
  if (!Number.isFinite(alpha)) return raw;
  return alpha === 1 ? hex : `${hex} a=${formatAlpha(alpha)}`;
}

/** Read a normalised value (or a token's effective value) into channels; null when it is not a plain colour. */
export function parseColour(value: string): Rgba | null {
  const v = String(value).trim();
  let m = v.match(/^#([0-9A-Fa-f]{6})(?: a=([\d.]+))?$/);
  if (m) {
    return { r: parseInt(m[1].slice(0, 2), 16), g: parseInt(m[1].slice(2, 4), 16), b: parseInt(m[1].slice(4, 6), 16), a: m[2] !== undefined ? Number(m[2]) : 1 };
  }
  m = v.match(/^#([0-9A-Fa-f]{3,8})$/);
  if (m && [3, 4, 8].includes(m[1].length)) return parseColour(normaliseHex(v));
  m = v.match(/^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)(?:[\s,/]+([\d.]+%?))?\s*\)$/i);
  if (m) {
    const a = m[4] === undefined ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : Number(m[4]);
    return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: Math.round(a * 1000) / 1000 };
  }
  return null;
}

export const sameColour = (x: Rgba, y: Rgba): boolean => x.r === y.r && x.g === y.g && x.b === y.b && Math.abs(x.a - y.a) < 1e-9;

/** sRGB (D65) to CIELAB. */
export function toLab({ r, g, b }: Rgba): [number, number, number] {
  const lin = (c: number): number => { const s = c / 255; return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
  const R = lin(r), G = lin(g), B = lin(b);
  const f = (t: number): number => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const X = f((R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047);
  const Y = f(R * 0.2126 + G * 0.7152 + B * 0.0722);
  const Z = f((R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883);
  return [116 * Y - 16, 500 * (X - Y), 200 * (Y - Z)];
}

/** CIEDE2000 colour difference (Sharma, Wu and Dalal 2005), kL = kC = kH = 1. */
export function deltaE2000(lab1: [number, number, number], lab2: [number, number, number]): number {
  const [L1, a1, b1] = lab1;
  const [L2, a2, b2] = lab2;
  const rad = Math.PI / 180;
  const pow7 = (x: number): number => Math.pow(x, 7);
  const Cbar = (Math.hypot(a1, b1) + Math.hypot(a2, b2)) / 2;
  const G = 0.5 * (1 - Math.sqrt(pow7(Cbar) / (pow7(Cbar) + pow7(25))));
  const a1p = (1 + G) * a1, a2p = (1 + G) * a2;
  const C1p = Math.hypot(a1p, b1), C2p = Math.hypot(a2p, b2);
  const hue = (b: number, a: number): number => { if (a === 0 && b === 0) return 0; const h = Math.atan2(b, a) / rad; return h < 0 ? h + 360 : h; };
  const h1p = hue(b1, a1p), h2p = hue(b2, a2p);
  const dLp = L2 - L1, dCp = C2p - C1p;
  let dhp = 0;
  if (C1p * C2p !== 0) { dhp = h2p - h1p; if (dhp > 180) dhp -= 360; else if (dhp < -180) dhp += 360; }
  const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin((dhp * rad) / 2);
  const Lbp = (L1 + L2) / 2, Cbp = (C1p + C2p) / 2;
  let hbp = h1p + h2p;
  if (C1p * C2p !== 0) hbp = Math.abs(h1p - h2p) > 180 ? (h1p + h2p + (h1p + h2p < 360 ? 360 : -360)) / 2 : (h1p + h2p) / 2;
  const T = 1 - 0.17 * Math.cos((hbp - 30) * rad) + 0.24 * Math.cos(2 * hbp * rad) + 0.32 * Math.cos((3 * hbp + 6) * rad) - 0.2 * Math.cos((4 * hbp - 63) * rad);
  const dTheta = 30 * Math.exp(-Math.pow((hbp - 275) / 25, 2));
  const RC = 2 * Math.sqrt(pow7(Cbp) / (pow7(Cbp) + pow7(25)));
  const SL = 1 + (0.015 * Math.pow(Lbp - 50, 2)) / Math.sqrt(20 + Math.pow(Lbp - 50, 2));
  const SC = 1 + 0.045 * Cbp, SH = 1 + 0.015 * Cbp * T;
  const RT = -Math.sin(2 * dTheta * rad) * RC;
  return Math.sqrt(Math.pow(dLp / SL, 2) + Math.pow(dCp / SC, 2) + Math.pow(dHp / SH, 2) + RT * (dCp / SC) * (dHp / SH));
}
