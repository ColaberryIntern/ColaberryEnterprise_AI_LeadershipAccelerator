import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { errorOf, listFlyerJobs, purgeExpiredPhotos, statusOf, type CreatedJob, type JobSummary } from '../../services/flyerJobApi';
import CreateFlyerJobForm from './flyerJobs/CreateFlyerJobForm';
import FlyerJobDetail from './flyerJobs/FlyerJobDetail';
import HandoffSheet from './flyerJobs/HandoffSheet';
import OneClickJobForm from './flyerJobs/OneClickJobForm';
import { centralTime, statusLabel } from './flyerJobs/flyerJobFormat';
import './flyerJobs/flyerJobs.css';

/**
 * Flyer jobs (/admin/flyer-jobs, FJ1): create a job (the tasker link and handoff sheet appear once), see every job's
 * progress, and open one (?job=<id>) for pins, drops and photos. Next to Card performance; gated by synapse_connect.
 */
function loadError(err: unknown): string {
  if (statusOf(err) === 401) return 'Sign in again to see flyer jobs.';
  if (statusOf(err) === 403) return 'Your account does not have access to Synapse Connect.';
  return errorOf(err) ?? 'Flyer jobs could not load. Try again.';
}

export default function AdminFlyerJobsPage(): React.ReactElement {
  const [params, setParams] = useSearchParams();
  const jobId = params.get('job');
  const [jobs, setJobs] = useState<JobSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<CreatedJob | null>(null);
  const [purge, setPurge] = useState<string | null>(null);

  const load = useCallback(async () => {
    try { setJobs(await listFlyerJobs()); setError(null); } catch (err) { setError(loadError(err)); }
  }, []);
  useEffect(() => { if (!jobId) void load(); }, [jobId, load]);

  const open = (id: string | null) => setParams(id ? { job: id } : {}, { replace: false });
  const runPurge = async () => {
    try {
      const r = await purgeExpiredPhotos();
      setPurge(`${r.purged} photo${r.purged === 1 ? '' : 's'} deleted${r.failed ? `, ${r.failed} could not be deleted` : ''}.`);
    } catch (err) { setPurge(errorOf(err) ?? 'Photos could not be deleted.'); }
  };

  return (
    <div className="fja">
      <header className="fja-head">
        <p className="fja-eyebrow">Synapse Connect</p>
        <h1>Flyer jobs</h1>
      </header>
      {jobId ? <FlyerJobDetail id={jobId} onBack={() => open(null)} /> : (
        <>
          {created ? <HandoffSheet created={created} onClose={() => { setCreated(null); void load(); }} />
            : <>
              <OneClickJobForm onCreated={(c) => { setCreated(c); void load(); }} onExisting={open} />
              <details className="fja-more"><summary>Use cards you already have</summary><CreateFlyerJobForm onCreated={(c) => { setCreated(c); void load(); }} /></details>
            </>}
          <section className="fja-panel">
            <div className="d-flex justify-content-between align-items-center flex-wrap gap-2">
              <h2 className="mb-0">Jobs</h2>
              <span>
                <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => void runPurge()}>Delete expired photos</button>
                {purge && <span className="small text-muted ms-2">{purge}</span>}
              </span>
            </div>
            <p className="small text-muted">Drop photos, locations and the pickup name are kept until 90 days after a job is marked paid. This button deletes the ones that are due.</p>
            {error && <p className="text-danger small" role="alert">{error}</p>}
            {jobs && jobs.length === 0 && <p className="text-muted small mb-0">No flyer jobs yet.</p>}
            {jobs && jobs.length > 0 && (
              <div className="table-responsive"><table className="table table-sm align-middle mb-0">
                <thead><tr><th scope="col">Job</th><th scope="col">Progress</th><th scope="col">Status</th><th scope="col">Created (CT)</th></tr></thead>
                <tbody>{jobs.map((j) => (
                  <tr key={j.id}>
                    <td><button type="button" className="btn btn-link btn-sm p-0 text-start" onClick={() => open(j.id)}>{j.name}</button></td>
                    <td>{j.verified} of {j.total}{j.skipped ? `, ${j.skipped} skipped` : ''}</td>
                    <td>{statusLabel(j)}</td>
                    <td className="small">{centralTime(j.created_at)}</td>
                  </tr>
                ))}</tbody>
              </table></div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
