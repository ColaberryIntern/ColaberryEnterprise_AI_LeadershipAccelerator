import React from 'react';
import { Link } from 'react-router-dom';
import type { StatusCell, StudentRow } from '../../../../services/admissionsOpsStudentsApi';
import { OPS_BASE } from '../screens';
import { centralTime } from '../today/todayFormat';

/** Display names for a status's source system. */
export const SOURCE_NAME: Record<string, string> = {
  ghl: 'GHL', app_colaberry: 'app.colaberry', retool: 'Retool', tfc: 'TFC', paysimple: 'PaySimple', gmail: 'Gmail', zendesk: 'Zendesk', sheets: 'Google Sheets',
};

/** One status as its system states it, with where it came from underneath. Never combined with another column. */
function Status({ cell, testId }: { cell: StatusCell; testId: string }): React.ReactElement {
  return (
    <td data-testid={testId}>
      <span className="ops-status-value">{cell.value}</span>
      {cell.detail && <span className="ops-muted small d-block">{cell.detail}</span>}
      <span className="ops-source-line small d-block" data-testid={`${testId}-source`}>
        {cell.source ? `${SOURCE_NAME[cell.source] ?? cell.source}${cell.as_of ? `, ${centralTime(cell.as_of)}` : ''}` : 'No system records this'}
      </span>
    </td>
  );
}

export default function StudentsTable({ rows }: { rows: StudentRow[] }): React.ReactElement {
  if (!rows.length) return <p className="ops-muted mb-0" role="status" data-testid="students-empty">No students match these filters.</p>;
  return (
    <div className="table-responsive">
      <table className="table table-sm align-top mb-0" data-testid="students-table">
        <thead>
          <tr>
            <th scope="col">Student</th><th scope="col">Academic</th><th scope="col">Contract</th><th scope="col">Financial</th>
            <th scope="col">Placement</th><th scope="col">Last contact</th><th scope="col">Needs attention</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.ref} data-testid={`student-row-${r.ref}`}>
              <th scope="row">
                <Link to={`${OPS_BASE}/students/${encodeURIComponent(r.ref)}`}>{r.name}</Link>
                <span className="ops-muted small d-block">{r.program}</span>
              </th>
              <Status cell={r.academic} testId={`student-${r.ref}-academic`} />
              <Status cell={r.contract} testId={`student-${r.ref}-contract`} />
              <Status cell={r.financial} testId={`student-${r.ref}-financial`} />
              <Status cell={r.placement} testId={`student-${r.ref}-placement`} />
              <td>
                {r.last_contact ? <>{r.last_contact.summary}<span className="ops-source-line small d-block">{SOURCE_NAME[r.last_contact.source]}, {centralTime(r.last_contact.at)}</span></> : 'None on record'}
              </td>
              <td data-testid={`student-${r.ref}-attention`}>{r.needs_attention ?? <span className="ops-muted">Nothing open</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
