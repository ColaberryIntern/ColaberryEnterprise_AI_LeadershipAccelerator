# SYNAPSE Brand engine tab (BE2.3)

SYNAPSE (the Tab Board extension) is not in this repository. Its live source is the folder named in
`~/.synapse/full-release.json` (`C:/dev/tb-1730`). `BE2.3.patch` adds the Brand engine tab to it, and is
applied at the Release 1 ship ticket (BE2.6), never before: a full `python package.py` is a release.

## What the patch adds

| File | Role |
|---|---|
| `extension/brandwire.js` | Controller: reads `/api/board/brand-engine/brands` and `/queue`, approve / move / skip, Edit opens the phone page |
| `extension/brandsetup.js` | VS Code glue: modal Skip confirmation, Move input box (Central time), https-only links, 5-minute poll |
| `extension/brandview.js` | The page: Today and This week, narrow first (240 px), all text as text |
| `extension/extension.js`, `extension/view.js` | Wiring, full build only (`FULL` / `opts.brand`) |
| `package.py`, `checkInternVsix.js`, `checkSchoolVsix.js` | Keeps every `brand*` file out of the intern and school builds |
| `brandenginetest.js`, `brandpagetest.js` | `node --test brandenginetest.js`; `PLAYWRIGHT=<playwright module> node brandpagetest.js` |

The tab shows only for a brand's approver (Ali when no approver is set). Engine off = the board's 404 = no tab.

## Applying it

```bash
cd <live SYNAPSE source>          # from ~/.synapse/full-release.json
patch -p1 --dry-run --binary < <repo>/docs/brand-content-engine/synapse/BE2.3.patch
patch -p1 --binary < <repo>/docs/brand-content-engine/synapse/BE2.3.patch
node --test brandenginetest.js && PLAYWRIGHT=<playwright module> node brandpagetest.js
python package.py --intern && node checkInternVsix.js tab-board-intern.vsix
python package.py --school && node checkSchoolVsix.js tab-board-school.vsix
```

**Released in SYNAPSE 1.76.7 (2026-12-11).** This patch is the 1.76.6 -> 1.76.7 diff, so it is a record of what shipped,
not something to apply again. It also carries two fixes found at release: the Approve button no longer wraps mid-word at
sidebar width and a disabled button now looks disabled (`brandview.js`), and `libchecktest.js` builds with a scratch
HOME so a test run can no longer repoint `~/.synapse/full-release.json` at a deleted temp .vsix. If a later source needs
it re-applied and the dry run refuses a hunk, re-apply the wiring by hand (each hunk is a one-line addition beside the
Marketplace's).

## BE3.1: the Ideas view (Release 2)

`BE3.1.patch` is made against SYNAPSE 1.76.7 and ships with the Release 2 SYNAPSE release, never before. It adds a third tab, Ideas, which lists the brand's new and planned ideas. **Add idea** opens a VS Code input box, because the board redraws on every change and would lose typing in an in-page box. **Dismiss** asks first; **Retry** re-runs a failed or paused voice transcription. Voice notes are recorded on the phone page only. The controller is `brandwire.js` (`cleanIdea`, `ideaNote`, `bqidea` / `bqidismiss` / `bqiretry`), the box is `brandsetup.js`, the page is `brandview.js`, the message routing is in `extension.js`, and the tests are `brandideastest.js` (9) plus `brandenginetest.js` (12).

## R2.patch: everything SYNAPSE gets in Release 2

`R2.patch` is cumulative against SYNAPSE 1.76.7 and is the one to apply at the Release 2 ship; `BE3.1.patch` is kept as the record of that ticket. BE3.2 adds source labels (Typed, Voice note, Monday session, Shipped work) and a Note badge for inbox notes (for example "Monday session 2026-12-14: recap missing"), which are never planned.
