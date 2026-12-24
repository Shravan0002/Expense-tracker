const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const nodemailer = require("nodemailer");
const createMailer = require("./mailer");

const env = {
    NODE_ENV: "production", APP_ORIGIN: "https://app.example.test", SMTP_HOST: "mail.example.test",
    SMTP_USER: "fixture", SMTP_PASSWORD: randomBytes(16).toString("hex"), SMTP_FROM: "help@example.test"
};

test("production requires a canonical HTTPS origin and complete SMTP configuration", () => {
    for (const APP_ORIGIN of [undefined, "http://localhost", "https://example.test/path", "https://example.test?x",
        "https://example.test#bad", "https://user@example.test"]) {
        assert.throws(() => createMailer({ ...env, APP_ORIGIN }));
    }
    for (const key of ["SMTP_HOST", "SMTP_USER", "SMTP_PASSWORD", "SMTP_FROM"]) {
        assert.throws(() => createMailer({ ...env, [key]: "" }));
    }
    assert.throws(() => createMailer({ ...env, SMTP_PORT: "65536" }));
    assert.throws(() => createMailer({ ...env, SMTP_FROM: "a@example.test\r\nBcc: b@example.test" }));
    assert.equal(createMailer({}), null);
});

test("Nodemailer uses verified implicit TLS and passes delivery failures to the caller", async t => {
    const token = randomBytes(32).toString("hex");
    const sendMail = t.mock.fn(async message => {
        assert.equal(message.from, env.SMTP_FROM);
        assert.equal(message.to, "user@example.test");
        assert.ok(message.text.includes(env.APP_ORIGIN + "/reset-password#token=" + token));
    });
    t.mock.method(nodemailer, "createTransport", options => {
        assert.equal(options.host, env.SMTP_HOST);
        assert.equal(options.port, 465);
        assert.equal(options.secure, true);
        assert.equal(options.tls.rejectUnauthorized, true);
        assert.equal(options.tls.minVersion, "TLSv1.2");
        assert.equal(options.tls.servername, env.SMTP_HOST);
        assert.ok(options.auth.user === env.SMTP_USER && options.auth.pass === env.SMTP_PASSWORD);
        assert.ok(options.disableFileAccess && options.disableUrlAccess);
        return { sendMail };
    });
    const send = createMailer(env);
    await send("user@example.test", token);
    assert.equal(sendMail.mock.callCount(), 1);
    sendMail.mock.mockImplementation(async () => { throw new Error("SMTP rejected"); });
    await assert.rejects(send("user@example.test", token), /SMTP rejected/);
});
