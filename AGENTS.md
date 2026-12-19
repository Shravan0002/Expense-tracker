# Expense Tracker — project instructions

## Working agreement
- Inspect the current code, Git status, staged and unstaged diffs before editing. Preserve local edits, including the in-progress UI. Work inside this repository only.
- Build on the existing app. Ask before installing any dependency, deleting files or existing rows, or performing destructive database changes. Never commit, push or deploy without explicit approval.
- Never print credentials or track local environment files. Keep placeholders in [backend/.env.example](backend/.env.example). Do not log request bodies, SQL parameter values, connection strings or raw database errors.
- Follow the current day's scope in [PROJECT_PROGRESS.md](PROJECT_PROGRESS.md). Update the log with changes, decisions, test evidence and blockers after each session. Explain trade-offs in interview-friendly language.
- Day 1 is backend groundwork only. No login, registration, bcrypt or JWT until Day 2 is requested.

## Running locally
- Use Node.js (tested on 24), npm and PostgreSQL (tested on 18). The existing CommonJS backend uses Express 5, pg, dotenv and cors. Backend dependencies and lockfile live under [backend/](backend/). If packages are missing, ask before running `npm ci --prefix backend`.
- Use a local development database. If the private backend environment file is missing, copy the example to `backend/.env` without overwriting existing settings. Supply DB_HOST, DB_PORT, DB_NAME, DB_USER and DB_PASSWORD locally. PORT defaults to 3000; the current browser client expects that port.
- From the root: `npm run db:setup` applies [schema.sql](backend/schema.sql) to the configured database's public schema in a transaction. Review the target and proposed SQL first. Do not recreate or reset the database. The setup script does not create a database.
- `npm start` starts the loopback-only server and the current HTML/CSS/JS client at http://localhost:3000. The frontend is not yet React. Serve only the three public assets; never expose the repository as a static directory.
- `npm test` runs Node's test runner against PostgreSQL. Use a development role permitted to create schemas. Tests create a private schema in a transaction on one client, then roll back. Never point write tests at existing application rows. A simulated failure exercises the generic 500 response and logs a sanitized error.

## Implementation conventions
- Keep [app.js](backend/app.js) independent of the listening socket. Inject a pool in normal use or a transaction-bound client in tests. Use Express 5 async routes and the shared error handler.
- Validate the body on both POST and PUT. Parameterize all SQL values; never spread the request body into database operations. Preserve the public response fields and the JSON `{ error }` format.
- Store INR in NUMERIC(10,2) and dates as DATE. Return decimal strings and YYYY-MM-DD, not timestamps. The browser currently converts the amount to a number. The database validates category names.
- No user isolation exists on Day 1. Do not publish this API. On Day 2 derive ownership from verified identity, not request fields. Scope **every** read and mutation, and obtain an explicit decision before assigning existing unowned rows.
- Check `npm test`, relevant syntax checks, `git diff --check` and `git status --short`. Distinguish pre-existing findings from changes you made.
