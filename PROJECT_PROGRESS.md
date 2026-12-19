# Expense Tracker | Five-day progress

**Day 1 · 19 Dec 2026 · Backend complete locally.** Next: authentication and expense ownership. The app is not ready to publish.

## Schedule

| Day | Status | Goal and exit check |
| --- | --- | --- |
| 1 | Complete | PostgreSQL schema, validated expense API, repeatable setup and isolated tests. |
| 2 | Next | Registration and login with bcrypt/JWT, protected routes and ownership. Prove two users cannot access one another's records. |
| 3 | Proposed | Move the existing interface to React incrementally. Verify login, CRUD, search, sorting, category filters and reload behavior. |
| 4 | Proposed | Complete monthly budget and reporting controls, loading/error states and responsive UI. Check totals with decimal amounts and multiple months. |
| 5 | Proposed | Run regression and fresh setup checks, finish README/API examples and prepare a demo. Deploy only with approval. |

## Day 1 — baseline

- Branch `main` tracked `origin/main` at `7d7e515`. No staged changes. Uncommitted edits to [index.html](index.html) and [script.js](script.js) were preserved byte-for-byte.
- Existing frontend: plain DOM code, not React. It already submitted expenses, loaded API data, edited/deleted rows, filtered, searched, sorted and calculated totals.
- Existing backend: five parameterized CRUD routes, an established PostgreSQL pool, and installed express 5.2.1, pg 8.23.0, dotenv 18.0.4 and cors 2.8.6. Only the expenses table existed; two rows, no schema script. Root startup was a placeholder. Both test commands were placeholders.
- Main gaps: inconsistent error handling, no server-side input validation, fixed port, unrestricted CORS, working-directory-dependent config, no ownership or category constraints, and timestamp conversion for date-only values.

## Completed and verified

- [x] Reviewed all tracked source, package manifests, lockfile metadata, installed dependency tree and Git changes. Verified PostgreSQL 18.6 by querying it, not just checking the Windows service.
- [x] Added environment checks and a credential-free [example](backend/.env.example); kept local credentials untouched and ignored. Root and backend start commands use the same server.
- [x] Applied the [schema](backend/schema.sql) using [transactional setup](backend/setup-db.js). Dry-ran it twice with a field-by-field comparison before applying. Both old rows remained unchanged. Final counts: 2 expenses, 5 categories, 0 users.
- [x] Kept the original route names, JSON keys, numeric strings and delete response. Added [validation](backend/validation.js), predictable date output, a JSON size limit, centralized errors and loopback-only startup. Restricted browser access to local HTTP origins and the existing file client (null origin).
- [x] Added [integration tests](backend/expenses.test.js). `npm test`: 8 passed, 0 failed, including the parent test. Covered clean setup, reapplication, CRUD, missing IDs, bad requests, database constraints and sanitized 500 handling. No test schema remained.
- [x] Started the root server for a smoke check. Both live records matched their individual GETs. Public assets returned 200; private file probes returned 404. Missing password and invalid database/HTTP ports stopped startup. No live expense write requests were made.
- [x] Node syntax checks passed. The full whitespace check flags a pre-existing extra blank line at the end of [script.js](script.js); changed backend and root server files passed. No installation, commit, push or deployment.

## Data and HTTP contract

| Table | Shape and decision |
| --- | --- |
| users | Integer identity PK, unique trimmed lowercase email, nonblank password_hash and created_at. Schema only; no auth logic yet. |
| categories | Name is the primary key. Food, Travel, Shopping, Bills and Other are seeded. Existing labels are imported before the foreign key is added. This keeps the current client compatible. |
| expenses | Serial integer PK, description, positive NUMERIC(10,2) amount, category → categories.name, DATE and nullable user_id → users.id. Index on (user_id, date DESC). No default user or cascade deletion. |

| Route | Success |
| --- | --- |
| GET /api/expenses | 200 array, newest date then highest ID first |
| GET /api/expenses/:id | 200 expense |
| POST /api/expenses | 201 expense and Location header |
| PUT /api/expenses/:id | 200 complete replacement of editable fields |
| DELETE /api/expenses/:id | 200 confirmation message |

POST and PUT require JSON, for example:

```json
{ "description": "Lunch", "amount": "125.50", "category": "Food", "date": "2026-12-18" }
```

Use a trimmed description of 1–80 characters, a positive amount up to 99999999.99 with at most two decimal places, a known category and a real date no later than today in India. The API returns a decimal string and a calendar date. It ignores client-supplied ownership. Errors are JSON: 400 invalid input/JSON, 404 missing record or route, 413 body over 16 KB, 415 unsupported media/encoding, 500 unexpected failure.

## Pending decisions and known limitations

1. **Day 2:** ask before installing bcrypt and JWT packages. Decide who, if anyone, owns the two legacy expenses. Until explicitly assigned, keep them unowned and exclude them from authenticated queries. Never auto-assign them to the first signup.
2. **Local only:** everyone who can reach this server can access all expenses. CORS is not authentication; null origins are not unique to local files. Remove null-origin support when the file client is retired. Add tests for missing/invalid tokens, cross-user reads, edits and deletes, and forged ownership.
3. **UI backlog:** month filter, editable budget, category bars, count and CSV button are not wired. Totals currently span all months, the budget is fixed at INR 25,000 in the browser and not enforced by the API. Use integer paise for client-side arithmetic. Add fetch failure handling and clear edit state when the edited row is deleted.
4. **Integration:** the current client hardcodes localhost:3000 and uses UTC for the date input maximum. Switch to relative/configured URLs and consistent IST calendar handling during React work. Day 1 checked asset delivery and HTTP behavior, not a full browser interaction test.

## Session log

For each upcoming day, append the date, completed work, decisions, exact checks/results, issues and next step here. Keep the schedule above current. See [AGENTS.md](AGENTS.md) for local commands and working rules.
