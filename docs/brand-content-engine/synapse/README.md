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

**R2.patch released in SYNAPSE 1.82.1 (2026-12-12), late.** The Release 2 ship ticket (BE4.5) closed without this SYNAPSE release; it was found and shipped during BE5.1. Applied to the live source at 1.82.0 (another tab's release, finished and quiet): every hunk applied except the one-line `extension.js` wiring (line endings), re-applied by hand. brandenginetest 12/12, brandideastest 9/9, brandpagetest at 240/300/520 px plus no Brand in the intern build, pagetest / marketpagetest / stratpagetest / workpagetest PASS; checkFullVsix, checkInternVsix, checkSchoolVsix PASS; full build carries exactly brandsetup.js, brandview.js and brandwire.js; full-release.json -> 1.82.1 sha 8dcf5793. A first 1.82.1 build briefly carried five inert .bak files (backups placed inside extension/); rebuilt within two minutes with the backups moved out.

## BE5.1: the Videos view (Release 3)

`BE5.1.patch` is made against SYNAPSE 1.82.1 and ships with the Release 3 SYNAPSE release, never before. It adds a fourth tab, Videos, listing the brand's video library: title, source (host or Uploaded), length, a Monday session badge, and the problem / audience / session tags as text. **Add links** opens a VS Code input box (links separated by spaces or commas) and posts `/api/board/brand-engine/videos/bulk`; **Monday recordings** posts `/videos/recordings`. One request at a time; the list is read again after. A video's own link is never opened from the board (links leave only for our own https host); uploads and tagging are on the phone page. Controller `brandwire.js` (`cleanVideo`, `videoLength`, `bqvadd` / `bqvrec`), box `brandsetup.js` (`askLinks`), page `brandview.js` (`bqvideos`), routing `extension.js`. Tests: `brandvideostest.js` (9), `brandenginetest.js` (12, request list now includes /videos), `brandideastest.js` (9), `brandpagetest.js` (Videos at 240/300/520 px, markup as text, no clickable links).

## BE5.2: transcripts on the Videos view (Release 3)

`BE5.2.patch` is made against the BE5.1 tree (SYNAPSE 1.82.1 + `BE5.1.patch`), so apply BE5.1 first, then this one, with `patch -p1 --binary` (`extension.js` has CRLF line endings; without `--binary` its one hunk is refused). It ships with the Release 3 SYNAPSE release, never before. Each video card gets one line saying where its transcript stands (No transcript yet, queued, waiting for Zoom, ready with its length, failed with the reason in plain words, needs setup, paused at the daily AI limit, or "Links cannot be transcribed here") and the one button it needs: **Transcribe** posts `/api/board/brand-engine/videos/:id/transcript`, **Retry transcript** posts `.../transcript/retry`. Either only queues it; the BrandTranscripts job on the server does the work within 10 minutes. The words match the phone page (`frontend/src/services/brandVideosApi.ts` `transcriptLine`). The transcript states are a second read (`/videos/transcripts`): if it fails, the videos still show with the last known states. Controller `brandwire.js` (`cleanTranscript`, `transcriptLine`, `bqvtrans`), page `brandview.js` (line + button, `.bqtx` styles), routing `extension.js` (`vtrans`). Tests: `brandtranscriptstest.js` (7), `brandvideostest.js` (9, cleaned video now carries `link`), `brandenginetest.js` (12, request list now includes /videos/transcripts), `brandideastest.js` (9), `brandpagetest.js` (transcript lines and buttons at 240/300/520 px, busy disables them).

## BE5.3: clip review on the Videos view (Release 3)

`BE5.3.patch` is made against the BE5.2 tree (SYNAPSE 1.82.1 + `BE5.1.patch` + `BE5.2.patch`), so apply BE5.1, BE5.2, then this one, with `patch -p1 --binary`. It ships with the Release 3 SYNAPSE release, never before. A video whose transcript is ready gets a **Clips** button that opens its clip list (only one video open at a time): each suggestion shows its window ("1:00 to 1:50 · 50s"), hook, business problem, the transcript excerpt and "Lower confidence" when the video had no marked moments. **Suggest clips** posts `/api/board/brand-engine/videos/:id/clips` (the AI is asked once; a second press returns the same clips), **Accept** and **Dismiss** post `/api/board/brand-engine/videos/clips/:clipId/accept|dismiss`. An accepted clip says what its media needs ("Needs media: cut it from the clip spec, then upload the cut." while the cutter is off). Adjusting a window stays on the phone page. One clip action at a time: a double press sends one request. Words match the phone page (`frontend/src/services/brandClipsApi.ts`). Controller `brandwire.js` (`cleanClip`, `bqvclips`, `bqcsuggest`, `bqcaccept`, `bqcdismiss`), page `brandview.js` (`bqclips`, `.bqclip` styles), routing `extension.js` (`vclips|csuggest|caccept|cdismiss`). Tests: `brandclipstest.js` (5), `brandenginetest.js` (12), `brandideastest.js` (9), `brandvideostest.js` (9), `brandtranscriptstest.js` (7), `brandpagetest.js` (clip list, buttons and busy state at 240/300/520 px; run with `PLAYWRIGHT=<path to playwright>`).

## BE5.4: backlog clips in the Ideas view (Release 3)

`BE5.4.patch` is made against the BE5.3 tree, so apply BE5.1, BE5.2, BE5.3, then this one, with `patch -p1 --binary`. One line: an idea whose source is `backlog` (an evergreen clip the daily backlog pass queued) is labelled "Backlog clip" in the Ideas list, matching the phone page (`IdeasPanel.tsx`). The six-pack ideas and notes need no change: they are Monday-session ideas and notes the view already shows. Tests: `brandideastest.js` (9), `brandenginetest.js` (12), `brandclipstest.js` (5).

## BE6.1: the Briefs view and avatar script approval (Release 3)

`BE6.1.patch` is made against the BE5.4 tree, so apply BE5.1, BE5.2, BE5.3, BE5.4, then this one, with `patch -p1 --binary` (`extension.js` has CRLF line endings). It ships with the Release 3 SYNAPSE release, never before. A fifth tab, **Briefs**, lists the week's producer briefs (at most 4 Shorts, M0 Q3): date, series, host, hook, the script or outline, on-screen text, length and aspect ratio, due date and source hosts. Its label counts the avatar scripts waiting on Ali ("Briefs (1 to approve)"). **Approve script** (avatar briefs only) shows the full script in a modal first, then posts `/api/board/brand-engine/briefs/:id/approve-script` with the hash of the script on screen, so a script changed since is refused (StaleScript) and the briefs are read again. **Edit script** opens a VS Code input box with the lines joined by " / "; an approved avatar script goes back to waiting on Ali. A script that names a blocked avatar topic shows why and cannot be approved. The controller is a new module, `brandbriefs.js` (`createBriefs`, `cleanBrief`), because `brandwire.js` is near the file ceiling; `brandwire.js` wires it in (read with the week, reset on a brand switch, `bqbapprove` / `bqbedit`), the box is `brandsetup.js` (`askScript`), the page is `brandview.js` (`bqbriefs`, `.bqscript`), and the routing is `extension.js` (`bapprove|bedit`).

Found while building: the page sent the two new message types but `extension.js` did not route them, so the buttons would have done nothing in the real extension while every test passed. `brandbriefstest.js` now checks that every message type `brandview.js` sends matches the `extension.js` route (it fails with the route removed). Tests: `brandbriefstest.js` (8), `brandenginetest.js` (12, request list now includes /briefs), `brandideastest.js` (9), `brandclipstest.js` (5), `brandvideostest.js` (9), `brandtranscriptstest.js` (7), `brandpagetest.js` (Briefs at 240/300/520 px: script markup as text, no Approve on a real-host brief, busy and blocked states disable Approve).

## BE6.4: video mix flags and published briefs in the Briefs view (Release 3)

`BE6.4.patch` is made against the BE6.1 tree, so apply BE5.1, BE5.2, BE5.3, BE5.4, BE6.1, then this one, with `patch -p1 --binary`. It ships with the Release 3 SYNAPSE release, never before. The Briefs view now shows the week's video mix flags from `GET /api/board/brand-engine/briefs` (`mix.flags`: no video with Ali on camera, the avatar share over the cap, an avatar video on a blocked topic) as notes above the briefs, each starting "Video mix:". They are flags only: nothing is changed or cancelled. A brief whose video is recorded on YouTube (status `published`) now shows as **On YouTube** instead of being dropped by the cleaner. The YouTube checklist and the paste-back of the published URL are on the producer page (Enterprise), not in SYNAPSE. Files: `brandbriefs.js` (`cleanMix`, the `published` status, `briefMix` in the view), `brandview.js` (one line in `bqbriefs`), `brandbriefstest.js` (+1, now 9). Checked: brandbriefstest 9/9, brandenginetest 12/12, brandideastest 9/9, brandvideostest 9/9, brandtranscriptstest 7/7, brandclipstest 5/5, brandpagetest at 240/300/520 px plus no Brand in the intern build.

## Release 3 SYNAPSE release

**BE5.1, BE5.2, BE5.3, BE5.4, BE6.1 and BE6.4 released in SYNAPSE 1.94.1 (2026-12-14).** Applied in order to the live source at 1.94.0 (another tab's release, quiet for over 20 minutes) through a staging copy first: every hunk applied, no rejects. brandenginetest 12, brandideastest 9, brandvideostest 9, brandtranscriptstest 7, brandclipstest 5, brandbriefstest 9 (51/51); brandpagetest at 240/300/520 px plus no Brand in the intern build; pagetest, marketpagetest, entpagetest PASS; checkFullVsix, checkInternVsix, checkSchoolVsix PASS; the full build carries exactly brandbriefs.js, brandsetup.js, brandview.js and brandwire.js; full-release.json -> 1.94.1 sha 78b9c659. Originals kept outside the source in C:/dev/tb-backup-1.94.0-r3.

## BE7.3: the Results view and "Approve with the link" (Release 4)

`BE7.3.patch` is made against SYNAPSE 1.99.2 and applies with `patch -p1 --binary`. It ships with the Release 4 SYNAPSE release, never before. If the live source has moved on, apply it to a staging copy first. A sixth tab, Results, shows clicks, sign-ups and booked calls per post and video, plus the LinkedIn and YouTube numbers with the days they cover, from `GET /api/board/brand-engine/results`. It is read only: importing the LinkedIn file and typing numbers stay on the phone page. A post refused for its link (409 `LinkPlacement`) now offers **Approve with the link**, for the exact revision that was refused. Files: `brandresults.js` (new), `brandwire.js`, `brandview.js`, one line in `extension.js`. Checked: brandresultstest 6 (new), brandenginetest 12, brandideastest 9, brandvideostest 9, brandtranscriptstest 7, brandclipstest 5, brandbriefstest 9; brandpagetest at 240/300/520 px plus no Brand in the intern build.

Released in SYNAPSE 1.104.1 on 2026-12-22, after Release 4 was deployed.

## BE8.1: what's working and grid changes in the Results view (Release 5)

`BE8.1.patch` is made against SYNAPSE 1.108.2 and applies with `patch -p1 --binary` (`extension.js` has CRLF line endings). It ships with the Release 5 SYNAPSE release, after Release 5 is deployed, never before. Apply it to a staging copy first. The Results tab opens with **What's working**, read from `GET /api/board/brand-engine/results/whats-working`. It shows every kind of post, pillar and format as a plain line ("Document posts (format): median score 12 vs brand median 6, 5 posts.") with a pill: Beats the brand, Trails the brand, About level or Too few posts. When there are too few posts it says so, with the real count. Below that come the grid changes waiting for Ali, each with its reason. **Approve** asks first ("Change the grid?") and then posts `/api/board/brand-engine/results/proposals/:id/approve`. **Dismiss** posts `.../dismiss`. If the grid has moved past a change, that change can only be dismissed. A 409 shows the server's words on that change and reads the list again. The tab label counts the changes ("Results (2 to decide)"). Only one decision per change runs at a time. Tagging, the LinkedIn import and typing numbers stay on the phone page. Files: `brandresults.js` (`cleanWorking`, decisions, `bqwapprove`/`bqwdismiss`), `brandwire.js` (passes confirm and onChange, routes the two messages), `brandview.js` (`bqworking`, tab label), `extension.js` (`wapprove|wdismiss`). Checked on the staging copy: brandresultstest 11 (5 new), brandenginetest 12 (the request list now includes /results/whats-working), brandideastest 9, brandvideostest 9, brandtranscriptstest 7, brandclipstest 5, brandbriefstest 9 (every page message has an extension.js route). brandpagetest passed at 240/300/520 px, covering verdicts and reasons with markup shown as text, an expired change with Approve disabled and the busy state; the intern build has no Brand. 11/11 controller mutants were killed. checkFullVsix, checkInternVsix and checkSchoolVsix run at release, on the built VSIX.
