# Session CC-20261212-sjvp: agent projects need their own git repo

- [x] Agent build: no work tab opens until the project has its own GitHub repo
  - Date: 2026-12-13
  - Session: CC-20261212-sjvp
  - What changed: GET /api/board/builder reads each agent project's own repo (github_connections.project_id, via boardPresence.reposForProjects) and returns it as domains[].repo. A project without one has every unfinished work tab (STORY-000, Research, capabilities) closed with the reason (workTabs.gateOnRepo). A failed read fails closed with a "refresh" reason and is logged (board_builder_project_repo_failed). When a repo is linked, the story prompts name that repo instead of the builder's other repos.
  - Verification: boardBuilderRoutes.test (no repo: STORY-000 closed; repo: open and the prompt names it; read failing: closed + logged) and workTabs.test (gateOnRepo) pass, 57/57 across 4 suites; removing the gate fails 3 tests. Backend tsc (TS 5.9.3) clean apart from a planted control error.
  - Notes: Ali, 2026-12-13: "I should not be able to start an agent build without having a git repo for each project. This is for Agent projects only." Synapse 1.87.0 shows "Git repo: <name>" or a warning on each agent project card.
