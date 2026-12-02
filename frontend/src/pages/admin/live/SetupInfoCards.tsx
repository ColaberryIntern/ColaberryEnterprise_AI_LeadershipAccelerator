import React from 'react';

/**
 * Two Studio setup cards that hold no state of their own (moved out of StudioSetupPage, WL9.3, to keep
 * that page under the 500 line ceiling). The page still owns every value; these only render it.
 */
export function ShowCard({ title }: { title: string }): React.ReactElement {
  return (
    <section className="cls-card" data-tour="show">
      <h2 className="cls-card-title">The show</h2>
      <div className="cls-field">
        <label className="cls-label" htmlFor="cls-title-input">Title</label>
        <input id="cls-title-input" className="cls-input" value={title} disabled readOnly />
      </div>
      <p className="cls-sub">
        Series selection is not available yet, so this class is not part of a recurring
        show. Artwork is not available yet either.
      </p>
    </section>
  );
}

export function RecordingCard({ confirmed, onChange }: { confirmed: boolean; onChange: (v: boolean) => void }): React.ReactElement {
  return (
    <section className="cls-card" data-tour="recording">
      <h2 className="cls-card-title">Recording</h2>
      <label className="cls-check" htmlFor="cls-rec">
        <input id="cls-rec" type="checkbox" checked={confirmed} onChange={(e) => onChange(e.target.checked)} />
        <span>
          Zoom cloud recording with transcription is switched on for this class.
        </span>
      </label>
      <p className="cls-sub">
        This is a Zoom setting, outside this product. A local-only recording produces no
        transcript, and the transcript has to be switched on before the class rather than
        after.
      </p>
      <p className="cls-note cls-note-warn">
        A class with no broadcast leaves every phone in the room on
        {' '}
        &quot;this class has not started yet&quot; for the whole session. The follow-along
        screen reads the broadcast state, so recording the class without airing it means
        the room gets no poll and no follow-along.
      </p>
    </section>
  );
}
