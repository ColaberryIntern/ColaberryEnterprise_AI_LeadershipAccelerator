# SYNAPSE Brand engine tab (BE2.3)

SYNAPSE (the Tab Board extension) is not in this repository. Its live source is the folder named in
`~/.synapse/full-release.json` (`C:/dev/tb-1730` at 1.74.1). `BE2.3.patch` adds the Brand engine tab to it, and is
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

Made against 1.74.1; it applied cleanly to the live source on 2026-12-11. If the dry run refuses a hunk, the source has
moved on: re-apply the wiring by hand from the patch (each hunk is a one-line addition beside the Marketplace's).
