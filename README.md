# Expense Tracker

Track personal spending in INR. Each account has its own ledger, monthly budgets and reports. Budgets are advisory: going over one changes the warning, not the ability to record an expense.

- Register, sign in, sign out and recover an account by email.
- Add, edit, delete, search, filter and sort expenses. Dates use the India calendar.
- Compare the selected month with a budget, category breakdown and six-month trend.
- Export the full selected month as UTF-8 CSV, independent of visible filters. If Excel shows `########`, widen the Date column or import it as text.

## Architecture

The React 19 client uses Vite 8 and relative `/api` requests. In development Vite proxies them to Express 5. In production Express serves only the compiled assets and named navigation routes. There is no cross-origin API grant. [Auth context](frontend/src/context/AuthContext.jsx) holds the Bearer token in memory; refreshing signs you out. Logout cancels outstanding requests and discards the dashboard.

[Express](backend/app.js) uses Node.js, pg, dotenv, bcrypt, jsonwebtoken, express-rate-limit, Nodemailer (local) and the Brevo HTTPS API (production). [Authentication](backend/auth.js) verifies HS256, expiry, user ID and the current account version before protected handlers run. SQL binds values and scopes reads and mutations by the verified owner, never by a submitted ID. Unassigned legacy rows remain invisible. [PostgreSQL](backend/schema.sql) stores users, categories, expenses and budgets. [Reports](backend/monthly.js) compute totals in one query; money stays decimal text over HTTP and integer paise for client calculations.

## Local setup

Use Node.js 24 with npm and a local PostgreSQL database (tested with PostgreSQL 18). Start in the repository root. Use `npm.cmd` on Windows if PowerShell blocks `npm.ps1`. The root only delegates scripts; the two package directories have separate lockfiles.

1. Create a development database and role. The setup command **does not create a database**. Grant schema creation to a disposable development/test role, not the production runtime role.
2. With installation approval, install the locked dependencies:

   ```sh
   npm ci --prefix backend
   npm ci --prefix frontend
   ```

3. Copy [backend/.env.example](backend/.env.example) to `backend/.env` only if absent. Fill the database settings. To populate a blank signing key without displaying it, run once from the root:

   ```sh
   node -e "const fs=require('node:fs'),p='backend/.env',s=fs.readFileSync(p,'utf8'); if(require('./backend/node_modules/dotenv').parse(s).JWT_SECRET) throw Error('Key already set'); fs.appendFileSync(p,'\nJWT_SECRET='+require('node:crypto').randomBytes(32).toString('hex')+'\n')"
   ```

4. Review the target, [SQL](backend/schema.sql) and [setup transaction](backend/setup-db.js). Back up existing data and verify the backup first. **Only with migration approval**, run `npm run db:setup`. Setup uses the configured database's public schema, a transaction and a five-second lock timeout. Day 5 adds a version counter, nullable reset digest and expiry, and a unique partial index. No expense ownership changes or password backfill. Startup checks the new columns, so an unmigrated Day 4 database will not start this version.
5. Run `npm start` and, in a second terminal, `npm --prefix frontend run dev`. Open **http://127.0.0.1:5173**. Port 3000 is the API and still has the unauthenticated legacy page in development only. It is not the React client.

### Environment

Use the ignored backend environment file locally and runtime secrets in production. Never put server credentials in Vite variables, source control, access logs or build artifacts.

| Setting | Meaning |
| --- | --- |
| `NODE_ENV`, `PORT` | `development` (default) or `production`. Local/Caddy: loopback port 3000. Render supplies `RENDER=true` and `PORT`; production listens on `0.0.0.0` there (default 10000). |
| `DATABASE_URL` | Required on Render. A PostgreSQL URL takes priority over the separate fields and always uses verified TLS. Leave blank locally. |
| `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD` | PostgreSQL connection fields. Port defaults to 5432. |
| `DB_SSL` | `true` for verified TLS, required for remote production databases. Defaults to false on loopback, true elsewhere. Use a trusted CA, e.g. via `NODE_EXTRA_CA_CERTS` for a private CA. |
| `JWT_SECRET`, `JWT_EXPIRES_IN` | 32 random bytes as 64 hex characters; duration defaults to `1h` (positive seconds or suffix s/m/h/d). Changing the secret invalidates all sessions. |
| `APP_ORIGIN` | Canonical browser origin with no path, trailing slash, credentials, query or fragment. Use `http://127.0.0.1:5173` locally and HTTPS in production. Omit on Render to use its `RENDER_EXTERNAL_URL`. Never derived from request headers. |
| `SMTP_HOST`, `SMTP_PORT` | SMTP DNS name and implicit TLS submission port (default 465). Requires a trusted certificate and TLS 1.2+. STARTTLS-only port 587 is not supported. |
| `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` | Local development only: provider login, app password and verified bare sender address. Leave all mail credentials and host blank locally to disable delivery; requests still get the generic response. |
| `BREVO_API_KEY`, `BREVO_SENDER_EMAIL` | Production only. Brevo API key (not an SMTP key) and verified bare sender address. No fallback to Gmail. |
| `TRUST_PROXY` | Leave unset on Render (one trusted ingress hop) and for direct access. Set to `loopback` only behind a trusted same-host proxy that overwrites forwarded IP headers. |

