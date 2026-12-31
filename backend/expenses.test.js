const { test } = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { setTimeout: delay } = require("node:timers/promises");
const { Pool } = require("pg");
const databaseConfig = require("./database-config");
const { createHash, randomBytes, randomUUID } = require("node:crypto");
const { gzipSync } = require("node:zlib");
const fs = require("node:fs");
const path = require("node:path");
const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");
const createApp = require("./app");
const pool = require("./db");

const env = { JWT_SECRET: randomBytes(32).toString("hex") };
const expense = { description: "Lunch", amount: 12.5, category: "Food", date: "2024-02-29" };
const alice = { email: "alice@example.test", password: randomBytes(16).toString("hex") };
const bob = { email: "bob@example.test", password: "😀".repeat(18) }; // Exactly 72 bytes.

async function startApi(t, db, settings = env, mailer) {
    const server = createApp(db, settings, mailer).listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(() => new Promise((resolve) => server.close(resolve)));
    const base = `http://127.0.0.1:${server.address().port}/api`;
    async function send(method, route, body, authorization, type = "application/json", encoding) {
        const headers = { "Content-Type": type };
        if (authorization !== undefined) headers.Authorization = authorization;
        if (encoding) headers["Content-Encoding"] = encoding;
        const response = await fetch(base + route, {
            method, headers,
            body: typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body)
        });
        return { status: response.status, headers: response.headers, data: await response.json() };
    }
    return {
        base,
        send,
        auth: (action, body) => send("POST", "/auth/" + action, body),
        expensesFor: token => (method, suffix = "", body, type) =>
            send(method, "/expenses" + suffix, body, "Bearer " + token, type)
    };
}

function checkSession(response, status, email) {
    assert.equal(response.status, status);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.deepEqual(Object.keys(response.data).sort(), ["token", "user"]);
    const { user, token } = response.data;
    assert.deepEqual(Object.keys(user).sort(), ["email", "id"]);
    assert.equal(user.email, email);
    assert.ok(Number.isInteger(user.id));
    const claims = jwt.verify(token, env.JWT_SECRET, { algorithms: ["HS256"] });
    assert.equal(claims.sub, String(user.id));
    assert.equal(claims.exp - claims.iat, 3600);
    assert.deepEqual(Object.keys(claims).sort(), ["exp", "iat", "sub", "ver"]);
    assert.equal(claims.ver, 0);
    return response.data;
}

// A second session cannot see the main suite's uncommitted schema. Publish only
// these synthetic fixtures in a unique schema, then remove that schema in finally.
async function verificationRace(t, resendFirst) {
    const schema = "test_race_" + randomUUID().replaceAll("-", "");
    const verifier = await pool.connect();
    const requests = new Pool({
        ...databaseConfig(process.env), max: 1, options: "-c search_path=" + schema,
        statement_timeout: 15000
    });
    let created = false;
    try {
        await verifier.query("BEGIN");
        await verifier.query(`CREATE SCHEMA ${schema}`);
        await verifier.query(`SET LOCAL search_path TO ${schema}`);
        await verifier.query(fs.readFileSync(path.join(__dirname, "schema.sql"), "utf8"));
        await verifier.query("COMMIT");
        created = true;
        const { rows: [session] } = await requests.query("SELECT current_schema() AS name, pg_backend_pid() AS pid");
        assert.equal(session.name, schema);
        assert.notEqual(session.pid, verifier.processID);

        const settings = { ...env, APP_ORIGIN: "https://app.example.test", SMTP_FROM: "help@example.test" };
        const messages = [];
        const mailer = async message => { messages.push(message); };
        const peer = await startApi(t, requests, settings, mailer);
        const held = await startApi(t, verifier, settings, mailer);

        async function waitUntil(condition, reason) {
            const deadline = Date.now() + 10000;
            while (!await condition()) {
                assert.ok(Date.now() < deadline, reason);
                await delay(10);
            }
        }
        function waitForBlockedPeer() {
            return waitUntil(async () => (await verifier.query(
                "SELECT pg_backend_pid() = ANY(pg_blocking_pids($1)) AS waiting", [session.pid]
            )).rows[0].waiting, "The competing request never waited on the first transaction");
        }
        function takeToken() {
            assert.equal(messages.length, 1);
            const link = new URL(messages.pop().text.split("\n\n")[1]);
            return new URLSearchParams(link.hash.slice(1)).get("token");
        }

        for (const legacy of [false, true]) {
            const email = legacy ? "legacy@example.test" : "new@example.test";
            const currentPassword = legacy ? randomUUID() : undefined;
            if (legacy) {
                await requests.query("INSERT INTO users (email, password_hash) VALUES ($1, $2)",
                    [email, await bcrypt.hash(currentPassword, 12)]);
            }
            const issued = once(requests, "release", { signal: AbortSignal.timeout(15000) });
            assert.equal((await peer.auth("register", { email })).status, 202);
            const [issueError] = await issued;
            assert.ok(!issueError);
            await new Promise(setImmediate); // Allow the post-commit mail callback to run.
            const token = takeToken();
            const password = randomUUID();

            // Hold the first write open and confirm the other session actually
            // waits. The generic 202 is sent before the challenge write starts.
            await verifier.query("BEGIN");
            await verifier.query(`SET LOCAL search_path TO ${schema}`);
            if (resendFirst) {
                // The injected client joins our open test transaction. Its mock
                // mail callback signals the rotation is written but uncommitted.
                assert.equal((await held.auth("resend-verification", { email })).status, 202);
                await waitUntil(() => messages.length > 0, "Resend did not rotate the link");
                const replacement = takeToken();
                const stale = peer.auth("verify-email", { token, password: randomUUID(), currentPassword });
                await waitForBlockedPeer();
                await verifier.query("COMMIT");
                assert.equal((await stale).status, 400);
                assert.equal((await peer.auth("verify-email", {
                    token: replacement, password, currentPassword
                })).status, 200);
            } else {
                assert.equal((await held.auth("verify-email", { token, password, currentPassword })).status, 200);
                const finished = once(requests, "release", { signal: AbortSignal.timeout(15000) });
                assert.equal((await peer.auth("resend-verification", { email })).status, 202);
                await waitForBlockedPeer();
                await verifier.query("COMMIT");
                const [error] = await finished;
                assert.ok(!error);
            }
            assert.equal((await requests.query("SELECT 1 FROM email_verifications WHERE email = $1", [email])).rowCount, 0);
            assert.equal(messages.length, 0);
            assert.equal((await peer.auth("login", { email, password })).status, 200);
        }
    } finally {
        try {
            await verifier.query("ROLLBACK");
            await requests.end();
            if (created) await verifier.query(`DROP SCHEMA ${schema} CASCADE`);
        } finally {
            verifier.release(true);
        }
    }
}

