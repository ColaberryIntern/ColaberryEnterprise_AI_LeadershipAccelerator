# Session CC-20261211-7558: SYNAPSE School, My Project lists every project

- [x] Board API: list a student's projects and read stories for one of them
  - Date: 2026-12-12
  - Session: CC-20261211-7558
  - What changed: `boardSchoolRoutes.ts` gains `GET /api/board/school/projects` (every project of the student's own enrollment, oldest first, with story and done counts and the active one marked). `GET /api/board/school/stories` accepts `?projectId=` for one of the student's own projects. A project that is not theirs is a 404, and a malformed id is a 400 with nothing read. With no `projectId`, the route works exactly as before (the active project). The new `myProjects` dependency is optional, so existing fakes and callers are unchanged.
  - Why: Ali (2026-12-12): "When I go to the Project student section, I should see all my projects and if I click on one, it should filter by the task in that project. Right now it's all jumbled together." Until now the board could read only the active project, so SYNAPSE had no way to list projects.
  - Verification: `boardSchoolRoutes.test.ts` passes 17 of 17, including 7 new tests: the list with counts and the active flag; an active project missing from the list is still listed; `?projectId=` for their own project; someone else's project is a 404; a malformed id is a 400; a non-student gets a 401; a database failure is a 500 that says one sentence. Mutation check: removing the ownership guard makes the 404 test fail. `tsc --noEmit` (TypeScript 5.9.3) is clean for the backend.
  - Consumer: SYNAPSE 1.79.0 (local extension, not in this repo). On My Project it shows the list first; Open shows that project's stories grouped by release; "All projects" goes back. While this route is not yet deployed (a 404), SYNAPSE shows the active project as before.
  - Failure modes: a database error on either route is logged and answered with a 500 that says one sentence. Both routes are read-only and idempotent. The list is capped at 50 projects.
