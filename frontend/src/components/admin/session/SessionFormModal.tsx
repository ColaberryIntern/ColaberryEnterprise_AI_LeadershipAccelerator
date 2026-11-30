import React from 'react';

/**
 * The Accelerator's Add / Edit session modal, lifted out of AdminAcceleratorPage (WL4.3) so the Studio
 * class workspace opens the very same form. Presentational: the caller owns the form state and the save.
 */
export interface SessionForm {
  session_number: number; title: string; description: string; session_date: string;
  start_time: string; end_time: string; session_type: 'core' | 'lab';
  /** Colaberry Live: ticking it creates the broadcast occurrence on save (an action, not a state). */
  live_enabled: boolean;
}

export const emptySessionForm = (): SessionForm => ({
  session_number: 1, title: '', description: '', session_date: '', start_time: '10:00', end_time: '11:30', session_type: 'core', live_enabled: false,
});

/** The form for an existing session. live_enabled starts false on Edit too: turning live off is a producer command. */
export const sessionFormFrom = (s: { session_number: number; title: string; description?: string | null; session_date: string; start_time: string; end_time: string; session_type: 'core' | 'lab' }): SessionForm => ({
  session_number: s.session_number, title: s.title, description: s.description || '', session_date: s.session_date,
  start_time: s.start_time, end_time: s.end_time, session_type: s.session_type, live_enabled: false,
});

interface Props {
  editing: boolean;
  form: SessionForm;
  onChange: (form: SessionForm) => void;
  onSubmit: () => void;
  onClose: () => void;
}

export default function SessionFormModal({ editing, form, onChange, onSubmit, onClose }: Props): React.ReactElement {
  const set = (patch: Partial<SessionForm>) => onChange({ ...form, ...patch });
  return (
    <>
      <div className="modal-backdrop show" />
      <div className="modal show d-block" role="dialog" aria-modal="true">
        <div className="modal-dialog">
          <div className="modal-content">
            <div className="modal-header">
              <h5 className="modal-title">{editing ? 'Edit Session' : 'Add Session'}</h5>
              <button type="button" className="btn-close" aria-label="Close" onClick={onClose} />
            </div>
            <div className="modal-body">
              <div className="mb-3">
                <label className="form-label small fw-medium" htmlFor="sfSessionNumber">Session Number</label>
                <input id="sfSessionNumber" type="number" className="form-control form-control-sm" value={form.session_number}
                  onChange={(e) => set({ session_number: parseInt(e.target.value) || 1 })} />
              </div>
              <div className="mb-3">
                <label className="form-label small fw-medium" htmlFor="sfTitle">Title</label>
                <input id="sfTitle" type="text" className="form-control form-control-sm" value={form.title}
                  onChange={(e) => set({ title: e.target.value })} placeholder="e.g. AI Governance Foundations" />
              </div>
              <div className="mb-3">
                <label className="form-label small fw-medium" htmlFor="sfDescription">Description</label>
                <textarea id="sfDescription" className="form-control form-control-sm" rows={2} value={form.description}
                  onChange={(e) => set({ description: e.target.value })} />
              </div>
              <div className="row g-2 mb-3">
                <div className="col">
                  <label className="form-label small fw-medium" htmlFor="sfDate">Date</label>
                  <input id="sfDate" type="date" className="form-control form-control-sm" value={form.session_date}
                    onChange={(e) => set({ session_date: e.target.value })} />
                </div>
                <div className="col">
                  <label className="form-label small fw-medium" htmlFor="sfType">Type</label>
                  <select id="sfType" className="form-select form-select-sm" value={form.session_type}
                    onChange={(e) => set({ session_type: e.target.value as 'core' | 'lab' })}>
                    <option value="core">Core</option>
                    <option value="lab">Lab</option>
                  </select>
                </div>
              </div>
              <div className="row g-2 mb-3">
                <div className="col">
                  <label className="form-label small fw-medium" htmlFor="sfStart">Start Time (CT)</label>
                  <input id="sfStart" type="time" className="form-control form-control-sm" value={form.start_time.slice(0, 5)}
                    onChange={(e) => set({ start_time: e.target.value })} />
                </div>
                <div className="col">
                  <label className="form-label small fw-medium" htmlFor="sfEnd">End Time (CT)</label>
                  <input id="sfEnd" type="time" className="form-control form-control-sm" value={form.end_time.slice(0, 5)}
                    onChange={(e) => set({ end_time: e.target.value })} />
                </div>
              </div>
              <div className="border-top pt-3">
                <div className="form-check">
                  <input className="form-check-input" type="checkbox" id="sessionLiveEnabled"
                    checked={form.live_enabled}
                    onChange={(e) => set({ live_enabled: e.target.checked })} />
                  <label className="form-check-label small fw-medium" htmlFor="sessionLiveEnabled">
                    Broadcast this class on Colaberry Live
                  </label>
                </div>
                <div className="form-text small">
                  Creates the broadcast for this class, visible only to this cohort. Going on
                  air stays a separate step on the day. Already broadcasting? Saving a new date
                  or time moves it for you.
                </div>
              </div>
            </div>
            <div className="modal-footer">
              <button className="btn btn-outline-secondary btn-sm" onClick={onClose}>Cancel</button>
              <button className="btn btn-primary btn-sm" onClick={onSubmit}>{editing ? 'Update' : 'Create'}</button>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
