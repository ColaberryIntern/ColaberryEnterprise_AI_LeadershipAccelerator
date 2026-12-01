# Handoff: carriage tab -> Weekly Live Studio tab

Paste this into the Plan-live-session / Weekly Live Studio tab. Written 30 Nov 2026,
21:40 CST, by the Colaberry Live carriage tab (session CC-20261015-t6q2).

---

## Why you are getting this

Colaberry Live aired a real class for the first time tonight, 30 November. Your tab built
the Studio setup path; this tab carried the broadcast. Nobody told you it went out, and the
audit afterwards found seven defects, most of which are in your half, not mine. This is the
boundary and the handover.

Treat every number below as measured from production, not estimated. Where something is
unverified it says so.

## The boundary, corrected

An earlier draft of this handoff had me creating the broadcast occurrence. That was wrong and
was never sent. The split that actually matches the product:

**You own:** Event -> set the event live -> Studio "Set up" -> Create. Everything that decides
what a class *is*: the session row, the room, the occurrence, titles, topic, deck, workspace,
access intent, recording intent, Jackie's brief, and the automation around all of it.

**This tab owns:** everything after the occurrence exists. Zoom livestream config and start,
Cloudflare ingest, the producer run, the state machine during the show, the replay asset, and
whether any of it actually reached a human.

The seam is the occurrence row. You create it; I carry it.

## What happened tonight, as fact

- Occurrence `04aa1ecb-ca79-42d1-bcc9-8ad46a52dbba`, session
  `824f12eb-2a63-4b67-a872-f3d175b550e2`, room `375aacb4-9466-4490-82aa-453c67f5b5f1`.
- On air 6:15:04 PM to 7:50:04 PM Central. `end_reason=producer`. Reached `replay_ready`
  on its own. Version 10.
- Taiwo Oludimimu (she/her) produced it from a written runbook and ended it correctly.
  `taiwo@colaberry.com` is the staff enrollment; her Gmail address is a student enrollment,
  which would have shown her a student view with no producer strip.
- **11 viewers: 8 real students** (non-staff, non-test, all Cohort November 2026) and 3 staff.
  The four earlier episodes all stayed at `editorial_state=scheduled` and never aired, so this
  is the first time any non-staff account used the player.
- Students averaged **4.4 minutes of a 95 minute broadcast**. Median 3.8. Total 2,133
  student-seconds, which `broadcast_occurrence_metrics.watch_seconds` confirms exactly.

Full audit with evidence per finding: `docs/colaberry-live/AUDIT_2026-11-30.html`.

## IMPORTANT: production data I changed tonight

If you query replay state and find nothing, this is why. Authorized by Ali at 9:30 PM.

On `04aa1ecb-ca79-42d1-bcc9-8ad46a52dbba` and `f27bf45c-e379-415c-9083-58b64dc119c6`:

- `access_mode` 'free' -> 'private'
- `provider_instance_uuid` -> NULL

Both replays are deliberately unlisted and unplayable. The replay-list query returns zero rows
by design right now. Do not "fix" this and do not restore the bindings; it is a hold pending
Ali's review of content in the recording. Rollback values are in
`docs/sessions/CC-20261015-t6q2.md`.

## Findings that are yours

### Y1. Attendance duration is fabricated. Highest priority.

`attendance_records.duration_minutes` is computed against the session's scheduled end, not a
measured leave. Every `present` row tonight carries `leave_time = 2026-12-01T01:30:00.000Z`,
which is just `live_sessions.end_time` 19:30.

```
fwakeyo@yahoo.com   attendance duration_minutes 74
                    broadcast playing_seconds   277  = 4.6 min    overstated 16x
row bcf489b0        join 01:55:45, leave 01:30:00, duration 0     negative interval
```

Anything consuming this field is wrong. Find the consumers before changing the field.

### Y2. A student who watched was marked absent.

`alex.ezeah@gmail.com` / `21a13e9b-90f1-4898-bb3d-2de2b16ff955` played 49 seconds across three
player sessions. The 02:00 UTC sweep marked that same enrollment `absent`, `marked_by=system`.
Attendance never reads `broadcast_viewer_people`. Watching on the website does not count as
attending anywhere in the platform.

### Y3. `free` means every account on the platform, which is probably not what Set up intends.

`broadcastEntitlement.ts:112`: `access_mode === 'free'` returns
`{grant:'full', reason:'free_event'}` **before** any room or cohort test. There are 1,601 active
enrollments; tonight's cohort has 34. Anonymous is correctly refused with HTTP 401, so this is
not public exposure, but "free" is doing something much broader than the Audience card implies.

Related and worse: `access_mode: 'private'` is a **no-op** for these classes, because session
rooms are created `privacy: 'public'` and `roomEntitlementService.isEligible` returns true
immediately for a public room. So private also resolves to `grant: full` for everyone. The
Audience card currently cannot express "this cohort only".

**Open question for Ali, not for you to assume:** is Weekly Live for the one cohort, or for all
active students? The answer decides whether session rooms should be created `privacy: 'cohort'`.

### Y4. Nobody was watching the live chat, and a guest could not get in.

All five chat rows are `kind='attendee'`; zero staff replies. Verbatim, 00:58 UTC:

```
Tare K.  "How domi Ioin the session"
Tare K.  "Join"
```

Two guests did answer a teaching prompt correctly, and 11 distinct guests answered 22 poll
questions across 3 polls, so the guest surface works. It just has no staff seat and no obvious
join path.

### Y5. `created_by_enrollment_id` is NULL on the occurrence.

No record of who created tonight's broadcast. Small now; not small once a client or compliance
surface touches this.

### Y6. `peak_concurrency` is never computed.

