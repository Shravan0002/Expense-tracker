# Expense Tracker v1.1 — production runbook

**Preparation only.** Nothing below authorizes a production change. Get explicit approval for the backup/target, migration and grants, source publication, deployment, provider changes and live smoke data. Do not point automated tests at Neon.

## Account transition

Tell users before the maintenance window: old sessions and outstanding reset links will stop working. No account is marked verified automatically. After the upgrade:

1. Select **Need a verification link?** or sign in with the correct old password and request the link. Only the latest link is usable, for 30 minutes. Do not forward it.
2. Open the link, provide the current password and choose a different password. The existing ID, expenses and budgets are retained. Verification increments the JWT version and clears old reset material. Sign in separately. A verified user can then use normal 15-minute recovery.
3. For a new account, enter only the email address, open the verification link within 30 minutes, then create and confirm a password. Sign in separately. Registration records only a pending challenge. Verification creates a user only if the address is still free. Entering a legacy address here still requires both proofs from steps 1–2.
4. **Lost old password, mistyped address, recycled mailbox or suspected pre-registration:** there is intentionally no email-only recovery of an unverified legacy ledger. Keep the account locked. Escalate privately for independent proof of both historical ownership and mailbox access; do not ask for passwords, mail links or financial records in public channels. If adequate evidence is unavailable, do not transfer, merge, delete or auto-verify anything. A different verified address can start an empty account. Any exceptional recovery or disputed address release needs a separately reviewed, approved procedure. Agree on the support channel and notify users before cutover.

## 1. Preflight, maintenance and backup

- Reconcile the README-only upstream change before publishing. Review the release diff, including the local startup diagnostics required by [server.js](./backend/server.js). Exclude private files, backups, screenshots, the isolated preview and unrelated legacy edits. Record the previous release SHA. Build and test locally first.
- Verify the intended Neon project, branch, database, **direct** owner connection and separate pooled application role privately. Keep TLS verification on. Check restore history/retention and free-plan limits. The production grants have **not** been inspected live. The example below assumes the v1 table-level grants in the repository and an application role called `expense_app`; substitute the reviewed role.
- Run these read-only checks and retain counts privately. Confirm the original category FK, five expected labels, no unexpected case collisions, v1 schema, non-owner app role and no shared category writes. Resolve drift before proceeding. Do not display account rows, secrets or connection URLs.

```sql
SELECT current_database(), current_schema(), current_user;
SELECT (SELECT count(*) FROM public.users) AS users,
       (SELECT count(*) FROM public.expenses) AS expenses,
       (SELECT count(*) FROM public.expenses WHERE user_id IS NULL) AS unowned,
       (SELECT count(*) FROM public.categories) AS shared,
       (SELECT count(*) FROM public.budgets) AS budgets;
SELECT count(*) AS expected_defaults FROM public.categories
 WHERE name IN ('Food','Travel','Shopping','Bills','Other');
SELECT count(*) AS collisions FROM
 (SELECT lower(name) FROM public.categories GROUP BY 1 HAVING count(*) > 1) d;
SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint
 WHERE conrelid = 'public.expenses'::regclass AND contype = 'f';
SELECT c.relname, pg_get_userbyid(c.relowner) AS owner_role,
       has_table_privilege('expense_app', c.oid, 'SELECT') AS can_read,
       has_table_privilege('expense_app', c.oid, 'INSERT') AS can_add,
       has_table_privilege('expense_app', c.oid, 'UPDATE') AS can_change,
       has_table_privilege('expense_app', c.oid, 'DELETE') AS can_delete
 FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r';
SELECT token_version, reset_token_hash, reset_expires_at FROM public.users LIMIT 0;
```

- **Quiesce v1** using the approved [maintenance gate](./MAINTENANCE.md) on both revisions. Deploy guarded v1 first, verify the new health path, lock the service and drain in-flight traffic before the final backup. Ensure an old instance cannot resume serving during Render's rolling cutover. If no safe traffic gate is available, postpone. The schema is additive, so v1 SQL can still run, but v1 ignores verification, still issues sessions and sees custom expenses as Other. Never run mixed versions with live traffic.
- Recheck counts. Record the UTC restore point. Use PostgreSQL client tools compatible with the server and a protected service/password file outside source control with verified TLS (placeholders below). Back up to encrypted, access-restricted storage. Do not put credentials on the command line.

```sh
pg_dump --dbname="service=reviewed_direct_source" --format=custom --no-owner --file=pre-v1-1.dump
pg_restore --list pre-v1-1.dump
pg_restore --dbname="service=empty_isolated_restore" --exit-on-error --no-owner --no-acl pre-v1-1.dump
```

Verify the restore on a **separate empty, access-restricted target**, not production. Compare counts, aggregate monthly totals, category relationships, constraints and sequence state. Record role grants separately. A listed archive is not a restore test. Stop on any mismatch.

## 2. Apply the additive migration and grants

After approval, as owner on the direct endpoint, use one SQL session. Start with the following, then paste **only** the section beginning `-- v1.1 migration.` through EOF from [schema.sql](./backend/schema.sql). This avoids running initialization and seed statements on a populated service. No reset, blanket verification, expense backfill or ownership change is needed. The constraints and indexes can lock and scan tables; plan for downtime.

