\set ON_ERROR_STOP on
-- Restrict the fixture to this connection's temporary tables.
CREATE TEMP TABLE "User" (id int PRIMARY KEY, "subscriptionStatus" text, credits int, "lemonSqueezyCustomerPortalUrl" text);
SET search_path = pg_temp;
INSERT INTO "User" VALUES (1,'cancel_at_period_end',3,'legacy'), (2,'deleted',9,NULL), (3,'past_due',1,NULL), (4,NULL,0,NULL);
\ir ../upgrades/0.25-to-0.27.sql
\ir ../upgrades/0.25-to-0.27.sql
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "User" WHERE id=1 AND "subscriptionStatus"='active' AND "cancelAtPeriodEnd" AND "currentPeriodEnd" IS NULL AND credits=3 AND "lemonSqueezyCustomerPortalUrl"='legacy')
     OR NOT EXISTS (SELECT 1 FROM "User" WHERE id=2 AND "subscriptionStatus"='canceled' AND NOT "cancelAtPeriodEnd" AND credits=9)
     OR NOT EXISTS (SELECT 1 FROM "User" WHERE id=3 AND "subscriptionStatus"='past_due')
     OR NOT EXISTS (SELECT 1 FROM "User" WHERE id=4 AND "subscriptionStatus" IS NULL)
  THEN RAISE EXCEPTION 'Subscription upgrade failed'; END IF;
END $$;
