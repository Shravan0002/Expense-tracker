const nodemailer = require("nodemailer");
const { normalizeEmail } = require("./validation");

function smtpTransport(env) {
    const host = env.SMTP_HOST?.trim();
    const port = Number(env.SMTP_PORT ?? 465);
    const user = env.SMTP_USER;
    const pass = env.SMTP_PASSWORD;
    if (!host || !Number.isInteger(port) || port < 1 || port > 65535 ||
        !user?.trim() || !pass || user.includes("\0") || pass.includes("\0")) {
        throw new Error("Invalid SMTP settings.");
    }

    const transporter = nodemailer.createTransport({
        host, port, secure: true,
        auth: { user, pass },
        tls: { servername: host, minVersion: "TLSv1.2", rejectUnauthorized: true },
        connectionTimeout: 20000,
        greetingTimeout: 20000,
        socketTimeout: 20000,
        disableFileAccess: true,
        disableUrlAccess: true
    });
    return message => transporter.sendMail(message);
}

module.exports = function createMailer(env, transport) {
    const production = env.NODE_ENV === "production";
    if (!production && !transport && !env.SMTP_HOST && !env.SMTP_USER && !env.SMTP_PASSWORD && !env.SMTP_FROM) {
        return null;
    }
    let origin;
    try {
        origin = new URL(env.APP_ORIGIN);
    } catch {
        throw new Error("Invalid APP_ORIGIN.");
    }
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname);
    if (origin.origin !== env.APP_ORIGIN || origin.origin.length > 512 ||
        (origin.protocol !== "https:" && !(local && !production && origin.protocol === "http:"))) {
        throw new Error("Invalid APP_ORIGIN.");
    }
    const from = normalizeEmail(env.SMTP_FROM);
    if (!from) throw new Error("Invalid SMTP_FROM.");
    const send = transport ?? smtpTransport(env);
    return (to, token) => send({
        from, to,
        subject: "Reset your Expense Tracker password",
        text: [
            "Use this link within 15 minutes to reset your Expense Tracker password:",
            origin.origin + "/reset-password#token=" + token,
            "Only the latest link works. If you did not request this, ignore this email."
        ].join("\n\n")
    });
};
