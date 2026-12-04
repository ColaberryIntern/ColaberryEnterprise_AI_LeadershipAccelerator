/**
 * Render the three Enterprise Client emails (EP5.1) to HTML files for review. Pure: no database, no send.
 * Usage (from backend/): npx ts-node src/scripts/renderEnterpriseClientEmailPreviews.ts <outDir>
 */
import fs from 'fs';
import path from 'path';
import {
  buildEnterpriseWelcomeHtml, buildEnterpriseInviteHtml, buildEnterpriseSignInHtml,
  enterpriseWelcomeSubject, enterpriseInviteSubject, enterpriseSignInSubject,
} from '../services/email/enterpriseClientEmails';

const out = process.argv[2];
if (!out) { console.error('usage: renderEnterpriseClientEmailPreviews.ts <outDir>'); process.exit(1); }
fs.mkdirSync(out, { recursive: true });
const link = 'https://enterprise.colaberry.ai/portal/verify?token=PREVIEW&next=%2Fportal%2Fclient';
const files: [string, string, string][] = [
  ['welcome', enterpriseWelcomeSubject({ fullName: 'Dana Reyes', orgName: 'Acme Builders', hasRealCompanyName: true }),
    buildEnterpriseWelcomeHtml({ fullName: 'Dana Reyes', orgName: 'Acme Builders', hasRealCompanyName: true }, link)],
  ['invite', enterpriseInviteSubject({ fullName: 'Sam', orgName: 'Acme Builders', inviterName: 'Dana Reyes' }),
    buildEnterpriseInviteHtml({ fullName: 'Sam', orgName: 'Acme Builders', inviterName: 'Dana Reyes' }, link)],
  ['signin', enterpriseSignInSubject({ fullName: 'Dana Reyes', orgName: 'Acme Builders' }),
    buildEnterpriseSignInHtml({ fullName: 'Dana Reyes', orgName: 'Acme Builders' }, link)],
];
for (const [name, subject, html] of files) {
  const file = path.join(out, `enterprise-${name}.html`);
  fs.writeFileSync(file, html);
  console.log(JSON.stringify({ file, subject }));
}
