import React, { useCallback, useEffect, useState } from 'react';
import api from '../../../utils/api';
import { useToast } from '../../ui/ToastProvider';
import PersonLink from '../person/PersonLink';

/**
 * The Accelerator's Attendance modal, lifted out of AdminAcceleratorPage (WL4.3) so the Studio class
 * workspace opens the very same one. It owns its own loading and saving (same endpoints as before):
 * GET/POST /api/admin/accelerator/sessions/:id/attendance, one row per enrollment in the cohort.
 */
export interface AttendanceEnrollment { id: string; full_name: string; email: string; company: string; }
interface AttendanceRecord { enrollment_id: string; status: 'present' | 'absent' | 'excused' | 'late'; }

interface Props { sessionId: string; sessionTitle: string; enrollments: AttendanceEnrollment[]; onClose: () => void; }

export default function AttendanceModal({ sessionId, sessionTitle, enrollments, onClose }: Props): React.ReactElement {
  const { showToast } = useToast();
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get(`/api/admin/accelerator/sessions/${sessionId}/attendance`);
      setRecords(res.data.records || []);
    } catch { showToast('Failed to load attendance', 'error'); }
    setLoading(false);
  }, [sessionId, showToast]);

  useEffect(() => { void load(); }, [load]);

  const change = async (enrollmentId: string, status: string) => {
    try {
      await api.post(`/api/admin/accelerator/sessions/${sessionId}/attendance`, { enrollment_id: enrollmentId, status, marked_by: 'admin' });
      void load();
    } catch { showToast('Failed to update attendance', 'error'); }
  };

  const bulk = async (status: string) => {
    if (!enrollments.length) return;
    try {
      await api.post(`/api/admin/accelerator/sessions/${sessionId}/attendance`, { records: enrollments.map((e) => ({ enrollment_id: e.id, status })) });
      showToast(`All marked as ${status}`, 'success');
      void load();
    } catch { showToast('Failed to bulk update', 'error'); }
  };

  return (
    <>
      <div className="modal-backdrop show" />
      <div className="modal show d-block" role="dialog" aria-modal="true">
        <div className="modal-dialog modal-lg">
          <div className="modal-content">
            <div className="modal-header">
              <h5 className="modal-title">Attendance: {sessionTitle || 'Session'}</h5>
              <button type="button" className="btn-close" aria-label="Close" onClick={onClose} />
            </div>
            <div className="modal-body">
              <div className="d-flex justify-content-end gap-2 mb-3">
                <button className="btn btn-success btn-sm" onClick={() => bulk('present')}>All Present</button>
                <button className="btn btn-outline-danger btn-sm" onClick={() => bulk('absent')}>All Absent</button>
              </div>
              {loading ? (
                <div className="text-center py-4"><div className="spinner-border spinner-border-sm" role="status"><span className="visually-hidden">Loading...</span></div></div>
              ) : (
                <div className="table-responsive">
                  <table className="table table-hover mb-0">
                    <thead className="table-light">
                      <tr><th>Participant</th><th>Company</th><th>Status</th></tr>
                    </thead>
                    <tbody>
                      {enrollments.map((e) => {
                        const record = records.find((r) => r.enrollment_id === e.id);
                        return (
                          <tr key={e.id}>
                            <td className="fw-medium"><PersonLink tab="class" name={e.full_name} email={e.email} enrollmentId={e.id} /></td>
                            <td>{e.company}</td>
                            <td>
                              <select className="form-select form-select-sm" style={{ width: 'auto' }} aria-label={`Attendance for ${e.full_name}`}
                                value={record?.status || 'absent'} onChange={(ev) => change(e.id, ev.target.value)}>
                                <option value="present">Present</option>
                                <option value="absent">Absent</option>
                                <option value="late">Late</option>
                                <option value="excused">Excused</option>
                              </select>
                            </td>
                          </tr>
                        );
                      })}
                      {enrollments.length === 0 && (
                        <tr><td colSpan={3} className="text-center text-muted py-4">No enrollments in this cohort</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
            <div className="modal-footer">
              <button className="btn btn-outline-secondary btn-sm" onClick={onClose}>Close</button>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