```sql
BEGIN;
SET LOCAL search_path TO public;
SET LOCAL lock_timeout = '5s';
-- Paste the reviewed v1.1 section here, then the additional grants below.
GRANT SELECT, INSERT, DELETE, UPDATE (user_id, token_hash, expires_at)
  ON public.email_verifications TO expense_app;
GRANT SELECT, DELETE, INSERT (user_id, name), UPDATE (name)
  ON public.custom_categories TO expense_app;
```

The existing table-level users/expenses rights include their new columns. If the reviewed installation has **column-only** privileges, additionally grant only SELECT, INSERT and UPDATE on `users.email_verified_at` and `expenses.custom_category` as missing. No shared-catalog writes, user deletes, new schema rights, blanket sequence grants or DDL for the runtime. The new ID is generated by a PostgreSQL identity column, not an explicit runtime sequence call.

## 3. Verify before commit

Repeat the preflight counts and inspect the following **in the same transaction**. On a first upgrade all three counts must be zero. Check both owner indexes, digest uniqueness, expiry index, existing category FK, validated owner check and composite FK with update cascade/delete restrict.

```sql
SELECT (SELECT count(*) FROM public.users WHERE email_verified_at IS NOT NULL) AS auto_verified,
       (SELECT count(*) FROM public.expenses WHERE custom_category IS NOT NULL) AS remapped,
       (SELECT count(*) FROM public.expenses e LEFT JOIN public.categories c ON c.name=e.category
          WHERE c.name IS NULL) AS missing_shared;
SELECT tablename, indexname, indexdef FROM pg_indexes WHERE schemaname='public'
 AND tablename IN ('custom_categories','email_verifications','expenses');
SELECT conname, convalidated, pg_get_constraintdef(oid) FROM pg_constraint
 WHERE conrelid IN ('public.expenses'::regclass,'public.custom_categories'::regclass,
                    'public.email_verifications'::regclass);
SELECT has_column_privilege('expense_app','public.custom_categories','name','UPDATE') AS rename,
       has_column_privilege('expense_app','public.custom_categories','user_id','UPDATE') AS reassign,
       has_table_privilege('expense_app','public.email_verifications','DELETE') AS consume,
       has_table_privilege('expense_app','public.categories','UPDATE') AS edit_shared;
```

Expect true, false, true, false for the final query. If any check fails or times out, issue `ROLLBACK;` and investigate. Otherwise, after review issue `COMMIT;`. Recheck counts, role privileges and [zero-row startup probes](./backend/server.js) using the pooled runtime connection. Do not run setup during Render startup.

## 4. Render release and smoke checks

1. After separate commit/push/deploy approvals, confirm the intended SHA and manual deployment settings on the **existing** service. Retain the [Blueprint](./render.yaml) build and start commands, Node 24, production mode, pooled verified-TLS database connection, JWT settings, Brevo sender/API key and trusted HTTPS origin. Keep `MAINTENANCE_MODE=locked` and the operator key absent through cutover. Verify that link tracking/rewriting is disabled; provider changes require approval.
2. With public traffic still gated, deploy the reviewed commit via **Manual Deploy**. Ensure the old revision is drained before allowing any user requests. Check sanitized startup diagnostics and health at `/healthz`. Confirm public 503s and no remaining v1 instances before switching to operator-only verification.
3. Confirm HTTPS and direct navigation to `/verify-email`, `/resend-verification` and `/reset-password`; anonymous categories, expenses, reports and budgets must return 401. Check no-store, no-referrer, proxy rate limiting and private-file 404s.
4. With explicit approval and controlled inboxes only, verify actual Brevo delivery and fragment preservation, no session before verification, resend rotation, single use, separate login, password recovery and old-session rejection. Use an authorized legacy test account for the two-proof transition; never take over a real user's account for testing.
5. With approved smoke accounts check custom creation/selection, duplicate rejection, cross-account isolation, editing, rename across months, search, filters, monthly budget, charts, CSV, blocked in-use deletion and logout. Do not delete production rows as cleanup without approval.
6. After checks and approval, remove both maintenance settings together and roll out the same verified build. Confirm normal traffic and anonymous API 401s. Monitor sanitized startup, 4xx/5xx and mail-failure counts. A 202 is not proof of delivery. Rate limits are in memory; there is no durable mail queue. Expired challenges cannot activate and can be replaced; review retention and approve any cleanup of expired rows separately.

## Rollback and recovery

- Before commit, roll back the migration transaction. Keep traffic gated while assessing any failed change.
- After commit, preserve the additive schema and all data. Prefer a forward fix or a reviewed release that **still enforces verification, JWT versions and custom references**. Do not expose v1 as a rollback: it would reopen unverified access, potentially revive sessions and mislabel expenses. If no safe build exists, keep maintenance active.
- For suspected data damage, preserve the current state and restore the verified backup or Neon point-in-time copy into a separate restricted target. Compare and reconcile intervening writes before any separately approved cutover. Never overwrite the live database or drop columns as a quick rollback. A restore can revive tokens: invalidate outstanding challenges/reset links and rotate the JWT secret under explicit incident approval before restoring traffic. Repeat integrity checks and smoke tests.
