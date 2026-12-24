# Expense Tracker

Track personal spending in INR. Each account has its own ledger, monthly budgets and reports. Budgets are advisory: going over one changes the warning, not the ability to record an expense.

- Register, sign in, sign out and recover an account by email.
- Add, edit, delete, search, filter and sort expenses. Dates use the India calendar.
- Compare the selected month with a budget, category breakdown and six-month trend.
- Export the full selected month as UTF-8 CSV, independent of visible filters. If Excel shows `########`, widen the Date column or import it as text.

## Architecture

The React 19 client uses Vite 8 and relative `/api` requests. In development Vite proxies them to Express 5. In production Express serves only the compiled assets and named navigation routes. There is no cross-origin API grant. [Auth context](frontend/src/context/AuthContext.jsx) holds the Bearer token in memory; refreshing signs you out. Logout cancels outstanding requests and discards the dashboard.

[Express](backend/app.js) uses Node.js, pg, dotenv, bcrypt, jsonwebtoken, express-rate-limit and Nodemailer. [Authentication](backend/auth.js) verifies HS256, expiry, user ID and the current account version before protected handlers run. SQL binds values and scopes reads and mutations by the verified owner, never by a submitted ID. Unassigned legacy rows remain invisible. [PostgreSQL](backend/schema.sql) stores users, categories, expenses and budgets. [Reports](backend/monthly.js) compute totals in one query; money stays decimal text over HTTP and integer paise for client calculations.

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
| `NODE_ENV`, `PORT` | `development` (default) or `production`; loopback listener, default 3000. Vite and the supplied proxy expect 3000. |
| `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD` | PostgreSQL connection fields. Port defaults to 5432. |
| `DB_SSL` | `true` for verified TLS, required for remote production databases. Defaults to false on loopback, true elsewhere. Use a trusted CA, e.g. via `NODE_EXTRA_CA_CERTS` for a private CA. |
| `JWT_SECRET`, `JWT_EXPIRES_IN` | 32 random bytes as 64 hex characters; duration defaults to `1h` (positive seconds or suffix s/m/h/d). Changing the secret invalidates all sessions. |
| `APP_ORIGIN` | Canonical browser origin with no path, trailing slash, credentials, query or fragment. Use `http://127.0.0.1:5173` locally and HTTPS in production. Never derived from request headers. |
| `SMTP_HOST`, `SMTP_PORT` | SMTP DNS name and implicit TLS submission port (default 465). Requires a trusted certificate and TLS 1.2+. STARTTLS-only port 587 is not supported. |
| `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` | Provider login, app password and verified bare sender address. Required in production. Leave all mail credentials and host blank locally to disable delivery; requests still get the generic response. |
| `TRUST_PROXY` | Unset for direct access. Set to `loopback` only behind a trusted same-host proxy that overwrites forwarded IP headers. |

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

3. Restart `npm start`, run `npm --prefix frontend run dev` and open the configured origin. Request a link for an existing account with an inbox you control. Check the inbox and spam folder; the generic response alone does not verify delivery. Open the link on the development computer within 15 minutes. For production replace the local origin with the public HTTPS origin, without a trailing slash. [Gmail port 465](https://developers.google.com/workspace/gmail/imap/imap-smtp) uses implicit TLS; no extra TLS variable is needed.

### Password recovery

The sign-in link opens `/forgot-password`. For valid email syntax, the API responds before looking up the account. An existing user gets a random 256-bit link; PostgreSQL stores only its SHA-256 digest and a 15-minute deadline. Reissuing replaces the previous link. The browser reads the token from the URL fragment, removes it from history and sends it only in the reset POST body. After a refresh, reopen the email link. Disable provider link tracking or rewriting that could capture the token or strip the fragment.

Reset checks the digest and deadline in the same update that clears them, replaces the bcrypt hash (cost 12) and increments the account version. Only one submission succeeds. Previous JWTs fail on their next protected request, including other tabs. A reset does not automatically sign the user in. Pre-Day 5 JWTs lack a version and require a new login.

Delivery uses [Nodemailer](backend/mailer.js) with verified implicit TLS and no persistent queue. A 202 is not delivery confirmation. Failed sends log only a generic message; a crash can lose pending mail. Use the newest link, or request another after the rate window. Never log mail content, tokens, authorization headers, request bodies, SQL parameters or secrets.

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

## Deployment checklist

1. Use a single Node process behind a same-host HTTPS proxy. [Caddyfile](Caddyfile) expects `APP_DOMAIN` (hostname only), DNS pointing to that host, ports 80/443 for Caddy and loopback port 3000 for Express. Configure `TRUST_PROXY=loopback`, `NODE_ENV=production`, `APP_ORIGIN=https://your-hostname` and the database, JWT and SMTP settings above. Do not expose the Node port or serve the repository.
2. In a clean build workspace install both lockfiles (include frontend dev dependencies), then run `npm run build`. Ship [the root entry](server.js), root manifest, backend runtime files and `frontend/dist/production` together. Install locked backend dependencies with `npm ci --omit=dev --prefix backend` on the target platform. Exclude private files, backups, tests, previews and screenshots.
3. After backup and explicit approval, apply setup separately with a migration role during a quiet window. Use a least-privilege runtime role with the needed table and sequence access. Start with `npm start` under a process supervisor. Do not run Vite or the isolated preview in production. Missing required configuration, build entry or schema columns stops startup.
4. Verify HTTPS, IP forwarding, protected 401s, signup/login, mail arrival, reset, revoked sessions and report access with disposable accounts before release. Monitor sanitized delivery errors. Rate limits are in memory and reset on restart; use shared limits before scaling out. A rollback to code that ignores JWT versions must rotate the signing secret to avoid reviving revoked tokens. Retain additive columns; destructive changes require separate review.