### Gmail SMTP (local development)

1. Enable **2-Step Verification** on the sending Google account. Open [Google App Passwords](https://myaccount.google.com/apppasswords), name the app **Expense Tracker**, and select **Create**. Copy the 16-character app password without spaces. Never use the normal Gmail password. [Google's instructions](https://support.google.com/accounts/answer/185833?hl=en) explain why managed, Advanced Protection or security-key-only accounts may not offer this option.
2. Set these entries in the private `backend/.env`, replacing the placeholders. Keep the database and JWT settings. The sender and login must be the same full address for this setup.

   ```dotenv
   APP_ORIGIN=http://127.0.0.1:5173
   SMTP_HOST=smtp.gmail.com
   SMTP_PORT=465
   SMTP_USER=<full Gmail address>
   SMTP_PASSWORD=<16-character Google app password without spaces>
   SMTP_FROM=<same full Gmail address>
   ```

3. Restart `npm start`, run `npm --prefix frontend run dev` and open the configured origin. Request a link for an existing account with an inbox you control. Check the inbox and spam folder; the generic response alone does not verify delivery. Open the link on the development computer within 15 minutes. [Gmail port 465](https://developers.google.com/workspace/gmail/imap/imap-smtp) uses implicit TLS; no extra TLS variable is needed.

### Password recovery

The sign-in link opens `/forgot-password`. For valid email syntax, the API responds before looking up the account. An existing user gets a random 256-bit link; PostgreSQL stores only its SHA-256 digest and a 15-minute deadline. Reissuing replaces the previous link. The browser reads the token from the URL fragment, removes it from history and sends it only in the reset POST body. After a refresh, reopen the email link. Disable provider link tracking or rewriting that could capture the token or strip the fragment.

Reset checks the digest and deadline in the same update that clears them, replaces the bcrypt hash (cost 12) and increments the account version. Only one submission succeeds. Previous JWTs fail on their next protected request, including other tabs. A reset does not automatically sign the user in. Pre-Day 5 JWTs lack a version and require a new login.

The [mailer](backend/mailer.js) uses Nodemailer with verified implicit TLS locally and Brevo's HTTPS API in production. There is no persistent queue. A 202 is not delivery confirmation. Failed sends log only a generic message; a crash can lose pending mail. Use the newest link, or request another after the rate window. Never log mail content, tokens, authorization headers, request bodies, SQL parameters or secrets.

## HTTP API

Send uncompressed JSON with `Content-Type: application/json` (16 KiB maximum). Protected routes require `Authorization: Bearer <access-token>`. All responses are JSON except frontend assets and pages.

| Method and path | Input and success |
| --- | --- |
| POST `/api/auth/register` | Email and password → 201 `{user: {id, email}, token}`. Existing registration returns 409. |
| POST `/api/auth/login` | Same input → 200 session; incorrect email or password → generic 401. |
| POST `/api/auth/forgot-password` | `{"email":"person@example.test"}` → 202 generic message, including unknown accounts. |
| POST `/api/auth/reset-password` | `{"token":"<from link>","password":"<new password>"}` → 200 message. Invalid, replaced, expired or used link → 400. |
| GET `/api/expenses` | 200 array, newest first. Optional `?month=YYYY-MM`. |
| GET `/api/expenses/:id` | 200 owned expense. |
| POST `/api/expenses` | Full expense below → 201 expense with ID and Location header. |
| PUT `/api/expenses/:id` | Full replacement of editable fields → 200 expense. |
| DELETE `/api/expenses/:id` | 200 confirmation. |
| GET `/api/budgets/:month` | 200 month and amount, null if unset. |
| PUT `/api/budgets/:month` | `{"amount":"5000.00"}` → 200 month and amount. Requires decimal text. |
| GET `/api/reports/:month` | 200 month, spent, transactions, budget, remaining, expenses, categories and six monthly trend points. Unset budget and remaining are null. |

Example expense:

```json
{"description":"Lunch","amount":"125.50","category":"Food","date":"2024-02-29"}
```

Descriptions are trimmed (1–80 characters); amounts are 0.01–99999999.99 with at most two decimals. Categories start with Food, Travel, Shopping, Bills and Other. Use valid `YYYY-MM-DD` dates through today in Asia/Kolkata and `YYYY-MM` months. Email is trimmed and lowercased. Passwords are not trimmed: 8 or more Unicode code points and at most 72 UTF-8 bytes.

Errors use `{"error":"..."}`: 400 bad input, 401 authentication, 404 missing or other owner's record, 409 duplicate registration, 413 oversized body, 415 unsupported encoding/media, 429 throttled with Retry-After, 500 unexpected failure. Auth shares 15 requests per IP per 15 minutes. Recovery also silently limits mail to three requests per normalized address per 15 minutes. Recovery does not disclose membership; the existing registration conflict still does.

## Verification

Run against a **local development database**, not production. Backend tests use an ephemeral signing key, a transaction-bound private schema and mocked email; rollback discards the fixtures. Overlapping HTTP tests serialize SQL on a single connection. Frontend tests use Node's runner and mocked fetch.

```sh
npm test
npm --prefix frontend test
npm run build
npm --prefix backend audit
npm --prefix frontend audit
```

## Deploy on Render Free with Neon and Brevo

Use one [Render web service](https://render.com/docs/web-services) for both React and Express. No separate site, Caddy, persistent disk or paid pre-deploy command is needed. [Free instances sleep after inactivity](https://render.com/docs/free), so the first request can take a minute. Review all three providers' free quotas before enabling overages.

### 1. Initialize a new, empty Neon database

1. Create a **Free** Neon project near the intended Render region. Select the intended branch and a **new empty database** in the Neon SQL Editor. Do not copy the local database, use an existing populated target or run the test suite against Neon.
2. As the schema owner, check the target with the following query. All four table columns must be null. Stop if the database is not the intended empty one.

   ```sql
   SELECT current_database(), to_regclass('public.users'), to_regclass('public.categories'),
          to_regclass('public.expenses'), to_regclass('public.budgets');
   ```

3. After reviewing and approving initialization, run one SQL Editor batch: start with `BEGIN; SET LOCAL search_path TO public; SET LOCAL lock_timeout = '5s';`, paste the entire [schema.sql](backend/schema.sql), then append `COMMIT;`. On failure roll back and inspect the target before retrying. Alternatively, supply the **direct** owner URL privately as `DATABASE_URL` to a one-off `npm run db:setup` process; do not run both methods. Setup is never part of build or startup.
4. Check for five categories, zero users/expenses/budgets and the reset index. The second query must succeed without returning rows:

   ```sql
   SELECT (SELECT count(*) FROM public.categories) AS categories,
          (SELECT count(*) FROM public.users) AS users,
          (SELECT count(*) FROM public.expenses) AS expenses,
          (SELECT count(*) FROM public.budgets) AS budgets,
          to_regclass('public.users_reset_token_idx') AS reset_index;
   SELECT token_version, reset_token_hash, reset_expires_at FROM public.users LIMIT 0;
   ```

5. Use a **non-owner login** for the app. For example, create a standard login named `expense_app` using a secure password prompt in your database client, then grant it access as the owner:

   ```sql
   GRANT USAGE ON SCHEMA public TO expense_app;
   GRANT SELECT ON public.categories TO expense_app;
   GRANT SELECT, INSERT, UPDATE ON public.users, public.budgets TO expense_app;
   GRANT SELECT, INSERT, UPDATE, DELETE ON public.expenses TO expense_app;
   GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO expense_app;
   ```

   In **Connect**, select the same database, branch and app role, enable [connection pooling](https://neon.com/docs/connect/connection-pooling) and copy the PostgreSQL URL privately. Keep Neon's TLS parameters. [The driver configuration](backend/database-config.js) enforces CA and hostname checks, TLS 1.2 or newer and enables channel binding when offered. It extracts connection fields instead of letting [URL options override TLS](https://node-postgres.com/features/ssl). Never disable certificate verification.

### 2. Configure transactional mail

1. In Brevo Free, open **Settings → Senders, Domains, IPs → Senders → Add a sender**. [Verify the sender](https://help.brevo.com/hc/en-us/articles/208836149-Create-a-new-sender-From-name-and-From-email), authenticate its domain where required, and confirm transactional sending is enabled.
2. Under **Settings → SMTP & API → API Keys & MCP**, [create a dedicated API key](https://help.brevo.com/hc/en-us/articles/40159485019794-Create-and-manage-your-API-keys). Save it directly in a secret manager. Disable reset-link rewriting/tracking and verify the fragment survives delivery. [Render Free blocks SMTP](https://render.com/docs/outbound-connections); production calls [Brevo over HTTPS](https://developers.brevo.com/reference/send-transac-email) with a ten-second timeout.

### 3. Create the service only when ready to deploy

1. Once the reviewed changes are available on your Git host, choose **New → Blueprint** in Render, connect the repository and branch, and select the root [render.yaml](render.yaml). Review the single **Free** Node service. Applying the Blueprint triggers its first deployment; automatic service deploys on subsequent commits are off.
2. Enter the four prompted values **in Render**, not in source or frontend variables:
   - `DATABASE_URL`: pooled Neon app-role URL.
   - `JWT_SECRET`: a new independent 32-byte random secret encoded as 64 hex characters. Use a cryptographic password manager; do not reuse the local secret.
   - `BREVO_API_KEY`: the private API key.
   - `BREVO_SENDER_EMAIL`: the verified address, without display name.
3. The Blueprint pins Node 24, sets `NODE_ENV=production`, builds from the repository root with `npm ci --prefix backend --omit=dev && npm ci --prefix frontend --include=dev && npm run build`, starts with `npm start` and checks `/`. Do not upload the local environment file, Gmail credentials or backup. Leave `PORT`, `RENDER`, `TRUST_PROXY` and `APP_ORIGIN` unset in the dashboard. For a custom domain only, override `APP_ORIGIN` with its exact HTTPS origin after certificate activation.
4. Check the deployment logs for successful startup. Render startup requires the database URL and the server checks required columns over a certificate-verified connection before listening. Verify HTTPS, direct navigation to `/reset-password`, anonymous `GET /api/expenses` → 401 and per-client rate limiting. With approval, use a disposable account to verify incoming mail, the correct reset domain, password change, previous-session rejection and link reuse rejection. A 202 alone does not prove delivery.

## Self-hosted deployment checklist

1. Use a single Node process behind a same-host HTTPS proxy. [Caddyfile](Caddyfile) expects `APP_DOMAIN` (hostname only), DNS pointing to that host, ports 80/443 for Caddy and loopback port 3000 for Express. Configure `TRUST_PROXY=loopback`, `NODE_ENV=production`, `APP_ORIGIN=https://your-hostname` and the database, JWT and Brevo settings above. Leave `RENDER` unset for Caddy. Do not expose the Node port or serve the repository.
2. In a clean build workspace install both lockfiles (include frontend dev dependencies), then run `npm run build`. Ship [the root entry](server.js), root manifest, backend runtime files and `frontend/dist/production` together. Install locked backend dependencies with `npm ci --omit=dev --prefix backend` on the target platform. Exclude private files, backups, tests, previews and screenshots.
3. After backup and explicit approval, apply setup separately with a migration role during a quiet window. Use a least-privilege runtime role with the needed table and sequence access. Start with `npm start` under a process supervisor. Do not run Vite or the isolated preview in production. Missing required configuration, build entry or schema columns stops startup.
4. Verify HTTPS, IP forwarding, protected 401s, signup/login, mail arrival, reset, revoked sessions and report access with disposable accounts before release. Monitor sanitized delivery errors. Rate limits are in memory and reset on restart; use shared limits before scaling out. A rollback to code that ignores JWT versions must rotate the signing secret to avoid reviving revoked tokens. Retain additive columns; destructive changes require separate review.
