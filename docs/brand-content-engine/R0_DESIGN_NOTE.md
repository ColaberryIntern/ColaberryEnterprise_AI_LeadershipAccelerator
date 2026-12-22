# Brand Content Engine: R0 design note (BE0.2)

Session CC-20261210-86k5, 2026-12-11. Built on origin/main 3ff4ee0c9. Read this with `REPO_FACTS.md`, which
records the status of every fact, and the Build Contract on Basecamp, which records every correction.
The kit's own design is `docs/03_ARCHITECTURE.md`. This note covers only what changes from it and why.

## 1. Decisions in force (M0, Ali, 2026-12-11)

Every question went with option A:

| Question | Answer |
|---|---|
| Q1 | Brand: The Workflow Architect. **Still open:** Ali may switch to his own name, with the avatar named A.L.I. The brand record is created at BE1.2, and the name and slug come from one seed constant, so switching is a one-line change until then. |
| Q2 | Phone page plus email links, with SYNAPSE on the laptop |
| Q3 | 4 Shorts a week |
| Q4 | This Week in AI moves to Ali's channel |
| Q5 | whisper-1 |
| Q6 | Clip spec, with the cutter off by default |
| Q7 | The two doors go to /demo-pilot (the AI interview; was /ai-pilot until BE7.2) and the Monday sign-up |
| Q8 | Links on offer posts only, at the end |
| Q9 | A path on the Enterprise site |
| Q10 | $5 a day |

## 2. Confirmed map: differences from the kit that shape the design

| Kit says | Repo has | Design response |
|---|---|---|
| Brand rules exist | The seed has no runner. Emoji, placement rate and hashtag cap are not enforced | BE1.2 is a runnable, idempotent seed. It adds 6 rules to the brand's rule set |
| `ChannelAccount.scopes` / `health` | `granted_scopes`, `missing_scopes`, `last_health_*` | Read those fields. No schema change |
| A LinkedIn reconnect warning reaches Ali | Warns at 14 days, in the UI only (overviewHealth.ts EXPIRY_WARNING_DAYS). No email. Tokens cannot be refreshed (linkedInAdapter refreshCredential throws), so Ali reconnects about every 60 days | BE1.5 adds a daily check that emails Ali at 7 days and shows the warning in the tab, keyed (account, date) |
| `MediaAsset.duration` / `rights` | `duration_ms`, `rights_holder`, `rights_expires_at` | Same |
| A Synapse tab that also works on a phone | SYNAPSE is a VS Code extension | One service, two route sets: `/api/admin/marketing/brand-content/*` (the phone page) and `/api/board/brand-engine/*` (SYNAPSE) |
| A landing page form | No form (PH1) | Doors go to `/demo-pilot` (the AI interview; was `/ai-pilot` until BE7.2) and the Monday sign-up, with `?tl=<short code>` carried through |
| First-comment link, API metrics | Not supported by the adapter | Not built. Import and manual entry only |
| A content plan table to add | `weekly_live_content_pieces` exists but is per session, per Short | New `content_plan_slots`. YouTube briefs read the Shorts plan through `contentStore` |
| Transcription and cutting are open governance items | whisper-1, Zoom VTT and ffmpeg already exist | Reused, so nothing is escalated. The cutter ships off |

## 3. Final schema (`db/ensureBrandContentSchema.ts`: additive, lazy-created, no existing table altered)

