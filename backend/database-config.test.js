const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const { Client } = require("pg");
const databaseConfig = require("./database-config");

const render = { RENDER: "true", NODE_ENV: "production" };

test("Neon direct and pooled URLs give pg verified TLS, even with conflicting local settings", () => {
    for (const suffix of ["", "-pooler"]) {
        const host = "ep-test" + suffix + ".example.neon.tech";
        const pass = randomBytes(12).toString("hex") + "@:/";
        const url = new URL("postgresql://" + host + "/test%2Ddb?sslmode=require&channel_binding=require");
        url.username = "test-role";
        url.password = pass;
        const client = new Client(databaseConfig({ ...render, DATABASE_URL: url.href, DB_SSL: "false" }));
        assert.equal(client.host, host);
        assert.equal(client.database, "test-db");
        assert.equal(client.user, "test-role");
        assert.ok(client.password === pass);
        assert.equal(client.ssl.rejectUnauthorized, true);
        assert.equal(client.ssl.servername, host);
        assert.equal(client.enableChannelBinding, true);
    }
});

test("Render requires production and a usable TLS URL; errors do not echo its contents", () => {
    const url = "postgresql://fixture:private@example.test/app";
    assert.throws(() => databaseConfig(render), /DATABASE_URL/);
    assert.throws(() => databaseConfig({ RENDER: "true", DATABASE_URL: url }), /production/);
    for (const DATABASE_URL of ["private", "https://example.test", "postgres://example.test",
        url + "?sslmode=disable", url + "?sslmode=no-verify", url + "%ZZ"]) {
        assert.throws(() => databaseConfig({ ...render, DATABASE_URL }), error =>
            error.message.includes("DATABASE_URL") && !error.message.includes("private"));
    }
});
