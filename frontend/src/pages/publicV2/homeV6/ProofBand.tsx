import React from 'react';
import { ChromeLink, Ic } from '../../../components/publicV2/chrome/chromeParts';
import { canShow } from '../../../components/publicV2/Claim';
import { css } from './homeV6Css';
import { HOME_LINKS } from './homeV6Links';
import { ProofSeal } from './homeV6Art';

/**
 * "Short on purpose." (kit src/pages/index.html, `#proof`): the ledger of what we can put our
 * name to, behind the "verified or withheld" seal.
 *
 * GOVERNED. The two "Verified" rows are claims; each renders only while its registry entry is
 * publishable on '/' (`anthropic.capability`, `credential.cca.safe`). A row whose claim is not
 * publishable is left out and the rest renumber, so the ledger never shows a gap or a "Verified"
 * badge on something the registry does not license. The "withheld" row is the honest statement
 * of absence and always shows.
 */

const ROUTE = '/';

const S = {
  head: css('display: flex; flex-wrap: wrap; justify-content: space-between; align-items: flex-end; gap: var(--space-6); margin-bottom: var(--space-12)'),
  headText: css('max-width: 640px'),
};

interface Row { claim: string | null; title: string; text: string; held?: boolean }

export const LEDGER: readonly Row[] = [
  { claim: 'anthropic.capability', title: 'We build on Claude and Claude Code.', text: 'Systems designed, built and governed on Anthropic’s models, with the same tools your team will use.' },
  { claim: 'credential.cca.safe', title: 'Claude Certified Architect, Foundations', text: 'Certification preparation, aligned to the official Claude architect domains. The credential is issued by the certifying body.' },
  { claim: null, held: true, title: 'Track-record claims withheld', text: 'Volume, partner and outcome claims stay off this page until they are verified, then they appear with the basis beside them.' },
];

export default function ProofBand(): React.ReactElement {
  const rows = LEDGER.filter((r) => r.claim === null || canShow(r.claim, ROUTE));
  return (
    <section className="b-section lp-sec lp-cert" id="proof" aria-labelledby="t-t">
      <ProofSeal />
      <div className="b-section__inner">
        <div style={S.head}>
          <div style={S.headText}>
            <p className="b-eyebrow">What we can put our name to</p>
            <h2 className="b-section__title" id="t-t">Short on purpose.</h2>
            <p className="b-section__lead">We list only what we can verify. Anything missing here has not been verified yet.</p>
          </div>
          <ChromeLink className="b-btn b-btn--secondary" href={HOME_LINKS.proof}>See the published case records<Ic name="i-arrow" cls="b-icon b-icon--trail" /></ChromeLink>
        </div>
        <ol className="lp-ledger">
          {rows.map((r, i) => (
            <li className={r.held ? 'is-held' : undefined} key={r.title}>
              <span className="lp-ledger__n">{String(i + 1).padStart(2, '0')}</span>
              <h3>{r.title}</h3>
              <p>{r.text}</p>
              {r.held
                ? <span className="b-badge"><Ic name="i-lock" cls="b-icon b-icon--sm" />Withheld</span>
                : <span className="b-badge lp-ledger__ok"><Ic name="i-ok" cls="b-icon b-icon--sm" />Verified</span>}
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
