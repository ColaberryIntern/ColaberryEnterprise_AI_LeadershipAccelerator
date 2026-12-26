// Minimal ambient declaration for the `qrcode` package (a runtime dependency in
// package.json, but with no bundled types and no @types/qrcode installed). We
// use `toString` (SVG) and `toDataURL`, plus `create` in tests to read back what a QR encodes
// (Synapse Connect SC1.2), so declare just those to keep the
// prod tsc build clean without adding a devDependency / churning package-lock.
declare module 'qrcode' {
  export interface QRCodeRenderOptions {
    type?: 'svg' | 'utf8' | 'terminal';
    margin?: number;
    width?: number;
    scale?: number;
    errorCorrectionLevel?: 'L' | 'M' | 'Q' | 'H';
    color?: { dark?: string; light?: string };
  }
  export function toString(text: string, options?: QRCodeRenderOptions): Promise<string>;
  export function toDataURL(text: string, options?: QRCodeRenderOptions): Promise<string>;
  /** One encoded segment; byte segments carry the bytes, numeric/alphanumeric/kanji carry a string. */
  export interface QRCodeSegment {
    mode: { id: string };
    data: string | ArrayLike<number>;
  }
  export interface QRCodeModel {
    version: number;
    errorCorrectionLevel: { bit: number };
    segments: QRCodeSegment[];
  }
  export function create(text: string, options?: Pick<QRCodeRenderOptions, 'errorCorrectionLevel'>): QRCodeModel;
  const _default: {
    toString: typeof toString;
    toDataURL: typeof toDataURL;
    create: typeof create;
  };
  export default _default;
}
