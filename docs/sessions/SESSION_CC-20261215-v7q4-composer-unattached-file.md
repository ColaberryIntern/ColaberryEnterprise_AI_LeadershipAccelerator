# Session CC-20261215-v7q4: composer says when a chosen file is not attached

- [x] Composer media control explains why a chosen file is not on the post
  - Date: 2026-12-15
  - Session: CC-20261215-v7q4
  - What changed: after a file is chosen, `ComposerMedia.tsx` names it as not yet on the post and says what is left (a description, then Attach). The description has a visible "required" label, its box no longer overflows a narrow column, and Attach turns solid when it can be clicked.
  - Verification: `react-scripts test src/pages/admin/marketing` 73 suites, 945 tests passed; frontend `tsc --noEmit` passed; rendered at 236px wide and checked by eye.
  - Notes: cause taken from the problem report's screenshot: a video was chosen, the description was empty, Attach was disabled and the post showed "Media: none". The upload was never started. Not yet merged, deployed or checked in production.
  - Not covered: choosing a file and leaving the Setup step still discards the choice; a failed upload still needs the file chosen again.