test("expense API with PostgreSQL", async (t) => {
    t.after(() => pool.end());
    assert.ok(["localhost", "127.0.0.1", "::1"].includes(pool.options.host) &&
        !process.env.DATABASE_URL && process.env.NODE_ENV !== "production", "Use a local development database for tests.");
    await t.test("activation blocks a concurrent resend from recreating new or legacy challenges",
        t => verificationRace(t, false));
    await t.test("a concurrent resend invalidates in-flight new and legacy proofs before activation",
        t => verificationRace(t, true));
    const client = await pool.connect();
    try {
        // Every query, including DELETE, uses this connection and a brand-new schema.
        await client.query("BEGIN");
        const schema = "test_" + randomUUID().replaceAll("-", "");
        await client.query(`CREATE SCHEMA ${schema}`);
        await client.query(`SET LOCAL search_path TO ${schema}`);
        assert.equal((await client.query("SELECT current_schema() AS name")).rows[0].name, schema);
        const sql = fs.readFileSync(path.join(__dirname, "schema.sql"), "utf8");
        // Exercise the upgrade path with populated v1 tables before reapplying the full schema.
        const migration = sql.indexOf("-- v1.1 migration.");
        assert.ok(migration > 0);
        await client.query(sql.slice(0, migration));
        const oldPassword = randomUUID();
        const oldReset = randomBytes(32).toString("hex");
        const oldEmail = "previous@example.test";
        const oldId = (await client.query(
            `INSERT INTO users (email, password_hash, reset_token_hash, reset_expires_at)
             VALUES ($1, $2, $3, clock_timestamp() + interval '15 minutes') RETURNING id`,
            [oldEmail, await bcrypt.hash(oldPassword, 12), createHash("sha256").update(oldReset).digest("hex")]
        )).rows[0].id;
        await client.query(`INSERT INTO expenses (description, amount, category, date, user_id)
            VALUES ('History', 1, 'Food', '2020-01-01', $1)`, [oldId]);
        await client.query(sql.slice(migration));
        // HTTP requests can overlap, but pg requires serial queries on the one
        // connection holding this uncommitted schema. Production uses a pool.
        let tail = Promise.resolve();
        const db = {
            getTransactionStatus: () => client.getTransactionStatus(),
            query(...args) {
                const result = tail.then(() => client.query(...args));
                tail = result.catch(() => {});
                return result;
            }
        };
        const api = await startApi(t, db);
        // An unassigned row must stay invisible even to the very first signup.
        const legacy = (await client.query(
            "INSERT INTO expenses (description, amount, category, date) VALUES ($1, $2, $3, $4) RETURNING *",
            ["Legacy", 1, "Food", "2024-01-01"]
        )).rows[0];
        let first, second;

        const settings = { ...env, APP_ORIGIN: "https://app.example.test", SMTP_FROM: "help@example.test" };
        async function inbox(t) {
            const messages = [];
            const mailApi = await startApi(t, db, settings, async mail => { messages.push(mail); });
            async function issue(email, action = "register") {
                const result = await mailApi.auth(action, { email });
                assert.equal(result.status, 202);
                assert.deepEqual(Object.keys(result.data), ["message"]);
                // The 202 precedes both the lock and the challenge write.
                let pending;
                do {
                    pending = tail;
                    await pending;
                } while (pending !== tail);
                return result.data.message;
            }
            function link(index = messages.length - 1) {
                const message = messages[index];
                assert.ok(message.text.includes("30 minutes") && message.text.includes("ignore"));
                const url = new URL(message.text.split("\n\n")[1]);
                assert.ok(url.origin === settings.APP_ORIGIN && url.pathname === "/verify-email" && !url.search);
                return new URLSearchParams(url.hash.slice(1));
            }
            return { issue, messages, link, auth: mailApi.auth };
        }

        await t.test("email-only signup grants no access; only the mailbox holder chooses the credential", async t => {
            const mail = await inbox(t);
            const generic = await mail.issue(" Alice@EXAMPLE.test ");
            assert.equal(mail.messages[0].to, alice.email);
            assert.equal(mail.link().has("existing"), false);
            const token = mail.link().get("token");
            const row = (await client.query(
                "SELECT token_hash, extract(epoch FROM expires_at - clock_timestamp()) AS ttl FROM email_verifications WHERE email = $1",
                [alice.email])).rows[0];
            assert.ok(row.token_hash === createHash("sha256").update(token).digest("hex"));
            assert.ok(row.ttl > 1790 && row.ttl <= 1800);
            assert.equal((await client.query("SELECT 1 FROM users WHERE email = $1", [alice.email])).rowCount, 0);
            assert.equal((await mail.auth("login", alice)).status, 401);
            assert.equal((await mail.auth("forgot-password", { email: alice.email })).status, 202);
            await tail;
            assert.equal(mail.messages.length, 1);
            assert.equal((await mail.auth("verify-email", { token })).status, 400);
            const verify = () => mail.auth("verify-email", { token, password: alice.password });
            const results = await Promise.all([verify(), verify()]);
            assert.deepEqual(results.map(r => r.status).sort(), [200, 400]);
            assert.ok(results.every(r => !r.data.token));
            assert.equal((await verify()).status, 400);
            first = checkSession(await mail.auth("login", alice), 200, alice.email);
            const hash = (await client.query("SELECT password_hash FROM users WHERE id = $1", [first.user.id])).rows[0].password_hash;
            assert.equal(bcrypt.getRounds(hash), 12);
            assert.ok(await bcrypt.compare(alice.password, hash));
            assert.equal(await mail.issue(alice.email), generic);
            assert.equal(await mail.issue(alice.email, "resend-verification"), generic);
            assert.equal(mail.messages.length, 1);
        });

        await t.test("an unsolicited signup password cannot become the account password", async t => {
            const mail = await inbox(t);
            const attacker = { email: "unsolicited@example.test", password: randomUUID() };
            assert.equal((await mail.auth("register", attacker)).status, 202);
            await tail;
            assert.equal((await mail.auth("login", attacker)).status, 401);
            const owner = { email: attacker.email, password: randomUUID() };
            assert.equal((await mail.auth("verify-email", { token: mail.link().get("token"), password: owner.password })).status, 200);
            assert.equal((await mail.auth("login", attacker)).status, 401);
            assert.equal((await mail.auth("login", owner)).status, 200);
        });

        await t.test("concurrent signups do not reserve an address or invalidate the first link; resend rotates and throttles", async t => {
            const mail = await inbox(t);
            const alternate = " BOB@example.test ";
            await Promise.all([mail.issue(bob.email), mail.issue(alternate)]);
            assert.equal(mail.messages.length, 1);
            const original = mail.link().get("token");
            const verify = token => mail.auth("verify-email", { token, password: bob.password });
            await mail.issue(bob.email, "resend-verification");
            assert.equal(mail.messages.length, 2);
            await mail.issue(alternate, "resend-verification");
            assert.equal(mail.messages.length, 2);
            for (const bad of [original, "bad", randomBytes(32).toString("hex")]) {
                assert.equal((await verify(bad)).status, 400);
            }
            assert.equal((await verify(mail.link().get("token"))).status, 200);
            second = checkSession(await mail.auth("login", bob), 200, bob.email);
            assert.equal((await client.query("SELECT id FROM users WHERE email = $1", [bob.email])).rowCount, 1);
        });

        await t.test("link previews never activate accounts and per-address attempts are limited independently of IP", async t => {
            const mail = await inbox(t);
            const body = { ...alice, email: "limit@example.test" };
            await mail.issue(body.email);
            const token = mail.link().get("token");
            assert.equal((await api.send("GET", "/auth/verify-email")).status, 404);
            assert.equal((await client.query("SELECT 1 FROM users WHERE email = $1", [body.email])).rowCount, 0);
            // Exercise the valid-token limiter without spending a bcrypt round on every attempt.
            const fakeDb = { query: async () => ({ rowCount: 1, rows: [{ email: body.email, user_id: 123 }] }) };
            const limited = await startApi(t, fakeDb);
            for (let attempt = 0; attempt < 9; attempt++) {
                const response = await limited.auth("verify-email", { token, password: body.password });
                assert.equal(response.status, attempt < 8 ? 400 : 429);
            }
            assert.equal((await mail.auth("verify-email", { token, password: body.password })).status, 200);
        });

        await t.test("an expired verification cannot activate but registration can be restarted", async t => {
            const mail = await inbox(t);
            const body = { ...alice, email: "expire@example.test" };
            await mail.issue(body.email);
            await client.query("UPDATE email_verifications SET expires_at = clock_timestamp() WHERE email = $1", [body.email]);
            assert.equal((await mail.auth("verify-email", { ...body, token: mail.link().get("token") })).status, 400);
            await mail.issue(body.email);
            assert.equal(mail.messages.length, 2);
            assert.equal((await mail.auth("verify-email", { ...body, token: mail.link().get("token") })).status, 200);
        });

        await t.test("existing accounts require both proofs, revoke old sessions and reset links, and retain history", async t => {
            const mail = await inbox(t);
            const old = { email: oldEmail, password: oldPassword };
            const changed = { email: oldEmail, password: randomUUID() };
            const prior = jwt.sign({ sub: String(oldId), ver: 0 }, env.JWT_SECRET, { expiresIn: 600 });
            const denied = async () => {
                for (const path of ["/expenses", "/categories", "/reports/2020-01", "/budgets/2020-01"]) {
                    assert.equal((await api.send("GET", path, undefined, "Bearer " + prior)).status, 401);
                }
                assert.equal((await mail.auth("reset-password", { ...changed, token: oldReset })).status, 400);
            };
            await denied();
            assert.equal((await mail.auth("login", old)).status, 403);
            assert.equal((await mail.auth("forgot-password", old)).status, 202);
            await tail;
            assert.equal(mail.messages.length, 0);
            await mail.issue(oldEmail);
            assert.equal(mail.link().get("existing"), "1");
            const verify = currentPassword => mail.auth("verify-email", {
                token: mail.link().get("token"), currentPassword, password: changed.password
            });
            assert.equal((await verify()).status, 400);
            await mail.issue(oldEmail, "resend-verification");
            assert.equal(mail.messages.length, 2);
            assert.equal(mail.link().get("existing"), "1");
            assert.equal((await verify(randomUUID())).status, 400);
            assert.equal((await mail.auth("verify-email", {
                token: mail.link().get("token"), currentPassword: oldPassword, password: oldPassword
            })).status, 400);
            assert.equal((await verify(oldPassword)).status, 200);
            await denied();
            assert.equal((await mail.auth("login", old)).status, 401);
            const session = await mail.auth("login", changed);
            assert.equal(session.status, 200);
            assert.equal(session.data.user.id, oldId);
            assert.equal((await api.expensesFor(session.data.token)("GET")).data[0].description, "History");
        });

        await t.test("login normalizes email and gives identical errors for unknown users and wrong passwords", async () => {
            const login = await api.auth("login", { ...alice, email: " ALICE@Example.TEST " });
            const session = checkSession(login, 200, alice.email);
            assert.equal(session.user.id, first.user.id);
            first = session;
            for (const body of [{ ...alice, password: randomUUID() }, { ...alice, email: "missing@example.test" }]) {
                const result = await api.auth("login", body);
                assert.equal(result.status, 401);
                assert.deepEqual(result.data, { error: "Invalid email or password." });
            }
        });

        await t.test("a configured lifetime is honored and a 72-byte password can log in", async t => {
            const shortSession = await startApi(t, client, { ...env, JWT_EXPIRES_IN: "5m" });
            const result = await shortSession.auth("login", bob);
            assert.equal(result.status, 200);
            const claims = jwt.verify(result.data.token, env.JWT_SECRET, { algorithms: ["HS256"] });
            assert.equal(claims.exp - claims.iat, 300);
        });

        await t.test("registration and login reject invalid email and content type", async t => {
            for (const action of ["register", "login"]) {
                const validationApi = await startApi(t, client);
                for (const email of [
                    undefined, null, "a@@b.test", "no-at", "a@-b.test", "a..b@example.test",
                    "a".repeat(65) + "@example.test", "a@" + "a.".repeat(126) + "test"
                ]) {
                    const result = await validationApi.auth(action, action === "register" ? { email } : { ...alice, email });
                    assert.equal(result.status, 400);
                    assert.match(result.data.error, /valid email/);
                }
                assert.equal((await validationApi.send("POST", "/auth/" + action, "hello", undefined, "text/plain")).status, 415);
            }
        });

        await t.test("verification and login enforce password bounds without consuming a valid link", async t => {
            const mail = await inbox(t);
            const email = "bounds@example.test";
            await mail.issue(email);
            const token = mail.link().get("token");
            for (const password of [undefined, null, "1234567", "😀".repeat(7), "a".repeat(73), bob.password + "a"]) {
                for (const result of [
                    await mail.auth("verify-email", { token, password }),
                    await mail.auth("login", { email, password })
                ]) {
                    assert.equal(result.status, 400);
                    assert.match(result.data.error, /Password must/);
                }
            }
            assert.equal((await mail.auth("verify-email", { token, password: bob.password })).status, 200);
        });

        const request = api.expensesFor(first.token);
        const other = api.expensesFor(second.token);

        await t.test("reject compressed JSON on auth and expense routes without inflating it", async () => {
            for (const route of ["/auth/login", "/auth/register", "/expenses"]) {
                const result = await api.send("POST", route, gzipSync("{}"), "Bearer " + first.token,
                    "application/json", "gzip");
                assert.equal(result.status, 415);
                assert.deepEqual(result.data, { error: "Unsupported request encoding." });
            }
        });

        await t.test("every CRUD route requires Bearer authentication before body or ID validation", async () => {
            for (const [method, path] of [
                ["GET", ""], ["GET", "/1"], ["POST", ""], ["PUT", "/1"], ["DELETE", "/1"]
            ]) {
                const result = await api.send(method, "/expenses" + path, method === "POST" ? "{" : undefined);
                assert.equal(result.status, 401);
                assert.ok(result.data.error);
                assert.equal(result.headers.get("www-authenticate"), "Bearer");
            }
            assert.equal((await api.send("GET", "/expenses/bad")).status, 401);
        });

        await t.test("reject malformed, expired, tampered, wrong-algorithm and invalid-identity tokens", async () => {
            const sub = String(first.user.id);
            const sign = (claims, options) => jwt.sign({ ver: 0, ...claims }, env.JWT_SECRET, options);
            const [header, payload, signature] = first.token.split(".");
            const altered = (signature[0] === "a" ? "b" : "a") + signature.slice(1);
            for (const authorization of [
                "Basic " + first.token, "Bearer", "Bearer malformed", "Bearer " + first.token + " extra",
                "Bearer " + [header, payload, altered].join("."),
                "Bearer " + sign({ sub }, { expiresIn: -1 }),
                "Bearer " + sign({ sub, ver: undefined }, { expiresIn: 60 }),
                "Bearer " + sign({ sub, ver: "0" }, { expiresIn: 60 }),
                "Bearer " + sign({ sub }),
                "Bearer " + sign({ sub }, { algorithm: "HS384", expiresIn: 60 }),
                ...[undefined, 1, "0", "1.5", "2147483648", "999999"].map(id =>
                    "Bearer " + sign({ sub: id }, { expiresIn: 60 }))
            ]) {
                const result = await api.send("GET", "/expenses", undefined, authorization);
                assert.equal(result.status, 401);
                assert.ok(result.data.error);
            }
        });

        await t.test("fresh schema has five categories and an empty list", async () => {
            assert.equal((await client.query("SELECT name FROM categories")).rowCount, 5);
            const response = await request("GET");
            assert.equal(response.status, 200);
            assert.deepEqual(response.data, []);
        });

        await t.test("create, reapply schema, read, replace and delete only the new fixture", async () => {
            const created = await request("POST", "", { ...expense, description: "  Sam's lunch  ", user_id: 7 });
            assert.equal(created.status, 201);
            const { id } = created.data;
            assert.ok(Number.isInteger(id));
            const url = "/" + id;
            assert.equal(created.headers.get("location"), "/api/expenses" + url);
            assert.deepEqual(created.data, { ...expense, id, description: "Sam's lunch", amount: "12.50" });
            await client.query(sql);
            const saved = await client.query("SELECT user_id FROM expenses WHERE id = $1", [id]);
            assert.equal(saved.rows[0].user_id, first.user.id);
            assert.deepEqual((await request("GET")).data, [created.data]);
            const found = await request("GET", url);
            assert.equal(found.status, 200);
            assert.deepEqual(found.data, created.data);

            const replacement = { ...expense, category: "Travel", amount: "0.01", date: "2024-03-01" };
            const changed = await request("PUT", url, replacement);
            assert.equal(changed.status, 200);
            assert.deepEqual(changed.data, { ...replacement, id });
            assert.deepEqual((await request("GET", url)).data, changed.data);

            const removed = await request("DELETE", url);
            assert.equal(removed.status, 200);
            assert.deepEqual(removed.data, { message: "Expense deleted successfully" });
            assert.deepEqual((await request("GET")).data, []);
            for (const method of ["GET", "PUT", "DELETE"]) {
                const result = await request(method, url, method === "PUT" ? expense : undefined);
                assert.equal(result.status, 404);
                assert.equal(result.data.error, "Expense not found");
            }
        });

        await t.test("reject invalid ids, fields, amounts and dates before writing", async () => {
            for (const id of ["0", "-2", "1.5", "abc", "2147483648"]) {
                assert.equal((await request("GET", "/" + id)).status, 400);
            }
            for (const changes of [
                { description: " " }, { description: "x".repeat(81) }, { description: 2 },
                { amount: 0 }, { amount: -1 }, { amount: 1.234 }, { amount: null },
                { amount: "100000000" }, { amount: "NaN" }, { amount: true },
                { date: "2023-02-29" }, { date: "2024-02-30" }, { date: "01/01/2024" },
                { date: "9999-01-01" }, { category: "" }, { category: ["Food"] }
            ]) {
                const result = await request("POST", "", { ...expense, ...changes });
                assert.equal(result.status, 400);
                assert.ok(result.data.error);
            }
            assert.equal((await request("PUT", "/1", { amount: 1 })).status, 400);
            assert.deepEqual((await request("GET")).data, []);
        });

        await t.test("malformed, oversized and unsupported bodies return JSON errors", async () => {
            assert.equal((await request("POST", "", "{")).status, 400);
            assert.equal((await request("POST", "", { description: "x".repeat(17000) })).status, 413);
            assert.equal((await request("POST", "", "hello", "text/plain")).status, 415);
            assert.equal((await request("GET", "/1/missing")).status, 404);
        });

        await t.test("database constraints protect writes that bypass Express", async () => {
            const insert = "INSERT INTO expenses (description, amount, category, date, user_id) VALUES ($1, $2, 'Food', '2024-02-29', $3)";
            for (const [values, code] of [
                [[" ", 1, null], "23514"],
                [["Lunch", 0, null], "23514"],
                [["Lunch", "NaN", null], "23514"],
                [["Lunch", 1, 999], "23503"]
            ]) {
                // Recover the test transaction after each intentional SQL error.
                await client.query("SAVEPOINT invalid_row");
                await assert.rejects(client.query(insert, values), { code });
                await client.query("ROLLBACK TO SAVEPOINT invalid_row");
            }
            assert.deepEqual((await request("GET")).data, []);
        });

        await t.test("the category foreign key rejects unknown labels", async () => {
            await client.query("SAVEPOINT bad_category");
            const response = await request("POST", "", { ...expense, category: "Unknown" });
            await client.query("ROLLBACK TO SAVEPOINT bad_category");
            assert.equal(response.status, 400);
            assert.equal(response.data.error, "Unknown category.");
        });

        const monthly = (method, path, body, token = first.token, type) =>
            api.send(method, path, body, "Bearer " + token, type);
        const budget = "/budgets/2024-02";

        await t.test("custom categories are owner-only, authenticated and unique across the shared catalog", async t => {
            await client.query("SAVEPOINT categories");
            const path = "/categories";
            for (const method of ["GET", "POST", "PUT", "DELETE"]) {
                assert.equal((await api.send(method, path + (["PUT","DELETE"].includes(method) ? "/1" : ""))).status, 401);
            }
            const defaults = (await monthly("GET", path)).data;
            assert.deepEqual(defaults.map(c => c.name), ["Food", "Travel", "Shopping", "Bills", "Other"]);
            assert.ok(defaults.every(c => c.isDefault && c.id === null));
            for (const method of ["PUT", "DELETE"]) {
                assert.equal((await monthly(method, path + "/Food", { name: "Renamed" })).status, 404);
            }
            for (const name of [null, [], "", "   ", "a".repeat(51), "a\0b", "a\nb", "\ud800"]) {
                assert.equal((await monthly("POST", path, { name })).status, 400);
            }
            assert.equal((await monthly("POST", path, { name: " fOoD " })).status, 409);
            const add = name => monthly("POST", path, { name, user_id: second.user.id });
            const results = await Promise.all([add(" Gym "), add("gYm")]);
            assert.deepEqual(results.map(r => r.status).sort(), [201, 409]);
            const created = results.find(r => r.status === 201).data;
            assert.ok(!created.isDefault && created.name.toLowerCase() === "gym");
            const fresh = await startApi(t, db);
            const login = await fresh.auth("login", alice);
            const saved = await fresh.send("GET", path, undefined, "Bearer " + login.data.token);
            assert.deepEqual(saved.data, [...defaults, created]);
            assert.deepEqual((await monthly("GET", path, undefined, second.token)).data, defaults);
            for (const method of ["PUT", "DELETE"]) {
                assert.equal((await monthly(method, path + "/" + created.id, { name: "Hack" }, second.token)).status, 404);
            }
            assert.equal((await monthly("POST", path, { name: "GYM" }, second.token)).status, 201);
            const another = await add("😀".repeat(50));
            assert.equal(another.status, 201);
            await client.query("SAVEPOINT duplicate_rename");
            assert.equal((await monthly("PUT", path + "/" + another.data.id, { name: "GYM" })).status, 409);
            await client.query("ROLLBACK TO SAVEPOINT duplicate_rename");
            assert.equal((await monthly("PUT", path + "/" + created.id, { name: "Other" })).status, 409);
            await client.query("ROLLBACK TO SAVEPOINT categories");
        });

        await t.test("custom expense assignments, rename, monthly reports and restricted deletion stay consistent", async () => {
            await client.query("SAVEPOINT category_edits");
            const { data } = await monthly("POST", "/categories", { name: "Health" });
            const path = "/categories/" + data.id;
            const custom = { ...expense, category: "Health" };
            const peer = await other("POST", "", expense);
            for (const [method, url] of [["POST", ""], ["PUT", "/" + peer.data.id]]) {
                await client.query("SAVEPOINT forbidden_label");
                assert.equal((await other(method, url, custom)).status, 400);
                await client.query("ROLLBACK TO SAVEPOINT forbidden_label");
            }
            await client.query("SAVEPOINT owner_fk");
            await assert.rejects(client.query(
                "UPDATE expenses SET category = 'Other', custom_category = $1 WHERE id = $2 AND user_id = $3",
                [custom.category, peer.data.id, second.user.id]
            ), { code: "23503", constraint: "expenses_custom_category_fk" });
            await client.query("ROLLBACK TO SAVEPOINT owner_fk");
            assert.equal((await monthly("POST", "/categories", { name: "Health" }, second.token)).status, 201);
            assert.equal((await other("PUT", "/" + peer.data.id, custom)).status, 200);
            const created = await request("POST", "", custom);
            assert.equal(created.status, 201);
            assert.equal(created.data.category, "Health");
            const item = "/" + created.data.id;
            assert.equal((await request("PUT", item, expense)).data.category, "Food");
            assert.equal((await request("PUT", item, custom)).data.category, "Health");
            await client.query(sql);
            assert.equal((await monthly("PUT", path, { name: " Wellness " })).data.name, "Wellness");
            assert.equal((await request("GET", item)).data.category, "Wellness");
            assert.equal((await other("GET", "/" + peer.data.id)).data.category, "Health");
            const report = (await monthly("GET", "/reports/2024-02")).data;
            assert.deepEqual(report.categories, [{ category: "Wellness", amount: "12.50" }]);
            assert.equal(report.expenses[0].category, "Wellness");
            await client.query("SAVEPOINT in_use");
            const blocked = await monthly("DELETE", path);
            assert.equal(blocked.status, 409);
            assert.match(blocked.data.error, /Move all expenses/);
            await client.query("ROLLBACK TO SAVEPOINT in_use");
            assert.equal((await request("PUT", item, expense)).status, 200);
            assert.equal((await monthly("DELETE", path)).status, 200);
            assert.equal((await monthly("GET", "/categories")).data.length, 5);
            await client.query("ROLLBACK TO SAVEPOINT category_edits");
        });

        await t.test("monthly reads and writes authenticate first and validate calendar months", async () => {
            for (const path of [budget, "/reports/2024-02", "/expenses?month=2024-02"]) {
                assert.equal((await api.send("GET", path)).status, 401);
                assert.equal((await api.send("GET", path, undefined, "Bearer invalid")).status, 401);
            }
            assert.equal((await api.send("PUT", "/budgets/bad", "{")).status, 401);
            for (const month of ["2024-1", "2024-00", "2024-13", "0000-10", "2024-01-01", "abc", "2024-02%20"]) {
                for (const path of ["/reports/" + month, "/budgets/" + month, "/expenses?month=" + month]) {
                    assert.equal((await monthly("GET", path)).status, 400);
                }
                assert.equal((await monthly("PUT", "/budgets/" + month, { amount: "5" })).status, 400);
            }
            for (const query of ["?month=", "?month=2024-02&month=2024-03"]) {
                assert.equal((await request("GET", query)).status, 400);
            }
        });

        await t.test("unset reads and invalid budget submissions never create a row", async () => {
            assert.deepEqual((await monthly("GET", budget)).data, { month: "2024-02", amount: null });
            for (const amount of [undefined, null, true, 12.35, [], {}, "", "0", "0.00", "-1", "1e2", "1.234",
                " 2", ".1", "1.", "100000000", "Infinity", "NaN"]) {
                assert.equal((await monthly("PUT", budget, { amount })).status, 400);
            }
            assert.equal((await monthly("PUT", budget, "{}", first.token, "text/plain")).status, 415);
            assert.equal((await client.query("SELECT id FROM budgets")).rowCount, 0);
        });

        await t.test("budget persists across API instances and schema reapplication, isolated by owner and month", async t => {
            const put = await monthly("PUT", budget, { amount: "99999999.99", user_id: second.user.id });
            assert.equal(put.status, 200);
            assert.deepEqual(put.data, { month: "2024-02", amount: "99999999.99" });
            const original = (await client.query("SELECT id, created_at FROM budgets")).rows[0];
            await client.query(sql);
            const fresh = await startApi(t, client);
            assert.deepEqual((await fresh.send("GET", budget, undefined, "Bearer " + first.token)).data, put.data);
            assert.equal((await monthly("GET", budget, undefined, second.token)).data.amount, null);
            assert.equal((await monthly("PUT", budget, { amount: "5", user_id: first.user.id }, second.token)).data.amount, "5.00");
            assert.equal((await monthly("GET", "/budgets/2024-03")).data.amount, null);
            assert.equal((await monthly("PUT", "/budgets/2024-03", { amount: "0.01" })).status, 200);
            assert.equal((await monthly("PUT", budget, { amount: "0.2" })).data.amount, "0.20");
            assert.equal((await monthly("GET", budget + "?user_id=" + second.user.id)).data.amount, "0.20");
            assert.equal((await monthly("GET", budget, undefined, second.token)).data.amount, "5.00");
            assert.equal((await monthly("GET", "/budgets/2024-03")).data.amount, "0.01");
            const updated = await client.query(
                "SELECT id, created_at FROM budgets WHERE user_id = $1 AND month = $2 AND updated_at >= created_at",
                [first.user.id, "2024-02-01"]);
            assert.deepEqual(updated.rows, [original]);
        });

        await t.test("concurrent HTTP budget upserts leave exactly one complete value", async () => {
            const amounts = ["11.11", "22.22", "33.33"];
            const path = "/budgets/2024-04";
            const results = await Promise.all(amounts.map(amount => monthly("PUT", path, { amount })));
            assert.deepEqual(results.map(r => r.status), [200, 200, 200]);
            assert.deepEqual(results.map(r => r.data.amount), amounts);
            assert.ok(amounts.includes((await monthly("GET", path)).data.amount));
            assert.equal((await client.query("SELECT id FROM budgets WHERE user_id = $1 AND month = $2",
                [first.user.id, "2024-04-01"])).rowCount, 1);
        });

        await t.test("budget constraints guard dates, positive amounts, FK and uniqueness", async () => {
            for (const [owner, month, amount, code] of [
                [first.user.id, "2024-01-02", "10", "23514"], [first.user.id, "2024-01-01", "0", "23514"],
                [first.user.id, "2024-01-01", "NaN", "23514"], [999, "2024-01-01", "1", "23503"],
                [first.user.id, "2024-02-01", "1", "23505"]
            ]) {
                await client.query("SAVEPOINT invalid_budget");
                await assert.rejects(client.query("INSERT INTO budgets (user_id, month, amount) VALUES ($1, $2, $3)",
                    [owner, month, amount]), { code });
                await client.query("ROLLBACK TO SAVEPOINT invalid_budget");
            }
        });

        await t.test("monthly reports, filtered lists and trends exclude peers and unowned rows across date boundaries", async () => {
            await client.query("SAVEPOINT reporting");
            const report = async (month, token) => {
                const result = await monthly("GET", "/reports/" + month, undefined, token);
                assert.equal(result.status, 200);
                assert.equal(result.headers.get("cache-control"), "no-store");
                return result.data;
            };
            const empty = await report("2024-01");
            assert.deepEqual([empty.spent, empty.transactions, empty.categories, empty.expenses, empty.budget, empty.remaining],
                ["0.00", 0, [], [], null, null]);
            assert.deepEqual((await request("GET", "?month=2024-01")).data, []);
            assert.ok(empty.trend.length === 6 && empty.trend.every(row => row.amount === "0.00"));
            await other("POST", "", { ...expense, amount: "500" });
            for (const [date, amount, category = "Food"] of [
                ["2023-08-31", "9"], ["2023-09-01", "1"], ["2023-12-31", "2"], ["2024-01-31", "3"],
                ["2024-02-01", "0.10"], ["2024-02-29", "0.20", "Travel"], ["2024-02-29", "0.01"],
                ["2024-03-01", "4"]
            ]) {
                assert.equal((await request("POST", "", { ...expense, date, amount, category })).status, 201);
            }
            const data = await report("2024-02");
            assert.deepEqual([data.month, data.spent, data.transactions, data.budget, data.remaining],
                ["2024-02", "0.31", 3, "0.20", "-0.11"]);
            assert.deepEqual(data.categories, [{ category: "Travel", amount: "0.20" }, { category: "Food", amount: "0.11" }]);
            assert.deepEqual(data.trend.map(row => [row.month, row.amount]), [
                ["2023-09", "1.00"], ["2023-10", "0.00"], ["2023-11", "0.00"],
                ["2023-12", "2.00"], ["2024-01", "3.00"], ["2024-02", "0.31"]
            ]);
            assert.deepEqual(data.expenses, (await request("GET", "?month=2024-02&user_id=" + second.user.id)).data);
            assert.deepEqual(data.expenses.map(row => row.amount), ["0.01", "0.20", "0.10"]);
            assert.deepEqual(data.expenses.map(row => row.date), ["2024-02-29", "2024-02-29", "2024-02-01"]);
            assert.deepEqual((await report("2024-02", second.token)).expenses, (await other("GET")).data);
            assert.equal((await report("2024-02", second.token)).spent, "500.00");
            assert.equal((await report("2024-01")).remaining, null);
            const path = "/" + data.expenses[0].id;
            await request("PUT", path, { ...expense, date: "2024-01-01", amount: "99999999.99" });
            const moved = await report("2024-02");
            assert.equal(moved.spent, "0.30");
            assert.equal(moved.trend[4].amount, "100000002.99");
            const january = await report("2024-01");
            assert.equal(january.spent, "100000002.99");
            assert.equal(january.expenses.find(row => row.id === data.expenses[0].id).date, "2024-01-01");
            assert.ok(!moved.expenses.some(row => row.id === data.expenses[0].id));
            await request("DELETE", path);
            assert.equal((await report("2024-02")).trend[4].amount, "3.00");
            await client.query("ROLLBACK TO SAVEPOINT reporting");
        });

        await t.test("both users can access only their own rows; forged owners and unowned records stay isolated", async () => {
            const accounts = [
                { call: request, id: first.user.id, forged: second.user.id },
                { call: other, id: second.user.id, forged: first.user.id }
            ];
            for (const account of accounts) {
                const forged = { user_id: account.forged, userId: account.forged, id: legacy.id };
                const created = await account.call("POST", "", { ...expense, ...forged });
                assert.equal(created.status, 201);
                account.path = "/" + created.data.id;
                const changed = await account.call("PUT", account.path, { ...expense, description: "Updated", ...forged });
                assert.equal(changed.status, 200);
                account.row = changed.data;
                const saved = await client.query("SELECT user_id FROM expenses WHERE id = $1", [created.data.id]);
                assert.equal(saved.rows[0].user_id, account.id);
            }
            for (const account of accounts) {
                const peer = accounts.find(item => item !== account);
                for (const path of [peer.path, "/" + legacy.id]) {
                    for (const method of ["GET", "PUT", "DELETE"]) {
                        const body = method === "PUT" ? { ...expense, user_id: peer.id } : undefined;
                        const result = await account.call(method, path + "?user_id=" + peer.id, body);
                        assert.equal(result.status, 404);
                        assert.deepEqual(result.data, { error: "Expense not found" });
                    }
                }
            }
            for (const account of accounts) {
                assert.deepEqual((await account.call("GET", "?user_id=" + account.forged)).data, [account.row]);
                assert.deepEqual((await account.call("GET", account.path)).data, account.row);
            }
            const unchanged = await client.query("SELECT * FROM expenses WHERE id = $1", [legacy.id]);
            assert.deepEqual(unchanged.rows, [legacy]);
        });

        await t.test("recovery hides membership, rotates links, throttles mail and enforces expiry", async t => {
            const messages = [];
            const settings = { ...env, APP_ORIGIN: "https://app.example.test", SMTP_FROM: "help@example.test" };
            const recovery = await startApi(t, db, settings, async mail => { messages.push(mail); });
            async function forgot(email) {
                const response = await recovery.auth("forgot-password", { email });
                assert.equal(response.status, 202);
                assert.equal(response.headers.get("cache-control"), "no-store");
                assert.deepEqual(Object.keys(response.data), ["message"]);
                // Delivery starts after the response. Wait for the serialized lookup.
                await tail;
                return response.data;
            }
            const password = " " + randomUUID() + " ";
            const reset = (token, value = password) => recovery.auth("reset-password", { token, password: value });
            function tokenAt(index) {
                const { from, to, text } = messages[index];
                assert.equal(from, settings.SMTP_FROM);
                assert.equal(to, alice.email);
                assert.ok(text.includes("15 minutes"));
                const url = new URL(text.split("\n\n")[1]);
                assert.ok(url.origin === settings.APP_ORIGIN && url.pathname === "/reset-password" && !url.search);
                assert.ok(/^#token=[a-f0-9]{64}$/.test(url.hash));
                return url.hash.slice(7);
            }

            assert.equal((await recovery.auth("forgot-password", { email: "invalid" })).status, 400);
            const generic = await forgot("absent@example.test");
            assert.equal(messages.length, 0);
            assert.deepEqual(await forgot(" ALICE@example.test "), generic);
            const expired = tokenAt(0);
            const stored = await client.query(
                `SELECT reset_token_hash, extract(epoch FROM reset_expires_at - clock_timestamp()) AS seconds
                 FROM users WHERE id = $1`, [first.user.id]);
            assert.ok(stored.rows[0].reset_token_hash === createHash("sha256").update(expired).digest("hex"));
            assert.ok(stored.rows[0].seconds > 890 && stored.rows[0].seconds <= 900);
            await client.query("UPDATE users SET reset_expires_at = clock_timestamp() WHERE id = $1", [first.user.id]);
            const bad = await reset(expired);
            assert.equal(bad.status, 400);
            assert.deepEqual((await reset("malformed")).data, bad.data);
            await forgot(alice.email);
            const replaced = tokenAt(1);
            await forgot(alice.email);
            const current = tokenAt(2);
            assert.ok(current !== replaced && current !== expired);
            assert.deepEqual(await forgot(" Alice@EXAMPLE.test "), generic);
            assert.equal(messages.length, 3);
            assert.deepEqual((await reset(replaced)).data, bad.data);
            for (const value of ["short", "😀".repeat(19)]) assert.equal((await reset(current, value)).status, 400);
            assert.equal((await request("GET")).status, 200);

            const results = await Promise.all([reset(current), reset(current)]);
            assert.deepEqual(results.map(r => r.status).sort(), [200, 400]);
            assert.deepEqual((await reset(current)).data, bad.data);
            const user = (await client.query(
                "SELECT password_hash, token_version, reset_token_hash, reset_expires_at FROM users WHERE id = $1",
                [first.user.id])).rows[0];
            assert.equal(bcrypt.getRounds(user.password_hash), 12);
            assert.ok(await bcrypt.compare(password, user.password_hash));
            assert.equal(user.token_version, 1);
            assert.ok(user.reset_token_hash === null && user.reset_expires_at === null);
            assert.equal((await request("GET")).status, 401);
            assert.equal((await monthly("GET", "/reports/2024-02")).status, 401);
            assert.equal((await other("GET")).status, 200);
            const loginApi = await startApi(t, db);
            assert.equal((await loginApi.auth("login", alice)).status, 401);
            const login = await loginApi.auth("login", { email: alice.email, password });
            assert.equal(login.status, 200);
            assert.equal((await loginApi.expensesFor(login.data.token)("GET")).status, 200);
        });
    } finally {
        try {
            await client.query("ROLLBACK");
        } finally {
            client.release();
        }
    }
});

test("a transport failure does not reveal the account or log mail content", async t => {
    const logs = [];
    t.mock.method(console, "error", (...args) => logs.push(args));
    const db = { query: async () => ({ rowCount: 1, rows: [{ email: alice.email }] }) };
    const settings = { ...env, APP_ORIGIN: "https://app.example.test", SMTP_FROM: "help@example.test" };
    const api = await startApi(t, db, settings, async () => { throw new Error("sensitive mail detail"); });
    const result = await api.auth("forgot-password", { email: alice.email });
    assert.equal(result.status, 202);
    assert.ok(!JSON.stringify(result.data).includes("sensitive"));
    assert.equal((await api.auth("register", { email: alice.email })).status, 202);
    assert.deepEqual(logs, [["Password recovery delivery failed."], ["Verification delivery failed."]]);
});

test("the API grants no cross-origin access to file or other local clients", async t => {
    const { base } = await startApi(t, {});
    for (const origin of ["null", "http://localhost:5173", "http://127.0.0.1:8080"]) {
        const response = await fetch(base + "/expenses", { headers: { Origin: origin } });
        assert.equal(response.status, 401);
        assert.equal(response.headers.has("access-control-allow-origin"), false);
        const preflight = await fetch(base + "/auth/login", {
            method: "OPTIONS",
            headers: { Origin: origin, "Access-Control-Request-Method": "POST" }
        });
        assert.equal(preflight.headers.has("access-control-allow-origin"), false);
    }
});

test("auth endpoints share a per-IP limit and return JSON with a retry delay", async t => {
    const api = await startApi(t, { async query() { throw new Error("Unexpected query"); } });
    for (let i = 0; i < 15; i++) {
        assert.equal((await api.auth(i % 2 ? "register" : "login", {})).status, 400);
    }
    for (const action of ["register", "login", "forgot-password", "reset-password", "verify-email", "resend-verification"]) {
        const result = await api.auth(action, {});
        assert.equal(result.status, 429);
        assert.ok(result.data.error);
        assert.ok(Number(result.headers.get("retry-after")) > 0);
    }
});

test("fail closed on missing or weak keys and invalid token lifetimes", () => {
    for (const JWT_SECRET of [undefined, "", "short", " ".repeat(64), "x".repeat(64),
        randomBytes(16).toString("hex"), "0123456789abcdef".repeat(4)]) {
        assert.throws(() => createApp({}, { JWT_SECRET }), /JWT_SECRET/);
    }
    for (const JWT_EXPIRES_IN of ["", "0s", "-1h", "forever", "1.5"]) {
        assert.throws(() => createApp({}, { ...env, JWT_EXPIRES_IN }), /JWT_EXPIRES_IN/);
    }
});

test("unexpected database errors never expose internal details", async (t) => {
    const api = await startApi(t, {
        async query(sql) {
            if (sql.includes("FROM users WHERE id")) return { rowCount: 1 };
            throw new Error("private detail");
        }
    });
    const token = jwt.sign({ sub: "1", ver: 0 }, env.JWT_SECRET, { expiresIn: 60 });
    const result = await api.expensesFor(token)("GET");
    assert.equal(result.status, 500);
    assert.deepEqual(result.data, { error: "Internal server error" });
    const login = await api.auth("login", alice);
    assert.equal(login.status, 500);
    assert.deepEqual(login.data, result.data);
});
