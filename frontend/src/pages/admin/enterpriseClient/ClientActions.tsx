import React, { useState } from 'react';
import api from '../../../utils/api';
import { SectionCard } from '../../../components/admin/shell';
import MessageEditor from './MessageEditor';
import { day, errorOf, type ClientDetail } from './clientTypes';

/**
 * The steps only a person takes: send the options email, draft and send the proposal, mark signed or
 * lost. Moved from AdminEnterpriseClientsPage.tsx in EP1.3 (markup unchanged), one component per step so
 * no function passes 50 lines. A failed step shows its reason here; the page reloads after every success.
 */
type Act = (name: string, path: string, body?: unknown) => Promise<void>;

function ProposalStep({ c, act, busy, closed }: { c: ClientDetail; act: Act; busy: string; closed: boolean }): React.ReactElement {
  return (
    <SectionCard title="2. Proposal" icon="file-paper-2-line">
      {c.proposal.draftedAt ? (
        <MessageEditor
          label="proposal"
          message={c.proposal}
          sendLabel="Approve and send from Ali (Ali only)"
          note={
            <p className="small text-muted mb-2">
              Replace <code>{c.pricePlaceholder}</code> with the investment. It will not send until you do.
            </p>
          }
          onSend={(subject, body) => act('proposal', 'proposal/send', { subject, body })}
        />
      ) : null}
      {!c.proposal.sentAt && !closed ? (
        <button type="button" className="btn btn-outline-primary btn-sm" disabled={busy === 'draft'} onClick={() => act('draft', 'proposal/draft').catch(() => undefined)}>
          {busy === 'draft' ? 'Drafting...' : c.proposal.draftedAt ? 'Draft again' : 'Draft the proposal (AI)'}
        </button>
      ) : null}
    </SectionCard>
  );
}

function CloseButtons({ act, busy }: { act: Act; busy: string }): React.ReactElement {
  const [lostReason, setLostReason] = useState('');
  return (
    <div className="d-flex flex-wrap gap-2 align-items-center">
      <button type="button" className="btn btn-success btn-sm" disabled={Boolean(busy)} onClick={() => act('signed', 'signed').catch(() => undefined)}>
        {busy === 'signed' ? 'Opening their project...' : 'Mark signed: opens their Basecamp project (Ali only)'}
      </button>
      <input
        aria-label="Why it was lost"
        className="form-control form-control-sm"
        style={{ maxWidth: 260 }}
        placeholder="Why it was lost (optional)"
        value={lostReason}
        onChange={(e) => setLostReason(e.target.value)}
      />
      <button type="button" className="btn btn-outline-danger btn-sm" disabled={Boolean(busy)} onClick={() => act('lost', 'lost', { reason: lostReason }).catch(() => undefined)}>
        Mark lost
      </button>
    </div>
  );
}

function CloseStep({ c, act, busy }: { c: ClientDetail; act: Act; busy: string }): React.ReactElement {
  return (
    <SectionCard title="3. Close" icon="flag-line">
      {c.signedAt ? (
        <p className="small mb-0">
          Signed {day(c.signedAt)}. {c.projectUrl ? <a href={c.projectUrl}>Their Basecamp project</a> : null}
        </p>
      ) : c.lostAt ? (
        <p className="small mb-0">
          Lost {day(c.lostAt)}. {c.lostReason}
        </p>
      ) : (
        <CloseButtons act={act} busy={busy} />
      )}
    </SectionCard>
  );
}

export default function ClientActions({ c, reload }: { c: ClientDetail; reload: () => Promise<void> }): React.ReactElement {
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  const act: Act = async (name, path, body = {}) => {
    setBusy(name);
    setError('');
    try {
      await api.post(`/api/admin/enterprise-clients/${c.id}/${path}`, body);
      await reload();
    } catch (e) {
      setError(errorOf(e));
      throw e;
    } finally {
      setBusy('');
    }
  };

  return (
    <>
      {error ? <div className="alert alert-danger py-2" role="alert">{error}</div> : null}
      {c.research ? (
        <SectionCard title="1. Options email" icon="mail-send-line">
          <MessageEditor
            label="options"
            message={c.optionsEmail}
            sendLabel="Send from Ali"
            note={<p className="small text-muted mb-2">The AI&apos;s draft. Edit it, then send. It goes from you, once.</p>}
            onSend={(subject, body) => act('options', 'options-email', { subject, body })}
          />
        </SectionCard>
      ) : null}
      {c.interviewedAt ? <ProposalStep c={c} act={act} busy={busy} closed={Boolean(c.signedAt || c.lostAt)} /> : null}
      <CloseStep c={c} act={act} busy={busy} />
    </>
  );
}
