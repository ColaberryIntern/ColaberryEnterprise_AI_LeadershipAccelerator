# CC-20261212-sjvp: publish SYNAPSE 1.94.1

- [x] Release SYNAPSE 1.94.1 to the staff and student downloads
  - Date: 2026-12-15
  - Session: CC-20261212-sjvp
  - What changed: both .vsix downloads, both manifests and the Library fixture's board version move from 1.73.4 to 1.94.1, built by backend/src/scripts/releaseBoard.js.
  - Verification: releaseBoard.js --dry-run passed, then the full build passed checkInternVsix.js (146 files) and checkSchoolVsix.js (49 files); each file's sha256 matches its manifest.
  - Notes: both channels ship together, so students get the same jump. Not live until this merges and the backend deploys.
