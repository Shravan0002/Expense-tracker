const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const nodemailer = require("nodemailer");
const createMailer = require("./mailer");

const env = {
    NODE_ENV: "development", APP_ORIGIN: "https://app.example.test", SMTP_HOST: "mail.example.test",
    SMTP_USER: "fixture", SMTP_PASSWORD: randomBytes(16).toString("hex"), SMTP_FROM: "help@example.test"
};

test("local mail requires a canonical origin and complete SMTP configuration", () => {
    for (const APP_ORIGIN of [undefined, "http://remote.example.test", "https://example.test/path", "https://example.test?x",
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

const production = {
    NODE_ENV: "production", RENDER: "true", RENDER_EXTERNAL_URL: "https://demo.onrender.com",
    BREVO_API_KEY: randomBytes(24).toString("hex"), BREVO_SENDER_EMAIL: "sender@example.test"
};

test("production fails closed on missing Brevo settings, even with SMTP credentials", () => {
    for (const key of ["BREVO_API_KEY", "BREVO_SENDER_EMAIL", "RENDER_EXTERNAL_URL"]) {
        assert.throws(() => createMailer({ ...env, ...production, APP_ORIGIN: undefined, [key]: "" }));
    }
    for (const APP_ORIGIN of ["http://localhost", "https://demo.example.test/path", "https://user@example.test"]) {
        assert.throws(() => createMailer({ ...production, APP_ORIGIN }), /APP_ORIGIN/);
    }
    assert.throws(() => createMailer({ ...production, BREVO_API_KEY: "bad\nkey" }), /BREVO_API_KEY/);
    assert.throws(() => createMailer({ ...production, BREVO_SENDER_EMAIL: "bad" }), /sender/);
});

test("Brevo sends a single plain-text reset link via HTTPS and rejects provider errors", async t => {
    const token = randomBytes(32).toString("hex");
    const to = "recipient@example.test";
    const fetchMock = t.mock.method(global, "fetch", async (url, options) => {
        assert.equal(url, "https://api.brevo.com/v3/smtp/email");
        assert.equal(options.method, "POST");
        assert.equal(options.redirect, "error");
        assert.ok(options.signal instanceof AbortSignal);
        assert.ok(options.headers["api-key"] === production.BREVO_API_KEY);
        assert.equal(options.headers["Content-Type"], "application/json");
        const mail = JSON.parse(options.body);
        assert.deepEqual(mail.to, [{ email: to }]);
        assert.equal(mail.sender.email, production.BREVO_SENDER_EMAIL);
        assert.equal(mail.subject, "Reset your Expense Tracker password");
        assert.ok(mail.textContent.includes(production.RENDER_EXTERNAL_URL + "/reset-password#token=" + token));
        assert.ok(!options.body.includes(production.BREVO_API_KEY));
        return Response.json({ messageId: "fixture" }, { status: 201 });
    });
    const send = createMailer(production);
    await send(to, token);
    assert.equal(fetchMock.mock.callCount(), 1);
    fetchMock.mock.mockImplementation(async () => new Response("private provider detail", { status: 401 }));
    await assert.rejects(send(to, token), { message: "Brevo delivery failed." });
});

test("an explicit custom production origin overrides the Render default", async () => {
    const APP_ORIGIN = "https://expenses.example.test";
    const send = createMailer({ ...production, APP_ORIGIN }, mail => {
        assert.ok(mail.text.includes(APP_ORIGIN + "/reset-password#token="));
    });
    await send("recipient@example.test", randomBytes(32).toString("hex"));
});

test("both verification templates use only the trusted origin and a fragment, never URL parameters", async () => {
    for (const purpose of ["new", "existing"]) {
        const token = randomBytes(32).toString("hex");
        const send = createMailer(production, mail => {
            assert.match(mail.subject, /Verify.*Expense Tracker/);
            assert.ok(mail.text.includes("30 minutes") && mail.text.includes("ignore"));
            const link = new URL(mail.text.split("\n\n")[1]);
            assert.ok(link.origin === production.RENDER_EXTERNAL_URL && !link.search && link.pathname === "/verify-email");
            assert.ok(link.hash === "#token=" + token + (purpose === "existing" ? "&existing=1" : ""));
        });
        await send("recipient@example.test", token, purpose);
    }
});
