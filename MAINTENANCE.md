# Render Free maintenance gate (v1 and v1.1)

These are instructions for a separately approved window. No paid feature, new service or database switch is needed. The gate is read once at startup, before static files, body parsing and authentication. It does not stop work already in flight or other database writers.

| Environment on the instance | Access |
| --- | --- |
| Both settings absent, or `MAINTENANCE_MODE=off` with no key | Normal app and normal authentication. |
| `MAINTENANCE_MODE=locked` | Only exact `GET /healthz` and `HEAD /healthz` return 200. No operator access. |
| `MAINTENANCE_MODE=verify` with a valid `MAINTENANCE_KEY` | Same health checks, plus requests carrying that key in one `X-Maintenance-Key` header. |
| Anything else, including a leftover key or a typo | Locked. |

Health returns only `ok` after the usual startup probes. It is not a drain signal. Blocked requests get 503, no-store and Retry-After: 60. Already cached pages may still display, but their API calls are blocked.

## Order of operations

1. **Prepare before downtime.** Review and publish guarded revisions of both versions separately. The original SHAs do not have a guard. First deploy guarded **v1** with both variables absent. Keep the existing health check on `/` until `/healthz` is live, then set the service's HTTP health path to `/healthz` and confirm it passes. The Blueprint specifies the new path; do not sync it against an unguarded build. Keep auto-deploy off.
2. **Close and drain.** Notify users, stop other writers, set `MAINTENANCE_MODE=locked` without a key and use Render **Save and deploy** (existing build), not Save only. Check the serving revision and wait for the previous instances to terminate. On every public hostname verify health 200 but `/`, an asset and `GET /api/expenses` all 503, even with an ordinary session. Confirm no requests, background writes, open or prepared transactions or conflicting locks remain, with stable counts in two fresh observations 30 seconds apart. Stop if visibility is incomplete. Only then take the approved final backup and verify the restore. Do not suspend or resume the service as a substitute.
3. **Keep locked** through the separately approved migration and manual deployment of guarded **v1.1**. Confirm health, public 503s and retirement of every v1 instance before granting operator access. If any step fails, keep the gate closed.
4. **Verify privately.** Use a password manager to generate a fresh 32-byte random secret encoded as 64 lowercase hex characters. Never reuse another secret. Set `MAINTENANCE_KEY` privately in Render and switch to `verify` in one existing-build rollout. Use a trusted HTTPS client restricted to this exact origin with redirects and logging disabled. Attach the header per request, never in URLs, CLI arguments, browser bundles or shared settings. No key is persisted in cookies. Verify public 503, key-only 401 on protected routes and normal authentication with a separately approved test account. Only approved smoke data may be written.
5. **Reopen after approval.** Remove both settings together and redeploy the same verified build. Check normal pages, anonymous API 401s and health. Discard the temporary key. To relock, deploy `locked` without a key and repeat the drain. Changes are not instantaneous; verify the active instances, not just saved settings.

**Rollback:** Before migration commit, roll back any open migration transaction and, if aborting, reopen only the unchanged guarded v1 after approval. A new final backup is required after writes resume. After commit never reopen v1; keep the service locked and fix forward or use a reviewed verification-aware build.

Render references: [health checks](https://render.com/docs/health-checks), [environment changes](https://render.com/docs/configure-environment-variables), [rolling deploys](https://render.com/docs/deploys).
