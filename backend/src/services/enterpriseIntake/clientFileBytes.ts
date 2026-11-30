/**
 * Pure helpers for client files, shared by the intake (enterpriseIntakeFiles.ts re-exports them, unchanged)
 * and the Enterprise Client Portal (EP1.5). Kept free of models and I/O so either can import them without
 * pulling the database layer in.
 */
import type { ClientFileExt } from '../../config/enterpriseIntakeUpload';

/** Root of the private uploads volume for client files. */
export const clientFilesDir = (): string => process.env.ENTERPRISE_INTAKE_UPLOAD_DIR || '/app/uploads/enterprise-intake';

/** True when the bytes are what the extension claims. */
export function bytesMatch(ext: ClientFileExt, head: Buffer): boolean {
  if (ext === '.pdf') return head.slice(0, 5).toString('latin1') === '%PDF-';
  if (ext === '.docx' || ext === '.pptx') return head.length >= 4 && head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04;
  if (head.includes(0)) return false;
  // Valid UTF-8. stream:true lets a multi-byte character cut at the end of the 4 KB sample pass.
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(head, { stream: true });
    return true;
  } catch {
    return false;
  }
}
