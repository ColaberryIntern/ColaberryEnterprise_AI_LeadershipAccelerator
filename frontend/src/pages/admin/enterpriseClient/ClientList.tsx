import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../../../utils/api';
import { EmptyState, PageHeader, SectionCard, StatusBadge } from '../../../components/admin/shell';
import { STAGES, STAGE_TONE, day, errorOf, type ClientRow } from './clientTypes';
import { engagementLabel } from './EngagementCard';

/** Every Book a demo pilot, filterable by stage. Moved from AdminEnterpriseClientsPage.tsx in EP1.3, markup unchanged. */

function StageFilter({ rows, stage, setStage }: { rows: ClientRow[] | null; stage: string; setStage: (s: string) => void }): React.ReactElement {
  const counts = STAGES.map((s) => [s, (rows || []).filter((r) => r.stage === s).length] as const);
  return (
    <div className="d-flex flex-wrap gap-2 mb-3" role="group" aria-label="Filter by stage">
      <button type="button" className={`btn btn-sm ${stage ? 'btn-outline-secondary' : 'btn-secondary'}`} onClick={() => setStage('')}>
        All {rows ? rows.length : ''}
      </button>
      {counts.map(([s, n]) => (
        <button key={s} type="button" className={`btn btn-sm ${stage === s ? 'btn-secondary' : 'btn-outline-secondary'}`} onClick={() => setStage(s)}>
          {s} {n}
        </button>
      ))}
    </div>
  );
}

function ClientTable({ shown }: { shown: ClientRow[] }): React.ReactElement {
  return (
    <SectionCard padded={false}>
      <div className="table-responsive">
        <table className="table table-sm table-hover mb-0 align-middle">
          <thead>
            <tr>
              <th>Company</th>
              <th className="d-none d-sm-table-cell">Person</th>
              <th>Engagement</th>
              <th>Stage</th>
              <th className="text-end text-nowrap">Hrs / year</th>
              <th className="d-none d-md-table-cell">Start</th>
              <th className="d-none d-md-table-cell">Asked</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.id}>
                <td><Link to={`/admin/enterprise-clients/${r.id}`}>{r.company}</Link></td>
                <td className="small d-none d-sm-table-cell">
                  {r.fullName}
                  {r.role ? <span className="text-muted">, {r.role}</span> : null}
                </td>
                <td className="small" data-testid="engagement">{engagementLabel(r.engagement)}</td>
                <td><StatusBadge label={r.stage} tone={STAGE_TONE[r.stage]} /></td>
                <td className="text-end small">{r.hoursPerYear ? r.hoursPerYear.toLocaleString('en-US') : ''}</td>
                <td className="small d-none d-md-table-cell">{r.startTiming}</td>
                <td className="small d-none d-md-table-cell">{day(r.createdAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </SectionCard>
  );
}

export default function ClientList(): React.ReactElement {
  const [rows, setRows] = useState<ClientRow[] | null>(null);
  const [error, setError] = useState('');
  const [stage, setStage] = useState('');
  useEffect(() => {
    api
      .get('/api/admin/enterprise-clients')
      .then((r) => setRows(r.data.clients))
      .catch((e) => setError(errorOf(e)));
  }, []);
  const shown = (rows || []).filter((r) => !stage || r.stage === stage);

  return (
    <div data-testid="client-list">
      <PageHeader title="Enterprise Clients" subtitle="Every Book a demo pilot, from the form to signed. Each one has its own Basecamp list." icon="briefcase-line" />
      {error ? <div className="alert alert-danger">{error}</div> : null}
      <StageFilter rows={rows} stage={stage} setStage={setStage} />
      {rows && !shown.length ? (
        <EmptyState icon="briefcase-line" title="No clients here yet" description="A client appears the moment someone sends the Book a demo pilot form." />
      ) : (
        <ClientTable shown={shown} />
      )}
    </div>
  );
}
