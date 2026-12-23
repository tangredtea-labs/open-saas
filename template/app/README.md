# Open SaaS application

Use Node 26.15.1 and npm. The template pins the published Wasp **0.27.0-rc.1** release candidate through `@wasp/wasp`. Use its local CLI rather than a global installation. The RC uses `npm install` and `npm run dev` (local `wasp start`), not the development snapshot's `wasp install` or `wasp dev`.

## Start a new project

1. Run `npm install`. Copy the two example environment files to `.env.server` and `.env.client` if they do not already exist. Replace examples for features you use. Set `OPENAI_MODEL` to a chat model supporting function calls on your account.
2. Provide a PostgreSQL `DATABASE_URL` or start a managed local database with `npm run wasp -- start db` in a separate terminal.
3. Run `npm run wasp -- db migrate-dev` for a new database, then `npm run dev`. Development uses console email.
4. For production set the public sender address via `APP_EMAIL_FROM` at build time, run `npm run build`, then `REACT_APP_API_URL=https://api.example.com npx vite build` with your own API origin. Production uses Wasp SMTP; supply the SMTP connection and credentials at runtime. Never embed them in the template.

## Upgrade an existing 0.25 database

Back up the database and stop old writers before switching versions. Keep the application's existing migration history. In a restored copy, generate a create-only Prisma migration against the new schema. For the original template the payment portion is [upgrades/0.25-to-0.27.sql](upgrades/0.25-to-0.27.sql); use it in the migration instead of destructive generated SQL. Review other app-specific differences separately. Deploy through the application's migration runner. Do not run a schema reset or db push on an existing application.

The migration maps scheduled cancellations to active access plus an end-of-period flag, and deleted subscriptions to canceled. It retains balances and the legacy Lemon Squeezy portal column; the app ignores old signed links. No end dates are fabricated. Reconcile existing subscribers with their payment provider for dates, and verify entitled accounts before reopening access. Do not replay old purchases: the new event ledger cannot identify deliveries made before cutover. To roll back, stop writers and restore the matching application and database backup together.

## Local acceptance

Use a dedicated empty loopback PostgreSQL database with a name ending in `_test`. Export its `DATABASE_URL`, run `npm run wasp -- compile`, then `npx prisma db push --schema .wasp/out/db/schema.prisma --skip-generate` **only on that disposable database**. Run `npm test` and `psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -f tests/legacy-upgrade.sql`. Tests use simulated external services. See the sibling e2e-tests directory for browser checks.
