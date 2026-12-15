import { sendRawEmail } from '../emailService';

/**
 * The sign-in code email for the Tab Board. Sent straight to the person (sendRawEmail never redirects to a test inbox:
 * a sign-in code must only ever reach its owner). Returns false when nothing was sent (SMTP missing, kill switch, dev
 * guard, provider error), so the board never says "code sent" for a mail that did not go.
 */
export async function sendBoardSignInCode(email: string, code: string): Promise<boolean> {
  const text = `Your Tab Board sign-in code is ${code}\n\nType it into the Tab Board in VS Code. It works once and expires in 10 minutes.\n\n`
    + `If you did not try to sign in, ignore this email; nothing happens without the code.\n\n- Colaberry Enterprise`;
  const html = `<div style="font-family:Segoe UI,Arial,sans-serif;font-size:15px;color:#191919">`
    + `<p>Your Tab Board sign-in code is</p><p style="font-size:28px;font-weight:700;letter-spacing:4px;margin:8px 0">${code}</p>`
    + `<p>Type it into the Tab Board in VS Code. It works once and expires in 10 minutes.</p>`
    + `<p style="color:#5f5f5f;font-size:13px">If you did not try to sign in, ignore this email; nothing happens without the code.</p>`
    + `<p>- Colaberry Enterprise</p></div>`;
  const r = await sendRawEmail({ to: [email], subject: `Your Tab Board code: ${code}`, html, text, fromName: 'Colaberry Enterprise', tag: 'tab-board-signin-code', purpose: 'login' });
  return r.ok;
}
