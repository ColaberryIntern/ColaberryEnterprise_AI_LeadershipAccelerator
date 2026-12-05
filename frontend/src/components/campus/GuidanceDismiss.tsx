import React from 'react';

/**
 * The one way a campus guidance surface is put away (Aleem's principle 3, "never blocking: skip, close and remind me later on every
 * step"). A × that means "don't show this again", and, when `onLater` is given, a "Remind me later" link beside it. Both are real
 * buttons with names a screen reader reads; the caller decides what each does (campusGuidance hideGuidance / snoozeGuidance) and
 * what to record. Styles: campusHome.css (.cm-guide-*), tokens only.
 */
export interface GuidanceDismissProps {
  /** What is being put away, for the accessible name: "Don't show <what> again". */
  what: string;
  onHide: () => void;
  onLater?: () => void;
  testId?: string;
}

export default function GuidanceDismiss({ what, onHide, onLater, testId = 'cm-guide' }: GuidanceDismissProps): React.ReactElement {
  return (
    <span className="cm-guide-acts">
      {onLater && (
        <button type="button" className="cm-link cm-guide-later" onClick={(e) => { e.preventDefault(); e.stopPropagation(); onLater(); }}
          data-testid={`${testId}-later`}>Remind me later</button>
      )}
      <button type="button" className="cm-tour-x cm-guide-x" onClick={(e) => { e.preventDefault(); e.stopPropagation(); onHide(); }}
        aria-label={`Don't show ${what} again`} data-testid={`${testId}-hide`}>{'×'}</button>
    </span>
  );
}
