-- Voice AI Studio (VS1.4) rollback. REVIEWED, NEVER RUN WITHOUT ALI'S APPROVAL.
-- Drops only the 24 voice_* tables the Voice Studio created (voiceStudioTableSpecs.ts; a test keeps
-- this list in step). It does not touch voice_dial_log, communication_logs or any legacy table. Run
-- only after confirming the tables hold no rows you need (SELECT count(*) on each), and only while
-- VOICE_STUDIO_ENABLED is off.
-- Agent Builder Release 3 tables first (deliveries reference hooks), then call-scoped tables, which
-- reference voice_calls.
BEGIN;
DROP TABLE IF EXISTS voice_webhook_deliveries;
DROP TABLE IF EXISTS voice_job_request_emails;
DROP TABLE IF EXISTS voice_post_call_hooks;
DROP TABLE IF EXISTS voice_custom_tools;
DROP TABLE IF EXISTS voice_knowledge_imports;
DROP TABLE IF EXISTS voice_knowledge_entries;
DROP TABLE IF EXISTS voice_knowledge_sources;
DROP TABLE IF EXISTS voice_phone_mocks;
DROP TABLE IF EXISTS voice_call_history;
DROP TABLE IF EXISTS voice_allocations;
DROP TABLE IF EXISTS voice_token_uses;
DROP TABLE IF EXISTS voice_usage;
DROP TABLE IF EXISTS voice_artifacts;
DROP TABLE IF EXISTS voice_tool_runs;
DROP TABLE IF EXISTS voice_turns;
DROP TABLE IF EXISTS voice_call_events;
DROP TABLE IF EXISTS voice_dial_reservations;
DROP TABLE IF EXISTS voice_calls;
DROP TABLE IF EXISTS voice_test_cases;
DROP TABLE IF EXISTS voice_evaluation_runs;
DROP TABLE IF EXISTS voice_routes;
DROP TABLE IF EXISTS voice_numbers;
DROP TABLE IF EXISTS voice_agent_versions;
DROP TABLE IF EXISTS voice_agent_profiles;
COMMIT;
