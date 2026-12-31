const { test } = require("node:test");
const assert = require("node:assert/strict");
const startupError = require("./startup-error");

test("startup identifies the failing database check without printing driver details", () => {
    for (const [code, hint] of [
        ["ENOTFOUND", /hostname not found/], ["28P01", /authentication failed/],
        ["42501", /lacks access/], ["42P01", /missing table/], ["42703", /column/],
        ["ERR_TLS_CERT_ALTNAME_INVALID", /TLS verification/], ["private-code", /connectivity/]
    ]) {
        const error = Object.assign(new Error("private-message"), { code, detail: "private-detail" });
        const message = startupError("users", error);
        assert.match(message, /Startup failed \(users\)/);
        assert.match(message, hint);
        assert.doesNotMatch(message, /private/);
    }
});

test("configuration errors report only known setting names or a fixed fallback", () => {
    for (const key of ["JWT_SECRET", "DATABASE_URL", "BREVO_API_KEY", "APP_ORIGIN"]) {
        const error = new Error(`Invalid ${key}: private-value`);
        assert.equal(startupError("configuration", error), `Startup failed (configuration): check ${key}.`);
    }
    assert.match(startupError("configuration", new Error("Invalid mail sender.")), /BREVO_SENDER_EMAIL/);
    assert.match(startupError("configuration", { code: "ENOENT" }), /React production build/);
    assert.equal(startupError("configuration", new Error("private-value")),
        "Startup failed (configuration): check environment settings.");
});
