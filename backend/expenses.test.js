const { test } = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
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

test("expense API with PostgreSQL", async (t) => {
    t.after(() => pool.end());
    assert.ok(["localhost", "127.0.0.1", "::1"].includes(pool.options.host) &&
        process.env.NODE_ENV !== "production", "Use a local development database for tests.");
    const client = await pool.connect();
    try {
        // Every query, including DELETE, uses this connection and a brand-new schema.
        await client.query("BEGIN");
        const schema = "test_" + randomUUID().replaceAll("-", "");
        await client.query(`CREATE SCHEMA ${schema}`);
        await client.query(`SET LOCAL search_path TO ${schema}`);
        assert.equal((await client.query("SELECT current_schema() AS name")).rows[0].name, schema);
        const sql = fs.readFileSync(path.join(__dirname, "schema.sql"), "utf8");
        await client.query(sql);
        // HTTP requests can overlap, but pg requires serial queries on the one
        // connection holding this uncommitted schema. Production uses a pool.
        let tail = Promise.resolve();
        const db = {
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

        await t.test("register normalizes email, stores a cost-12 hash and issues a one-hour token", async () => {
            const response = await api.auth("register", { ...alice, email: "  Alice@EXAMPLE.test " });
            first = checkSession(response, 201, alice.email);
            const result = await client.query("SELECT password_hash FROM users WHERE id = $1", [first.user.id]);
            const hash = result.rows[0].password_hash;
            assert.ok(hash !== alice.password);
            assert.equal(bcrypt.getRounds(hash), 12);
            assert.ok(await bcrypt.compare(alice.password, hash));
        });

        await t.test("concurrent equivalent signups create one account; 72 UTF-8 bytes are accepted", async () => {
            const responses = await Promise.all([
                api.auth("register", bob),
                api.auth("register", { ...bob, email: " BOB@example.test " })
            ]);
            assert.deepEqual(responses.map(r => r.status).sort(), [201, 409]);
            second = checkSession(responses.find(r => r.status === 201), 201, bob.email);
            assert.deepEqual(responses.find(r => r.status === 409).data, { error: "Email already registered." });
            assert.equal((await client.query("SELECT id FROM users WHERE email = $1", [bob.email])).rowCount, 1);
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

        await t.test("both auth routes reject invalid email, password and content type", async t => {
            for (const action of ["register", "login"]) {
                const validationApi = await startApi(t, client);
                for (const changes of [
                    { email: null }, { email: "a@@b.test" }, { email: "no-at" }, { email: "a@-b.test" },
                    { email: "a..b@example.test" }, { email: "a".repeat(65) + "@example.test" },
                    { email: "a@" + "a.".repeat(126) + "test" }, { password: null },
                    { password: "1234567" }, { password: "😀".repeat(7) },
                    { password: "a".repeat(73) }, { password: bob.password + "a" }
                ]) {
                    const result = await validationApi.auth(action, { ...alice, ...changes });
                    assert.equal(result.status, 400);
                    assert.ok(result.data.error);
                }
                assert.equal((await validationApi.send("POST", "/auth/" + action, "hello", undefined, "text/plain")).status, 415);
            }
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
    assert.ok(JSON.stringify(logs) === JSON.stringify([["Password recovery delivery failed."]]));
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
    for (const action of ["register", "login", "forgot-password", "reset-password"]) {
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