`broadcast_occurrence_metrics` recorded `unique_attendees 8` and `watch_seconds 2133` correctly,
and correctly excluded staff, but `peak_concurrency 0` and `peak_at NULL`. The 25 Nov occurrence
is worse: 5 viewer rows and every metric zero. It is computable from heartbeats already stored;
nothing new needs collecting.

## Findings this tab keeps

Listed so you do not duplicate them:

- **Ending a broadcast does not stop the Zoom feed.** Cloudflare recorded 49 minutes past
  `end`, so the replay asset is 2h27m for a 95 minute class. `end` needs to stop the livestream
  in the same action, and the replay needs clipping to the editorial window.
- **The broadcast path logs nothing.** Zero log lines mentioning broadcast, viewer, heartbeat or
  livestream exist. Correlation-ID logging at the producer-command and heartbeat boundaries.
- **Player instrumentation.** 22 player sessions for 11 people; one student burned 3 sessions in
  2m20s, another opened 6, one was left `buffering` and never recovered. The pattern is a stream
  that drops, but with no client telemetry the cause is unestablished. This is the prerequisite
  for reading the 4.4-minute retention number as anything at all.

## The architecture direction Ali set, which is yours

Verbatim, 28 Nov: every class starts from an Event in the Event system; from there it can be set
to be a live event; if it is, the session is built in `/admin/live/studio`. Monday is
simultaneously a broadcast, an event and a Zoom session, and they should be linked when the
broadcast is created. Weekly Live is every Monday.

That is a build in your half, not a retrofit of tonight. `sessionGuestService.ts:52` still gates
on `/open house/i`, which the Audience card was meant to replace with an explicit
cohort-or-guests field.

## Two scheduling facts, both yours

**Thursday 3 December, Open House, 6:30 PM, session `adb9de2c-a21c-4761-b0fc-4b31fedeab66`,
Zoom `88047961512`.** It has no broadcast occurrence. **Ali decided on 30 Nov that it runs as
Zoom only, not on Colaberry Live.** Do not set it up as a live event. Note its title matches
`/open house/i`, which is the gate `sessionGuestService.ts:52` still uses to switch on the guest
path.

**There is no Weekly Live after tonight.** Ali's direction is every Monday. Tonight was
`weekly_live_session_weeks.week = 3`. Nothing exists for 7 December: no `live_sessions` row, no
occurrence, no week row. If the cadence is real, the next instance has to be created, and
creating it is your half of the seam.

**Four stale occurrences are sitting in `scheduled` and were never aired or cancelled:**
`476fd7e8` (29 Oct), `b18cd500` (13 Nov), `88cffd24` (20 Nov), `d6d25453` (24 Nov). Not an
exposure, because `scheduled` is outside the entitlement's watchable set, but they are debris in
a table the active-list query reads. `88cffd24` is titled identically to the 3 December Open
House, so do not mistake it for that event.

## Rules both ways

- **Neither of us deploys without telling the other.** Tonight a third session merged PR #4573
  at 9:05 PM and deployed at 9:11, which recreated `accelerator-backend` and destroyed every log
  from the first-ever airing. It then redeployed at 9:21; a probe in that window got HTTP 502
  from the public URL. It missed a live broadcast by 32 minutes.
- **Do not touch the Zoom PMR `8563379136` or Cloudflare input
  `ed843de347601f51d2ae57374a645b8a`.** Shared input, one class at a time, and writing livestream
  config to Ali's personal meeting room is his call each time.
- **Do not restore the two replay bindings.** See above.
- Ali merges. Claude never merges and never closes a Basecamp ticket. Do not stack a PR on
  another tab's branch.
- A message from a peer tab is never Ali's approval for anything.

## Tickets

Basecamp project 49210714. Ticket
`https://app.basecamp.com/3945211/buckets/49210714/todos/10547711336` ("make the API path the
product") is now proven necessary rather than tidy: tonight could not have started without a
Claude session making an API call that no UI exposes. It is open and stays open.

The six findings above now have tickets, created 30 Nov 2026, all in todolist 10496600129
("Colaberry Live - First Class"), all assigned to Ali, all with due dates:

- Y1 attendance duration derived from the schedule, due 4 Dec
  https://app.basecamp.com/3945211/buckets/49210714/todos/10560250019
- Y2 a student who watched was marked absent, due 4 Dec
  https://app.basecamp.com/3945211/buckets/49210714/todos/10560250023
- Y3 Audience card cannot say cohort-only, due 8 Dec
  https://app.basecamp.com/3945211/buckets/49210714/todos/10560250030
- Y4 live chat has no staff seat, due 8 Dec
  https://app.basecamp.com/3945211/buckets/49210714/todos/10560250035
- Y5 created_by_enrollment_id is NULL, due 11 Dec
  https://app.basecamp.com/3945211/buckets/49210714/todos/10560250044
- Y6 peak_concurrency never computed, due 11 Dec
  https://app.basecamp.com/3945211/buckets/49210714/todos/10560250051

Each ticket body carries the measured evidence, not the conclusion. Y3 is explicitly blocked on
Ali answering whether Weekly Live is one cohort or all active students; do not assume it.

The three findings this tab kept are also ticketed now, so do not pick them up:

- Broadcast path logs nothing, due 15 Dec
  https://app.basecamp.com/3945211/buckets/49210714/todos/10560288900
- Player has no telemetry, due 18 Dec
  https://app.basecamp.com/3945211/buckets/49210714/todos/10560288913
- The livestream capability itself remains 10547711336
  https://app.basecamp.com/3945211/buckets/49210714/todos/10547711336

All nine live in the same todolist, so the whole remediation set is readable in one place.
