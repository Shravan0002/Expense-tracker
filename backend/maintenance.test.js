const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const { once } = require("node:events");
const fs = require("node:fs");
const path = require("node:path");
const jwt = require("jsonwebtoken");
const createApp = require("./app");

const secret = () => randomBytes(32).toString("hex");
const key = secret();
const signingKey = secret();
const operator = { "X-Maintenance-Key": key };
const token = jwt.sign({ ver: 0 }, signingKey, { subject: "7", expiresIn: "1h" });
const bearer = { Authorization: "Bearer " + token };
const build = path.join(__dirname, "..", "frontend", "dist", "production");
const built = fs.existsSync(path.join(build, "index.html"));
const asset = built ? "/assets/" + fs.readdirSync(path.join(build, "assets")).find(f => f.endsWith(".js")) : "/style.css";

async function start(t, settings) {
    let queries = 0;
    let mails = 0;
    const db = {
        async query(sql, params) {
            queries++;
            if (sql.startsWith("SELECT 1 FROM users")) return { rowCount: 1 };
            assert.match(sql, /FROM expenses WHERE user_id = \$1/);
            assert.equal(params[0], 7);
            return { rows: [] };
        }
    };
    const app = createApp(db, {
        JWT_SECRET: signingKey, APP_ORIGIN: "https://app.example.test",
        SMTP_FROM: "help@example.test", BREVO_SENDER_EMAIL: "help@example.test",
        ...(built && { NODE_ENV: "production", RENDER: "true" }), ...settings
    }, async () => { mails++; });
    const server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(() => new Promise(resolve => server.close(resolve)));
    return {
        get queries() { return queries; },
        get mails() { return mails; },
        request: (route, options) => fetch("http://127.0.0.1:" + server.address().port + route, options)
    };
}

async function blocked(response) {
    assert.equal(response.status, 503);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("retry-after"), "60");
    assert.equal(response.headers.get("referrer-policy"), "no-referrer");
    if (response.body) {
        const data = await response.json();
        assert.deepEqual(Object.keys(data), ["error"]);
        assert.ok(!data.error.includes(key));
    }
}

test("locked: only exact GET and HEAD health checks succeed, without database or mail", async t => {
    const api = await start(t, { MAINTENANCE_MODE: "locked", MAINTENANCE_KEY: key });
    for (const method of ["GET", "HEAD"]) {
        const health = await api.request("/healthz", { method });
        assert.equal(health.status, 200);
        assert.equal(await health.text(), method === "GET" ? "ok" : "");
        assert.equal(health.headers.get("cache-control"), "no-store");
    }
    for (const route of ["/", "/index.html", asset, "/verify-email", "/reset-password", "/unknown",
        "/healthz/", "/healthz?x=1", "/healthz/extra", "/api/expenses", "/api/categories",
        "/api/budgets/2026-01", "/api/reports/2026-01"]) {
        await blocked(await api.request(route, { headers: { ...operator, ...bearer } }));
    }
    for (const method of ["OPTIONS", "POST", "PUT", "PATCH", "DELETE"]) {
        await blocked(await api.request("/healthz", { method }));
        await blocked(await api.request("/api/expenses/1", { method, headers: bearer }));
    }
    for (const action of ["register", "login", "forgot-password", "verify-email", "resend-verification"]) {
        await blocked(await api.request("/api/auth/" + action, {
            method: "POST", headers: { "Content-Type": "application/json" }, body: "{"
        }));
    }
    assert.equal(api.queries, 0);
    assert.equal(api.mails, 0);
});

test("verify: rejects forged headers, alternate credentials and duplicate keys", async t => {
    const api = await start(t, { MAINTENANCE_MODE: "verify", MAINTENANCE_KEY: key });
    for (const headers of [bearer, { "X-Forwarded-For": "127.0.0.1", "User-Agent": "Render/1.0" },
        { "X-Maintenance-Key": secret() }, { "X-Maintenance-Key": "bad" },
        { Authorization: "Bearer " + key }, { Cookie: "maintenance=" + key },
        [["X-Maintenance-Key", key], ["X-Maintenance-Key", key]]]) {
        await blocked(await api.request("/api/expenses", { headers }));
    }
    await blocked(await api.request("/?key=" + key));
    await blocked(await api.request(asset));
    assert.equal(api.queries, 0);
});

test("verify: operator access is per request, uncached and still requires a user session", async t => {
    const api = await start(t, { MAINTENANCE_MODE: "verify", MAINTENANCE_KEY: key });
    for (const route of ["/", asset]) {
        const result = await api.request(route, { headers: operator });
        assert.equal(result.status, 200);
        assert.equal(result.headers.get("cache-control"), "no-store");
        assert.equal(result.headers.get("set-cookie"), null);
        await result.arrayBuffer();
        await blocked(await api.request(route));
    }
    assert.equal((await api.request("/api/expenses", { headers: operator })).status, 401);
    assert.equal(api.queries, 0);
    const result = await api.request("/api/expenses", { headers: { ...operator, ...bearer } });
    assert.equal(result.status, 200);
    assert.deepEqual(await result.json(), []);
    assert.equal(api.queries, 2);
});

test("missing, invalid, reused or ambiguous maintenance settings fail closed", async t => {
    for (const settings of [{ MAINTENANCE_MODE: "verify" }, { MAINTENANCE_KEY: key },
        { MAINTENANCE_MODE: "off", MAINTENANCE_KEY: key }, { MAINTENANCE_MODE: "typo", MAINTENANCE_KEY: key },
        { MAINTENANCE_MODE: "verify", MAINTENANCE_KEY: signingKey },
        { MAINTENANCE_MODE: "verify", MAINTENANCE_KEY: "a".repeat(64) },
        { MAINTENANCE_MODE: "verify", MAINTENANCE_KEY: "short" }]) {
        const api = await start(t, settings);
        await blocked(await api.request("/", { headers: { "X-Maintenance-Key": settings.MAINTENANCE_KEY || key } }));
        assert.equal((await api.request("/healthz")).status, 200);
    }
});

test("disabled or unconfigured: public pages return and protected endpoints remain private", async t => {
    for (const settings of [{}, { MAINTENANCE_MODE: "off" }]) {
        const api = await start(t, settings);
        assert.equal((await api.request("/")).status, 200);
        assert.equal((await api.request("/healthz")).status, 200);
        assert.equal((await api.request("/api/expenses", { headers: operator })).status, 401);
        if (built) assert.match((await api.request(asset)).headers.get("cache-control"), /public.*immutable/);
        assert.equal(api.queries, 0);
    }
});
