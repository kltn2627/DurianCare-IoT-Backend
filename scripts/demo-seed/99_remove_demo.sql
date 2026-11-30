-- Removes the demo engineers created by 01_engineers.sql (and their connections / applications).
-- Mongo documents from 02_farm_cultivation_chat.js: see 99_remove_demo.js.
-- Synthetic sensor history is removed with the backfill tool's own rollback:
--   BACKFILL_APPLY=true BACKFILL_ROLLBACK_RUN_ID=<run id> node scripts/backfill-telemetry-history.js
BEGIN;
DELETE FROM duriancare_auth.user_connections WHERE requester_id::text LIKE 'd3a00000-%' OR receiver_id::text LIKE 'd3a00000-%';
DELETE FROM duriancare_auth.engineer_applications WHERE user_id::text LIKE 'd3a00000-%';
DELETE FROM duriancare_auth.user_profiles WHERE user_id::text LIKE 'd3a00000-%';
DELETE FROM duriancare_auth.users WHERE id::text LIKE 'd3a00000-%';
COMMIT;
