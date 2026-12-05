import React, { useCallback, useEffect, useState } from 'react';
import api from '../../../utils/api';
import { SectionCard } from '../../../components/admin/shell';
import { errorOf } from './clientTypes';

/**
 * EV1.3 (Ali Q2 B) staff side of a Guide client's team builds: who on their team is building what through SYNAPSE,
 * its stage and progress. The client sees the same list (read only) on "Your team's builds". Saving the same builder
 * and title again updates that build (the server keys on them), so a double click never makes two rows.
 */
type Stage = 'planning' | 'building' | 'testing' | 'live';
interface Build { id: string; builderName: string; builderEmail: string | null; title: string; stage: Stage; progress: number; lastUpdate: string | null }
const STAGES: Stage[] = ['planning', 'building', 'testing', 'live'];
const EMPTY = { builderName: '', builderEmail: '', title: '', stage: 'planning' as Stage, progress: '0', lastUpdate: '' };

export default function StaffBuildsPanel({ clientId }: { clientId: string }): React.ReactElement {
  const base = `/api/admin/enterprise-clients/${clientId}/portal/builds`;
  const [builds, setBuilds] = useState<Build[]>([]);
  const [f, setF] = useState(EMPTY);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setBuilds((await api.get<{ builds: Build[] }>(base)).data.builds || []); } catch (e) { setError(errorOf(e)); }
  }, [base]);
  useEffect(() => { load(); }, [load]);

  const progress = Number(f.progress);
  const valid = f.builderName.trim() && f.title.trim() && Number.isInteger(progress) && progress >= 0 && progress <= 100;
  const save = async (body: Record<string, unknown>) => {
    setBusy(true); setError('');
    try { await api.put(base, body); setF(EMPTY); await load(); } catch (e) { setError(errorOf(e)); } finally { setBusy(false); }
  };
  const set = (k: keyof typeof EMPTY) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const edit = (b: Build) => setF({ builderName: b.builderName, builderEmail: b.builderEmail || '', title: b.title, stage: b.stage, progress: String(b.progress), lastUpdate: b.lastUpdate || '' });

  return (
    <SectionCard title="Team builds (SYNAPSE)" icon="hammer-line">
      <p className="small text-muted mb-2">For a Guide client: each of their builders and builds. The client sees this list on their portal.</p>
      {error ? <div className="alert alert-danger py-1 px-2 small" role="alert">{error}</div> : null}
      {builds.length === 0 ? <p className="small text-muted">No builds yet.</p> : (
        <table className="table table-sm small mb-3" data-testid="staff-builds">
          <thead className="table-light"><tr><th>Builder</th><th>Build</th><th>Stage</th><th>Progress</th><th /></tr></thead>
          <tbody>{builds.map((b) => (
            <tr key={b.id}><td>{b.builderName}</td><td>{b.title}</td><td className="text-capitalize">{b.stage}</td><td>{b.progress}%</td>
              <td><button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => edit(b)}>Edit</button></td></tr>
          ))}</tbody>
        </table>
      )}
      <div className="d-flex flex-wrap gap-2 align-items-center" data-testid="staff-add-build">
        <input className="form-control form-control-sm" style={{ width: 160 }} aria-label="Builder name" placeholder="Builder name" maxLength={120} value={f.builderName} onChange={set('builderName')} />
        <input className="form-control form-control-sm" style={{ width: 190 }} aria-label="Builder email" placeholder="Email (optional)" maxLength={254} value={f.builderEmail} onChange={set('builderEmail')} />
        <input className="form-control form-control-sm" style={{ width: 220 }} aria-label="Build title" placeholder="What they are building" maxLength={200} value={f.title} onChange={set('title')} />
        <select className="form-select form-select-sm" style={{ width: 'auto' }} aria-label="Stage" value={f.stage} onChange={set('stage')}>{STAGES.map((s) => <option key={s} value={s}>{s}</option>)}</select>
        <input className="form-control form-control-sm" style={{ width: 80 }} type="number" min={0} max={100} aria-label="Progress percent" value={f.progress} onChange={set('progress')} />
        <input className="form-control form-control-sm" style={{ width: 240 }} aria-label="Latest update" placeholder="Latest update (optional)" maxLength={500} value={f.lastUpdate} onChange={set('lastUpdate')} />
        <button type="button" className="btn btn-primary btn-sm" disabled={!valid || busy}
          onClick={() => save({ builderName: f.builderName.trim(), builderEmail: f.builderEmail.trim() || null, title: f.title.trim(), stage: f.stage, progress, lastUpdate: f.lastUpdate.trim() || null })}>Save build</button>
      </div>
    </SectionCard>
  );
}
