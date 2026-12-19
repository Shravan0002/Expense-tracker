const { test } = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const createApp = require("./app");
const pool = require("./db");

const expense = { description: "Lunch", amount: 12.5, category: "Food", date: "2024-02-29" };

async function startApi(t, db) {
    const server = createApp(db).listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(() => new Promise((resolve) => server.close(resolve)));
    const base = `http://127.0.0.1:${server.address().port}/api/expenses`;
    return async function request(method, suffix = "", body, type = "application/json") {
        const response = await fetch(base + suffix, {
            method,
            headers: { "Content-Type": type },
            body: typeof body === "string" ? body : JSON.stringify(body)
        });
        return { status: response.status, headers: response.headers, data: await response.json() };
    };
}

test("expense API with PostgreSQL", async (t) => {
    t.after(() => pool.end());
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
        const request = await startApi(t, client);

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
            assert.equal((await client.query("SELECT user_id FROM expenses")).rows[0].user_id, null);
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
                assert.equal(result.status, 400, JSON.stringify(changes));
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
    } finally {
        try {
            await client.query("ROLLBACK");
        } finally {
            client.release();
        }
    }
});

test("unexpected database errors never expose internal details", async (t) => {
    const request = await startApi(t, { async query() { throw new Error("private detail"); } });
    const response = await request("GET");
    assert.equal(response.status, 500);
    assert.deepEqual(response.data, { error: "Internal server error" });
});
