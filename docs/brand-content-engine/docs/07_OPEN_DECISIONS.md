# 07. Open decisions for Ali

Answer these before or during R0. Each has a recommended default so the build is not blocked.

| # | Decision | Recommended default | Why it matters |
|---|---|---|---|
| 1 | Brand name and slug | **Decided 2026-12-11: "Split the Work", slug `split-the-work`** (named after the Human / Agent Split method; replaces the placeholder "The Workflow Architect") | It is the record everything hangs on. Renaming later is possible but touches links. |
| 2 | Landing page domain | A path under an existing Colaberry domain now. A personal domain later if wanted. | A new domain needs DNS and certificate work. Tracking works either way. |
| 3 | Posting times | 7:45 AM and 12:15 PM Central | These are starting settings. Adjust after four weeks. |
| 4 | Evening email time | 6:00 PM Central | When Ali is most likely to approve from his phone. |
| 5 | Link placement | Links on offer posts only, at the end. First comment as a two-week test. | Sources disagree on whether first-comment links are held back. |
| 6 | Transcription service | Use whatever the repo already has. If nothing, Ali picks one. | New external or paid service is a governance boundary in `CLAUDE.md`. |
| 7 | Video cutting and captions | Same. Fallback is clip spec only, with a person cutting. | Same boundary. Also server load for video processing. |
| 8 | Where recordings and existing promos live | Tell Claude Code the location (YouTube channel, drive, storage bucket) | Needed to ingest the backlog and each Monday recording. |
| 9 | LinkedIn analytics access | Start with import and manual entry. Decide later whether to apply for the analytics scope. | Applying means a LinkedIn review and adds a scope to the app. |
| 10 | Company page reshare | Not in the first four releases | Needs organization posting approval from LinkedIn. |
| 11 | Who else can see and act on this brand | Ali only, plus one named backup approver | Approval should not default to the whole marketing team. |
| 12 | Clients cleared to appear in clips and proof | None until listed | Protects client confidentiality. |
| 13 | Daily AI and transcription spend cap | Set a number in the profile | The system stops and tells Ali at the cap. |
| 14 | Booking: form or calendar widget | The intake form already tied to enterprise intake | Reuses existing lead creation. |
| 15 | Autonomy | Level 2, approve to post. No auto-approve. | Keeps Ali as the approver of everything under his name. |
| 16 | Monday session call to action for businesses | "Book a 15 minute Split" | One clear next step for the business audience. |

| 17 | YouTube channel name and handle | Ali's name plus the brand line | Hard to change once people know it. |
| 18 | Home channel for each existing weekly Short | AI news on Ali's channel. Class-topic and parody Shorts stay on Colaberry's. | One home per video avoids the same upload competing with itself. |
| 19 | Publish day for This Week in AI | Thursday | Sets the afternoon slot and the brief due date. |
| 20 | YouTube API audit | Start with handoff. Apply for the audit once the weekly rhythm holds for a month. | API uploads from an unaudited project are locked private. |
| 21 | Who uploads to YouTube during handoff | The video producer, from the engine's package | Needs channel manager access for him. |
| 22 | Avatar share cap | No more than half of weekly videos | Keeps the real person visible and the channel clear of the templated-content policy. |
| 23 | Avatar disclosure wording | "Presented by my AI avatar" | Used on every avatar video, every network. |
| 24 | Producer's weekly capacity | 1 long-form and 5 Shorts | The plan scales the series to what he can make. |

## Things Claude Code must not decide alone

- Adding any external or paid service.
- Changing the AI model class.
- Requesting additional LinkedIn scopes.
- Altering an existing table's shape.
- Turning the flag on in production or publishing the first live post.
- Using any client's name, data or screens.
- Uploading to YouTube through the API, or requesting any YouTube scope.
- Releasing an avatar script for production. Only Ali approves scripts in his likeness.
