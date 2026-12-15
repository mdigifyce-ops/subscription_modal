-- On Supabase, tables in the public schema can be reached through its Data API with the public anon key.
-- Row-level security with no policies blocks that API completely. This app is unaffected: it connects as
-- the tables' owner, which RLS does not apply to. Harmless on plain PostgreSQL.

ALTER TABLE "subscription" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "payment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "webhook_event" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "php_migration" ENABLE ROW LEVEL SECURITY;
