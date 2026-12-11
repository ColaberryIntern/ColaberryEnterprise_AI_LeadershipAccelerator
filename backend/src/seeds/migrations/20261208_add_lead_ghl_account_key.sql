-- Record WHICH GoHighLevel sub-account a lead's contact id lives in (2026-12-08).
--
-- WHY THIS COLUMN EXISTS. `leads.ghl_contact_id` names a contact but not the sub-account holding
-- it, and a GHL contact URL needs both: https://app.gohighlevel.com/v2/location/<LOCATION>/contacts/detail/<ID>.
-- Until now the UI hardcoded one location in seven files, so every link pointed at Agent Cory AI
-- whether the person was there or not. The obvious fix, resolving the location from the lead's
-- ROUTE, is wrong for anyone whose route changed after their contact was created: on 2026-12-08
-- the `alumni` source group was repointed from the default account to School of Data Analytics,
-- and the 5,481 alumni contacts already written stayed in Agent Cory AI. A route-derived link
-- would send an operator to School, where GHL answers with an EMPTY record rather than an error -
-- a dead end that reads as missing data rather than a wrong link.
--
-- So the account is recorded as a FACT at write time rather than re-derived from policy that
-- moves. Where it is recorded, it wins; where it is null, the link falls back to the route, which
-- is the best guess available and exactly today's behaviour.
--
-- ADDITIVE ONLY. One nullable column on `leads`. Nothing existing is altered or dropped, no
-- constraint is added, and no current behaviour changes until code reads the column. A NULL is a
-- real and expected state: it means "we never recorded where this contact was written".
--
-- Idempotent: IF NOT EXISTS. Safe to run twice; the second run is a no-op.
--
-- Rollback: ALTER TABLE leads DROP COLUMN IF EXISTS ghl_account_key;
--   (nothing depends on it; the link resolver treats an absent column value as "fall back to the
--   route", which is the behaviour that shipped before this column existed.)
--
-- Run on prod BEFORE the deploy:
--   docker exec -i accelerator-db psql -U accelerator accelerator_prod \
--     < backend/src/seeds/migrations/20261208_add_lead_ghl_account_key.sql
--
-- Then backfill the rows that already carry a contact id:
--   docker exec accelerator-backend node dist/scripts/backfillLeadGhlAccountKey.js --apply

BEGIN;

-- VARCHAR(64) matches the account-key vocabulary in ghl/ghlCredentials.ts, whose keys are
-- settings-name fragments ('default', 'school_of_data_analytics'), not free text.
ALTER TABLE leads ADD COLUMN IF NOT EXISTS ghl_account_key VARCHAR(64);

COMMENT ON COLUMN leads.ghl_account_key IS
  'The GHL sub-account that leads.ghl_contact_id lives in, as recorded when the contact was written. NULL means unrecorded, and the contact link falls back to the lead''s current route.';

-- Only rows that HAVE a contact id are ever read through this column, and the link resolver
-- groups by account key, so the useful index is the partial one.
CREATE INDEX IF NOT EXISTS idx_leads_ghl_account_key
  ON leads (ghl_account_key)
  WHERE ghl_contact_id IS NOT NULL;

COMMIT;