| Table | Key columns | Unique |
|---|---|---|
| `brand_content_programs` | `brand_id`, `voice` jsonb, `pillars` jsonb, `slot_grid` jsonb, `series` jsonb, `ctas` jsonb, `approver_admin_id`, `channel_account_id`, `landing_page_id`, `link_placement` ('end_of_post'), `autonomy_level` smallint (1 or 2), `digest_time_local` ('18:00'), `daily_ai_cap_usd` numeric (5), `clip_cutter_enabled` bool (false), `enabled` bool | `brand_id` |
| `brand_content_program_edits` | `program_id`, `actor_admin_id`, `diff` jsonb (before and after per field; not `changed`, which clashes with Sequelize `Model.changed()`), `created_at` | none (append only) |
| `content_plan_slots` | `brand_id`, `local_date` date, `slot_key` ('am' or 'pm'), `scheduled_for` timestamptz (UTC), `pillar`, `format`, `fallback_format`, `cta_audience`, `idea_item_id`, `content_item_id`, `state`, `reason`, `mix_report` jsonb | `(brand_id, local_date, slot_key)` |
| `brand_ai_usage` | `brand_id`, `usage_date`, `kind` ('draft' or 'transcribe'), `cost_usd`, `calls` | `(brand_id, usage_date, kind)` |
| `content_approval_digests` (R2) | `brand_id`, `digest_date`, `sent_at`, `item_ids` | `(brand_id, digest_date)` |
| `content_action_tokens` (R2) | `token_hash`, `content_item_id`, `revision`, `action`, `expires_at`, `used_at` | `token_hash` |
| `media_transcripts` (R3) | `media_asset_id`, `segments` jsonb, `provider`, `status`, `error_class` | `media_asset_id` |
| `video_briefs` (R3) | as in kit 03 | `(brand_id, local_date, slot_key)` |
| `content_performance_snapshots` (R4) | as in kit 03, plus `source` | `(content_item_id, provider, captured_date, source)` |

Slot states: open, planned, drafted, needs_media, ready_for_review, approved, scheduled, published, skipped,
missed. The slot mirrors its item. The item's ContentItem status stays the single source of truth for
approval.

## 4. Routes (Zod on every one)

- **Admin** (`requireAdmin`, then a brand-permission check for the program approver and named brand admins):
  - `GET/PUT /api/admin/marketing/brand-content/program`
  - `GET /api/admin/marketing/brand-content/week?start=YYYY-MM-DD`
  - `POST /api/admin/marketing/brand-content/items/:id/{approve,skip,reschedule}`
  - Later releases add `/ideas`, `/videos`, `/results`.
- **Board** (`requireBoard`, then the same permission check): `/api/board/brand-engine/*`, which reads the same service. It holds no logic of its own.
- **Public** (rate limited): `GET /content-action/:token` (confirm page, no side effects) and `POST /content-action/:token`.

## 5. Jobs (`services/scheduling/brandContentCrons.ts`, America/Chicago, registered only with the flag on)

| Job | When (Central) | Key | Release |
|---|---|---|---|
| LinkedIn reconnect check | daily 8:00 AM | (account, date) | 1 |
| Plan next week | Fri 3:00 PM | slot unique key | 2 |
| Fill and draft | daily 5:00 AM, 1:00 PM | slot state | 2 |
| Monday session intake | Tue 5:00 AM | (brand, session, idea_kind) | 2 |
| Evening digest | daily 6:00 PM | (brand, digest_date) | 2 |
| Unapproved at 30 min | every 5 min | slot state transition | 2 |
| Weekly briefs | Fri 3:00 PM | brief unique key | 3 |
| Scorecard | Mon 7:00 AM | (brand, week_start) | 4 |

## 6. The flow and the one rule

```
idea -> planner (slot planned) -> drafter (item draft; slot drafted or needs_media)
     -> validateItem passes -> send_for_approval (item ready_for_review)
     -> decideApproval by Ali (item approved) -> runComposerAction schedule (PublishingJob)
     -> publishingWorker -> linkedInAdapter (or dry run) -> published
```

The approval queue only calls `decideApproval` and `runComposerAction`, which already exist. The guard
test in BE2.4 walks every transition into `scheduled` or `publishing` and fails if any of them is
reachable without an approval on the current revision.

## 7. Governance items still open

None are blocking at R0. The items that stay with Ali are each a milestone:
- turning the flag on and the first live post (M2);
- the YouTube channel and producer access (M3);
- any LinkedIn or YouTube scope (none requested);
- any client in a clip (none cleared).

## 8. The mock

`R0_MOCK.html` shows the phone page (Today, This week, Ideas, Videos, Results) at phone width, and the
evening email. All content in it is marked SAMPLE.
