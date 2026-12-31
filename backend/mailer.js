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

function brevoTransport(env) {
    const key = env.BREVO_API_KEY;
    if (!key || !/^[!-~]+$/.test(key)) throw new Error("Invalid BREVO_API_KEY.");

    return async ({ from, to, subject, text }) => {
        const response = await fetch("https://api.brevo.com/v3/smtp/email", {
            method: "POST",
            redirect: "error",
            signal: AbortSignal.timeout(10000),
            headers: { "api-key": key, "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({
                sender: { email: from, name: "Expense Tracker" },
                to: [{ email: to }], subject, textContent: text
            })
        });
        // Don't log or propagate provider content, which can contain private details.
        await response.body?.cancel();
        if (!response.ok) throw new Error("Brevo delivery failed.");
    };
}

module.exports = function createMailer(env, transport) {
    const production = env.NODE_ENV === "production";
    if (!production && !transport && !env.SMTP_HOST && !env.SMTP_USER && !env.SMTP_PASSWORD && !env.SMTP_FROM) {
        return null;
    }
    const base = env.APP_ORIGIN || (production && env.RENDER === "true" && env.RENDER_EXTERNAL_URL);
    let origin;
    try {
        origin = new URL(base);
    } catch {
        throw new Error("Invalid APP_ORIGIN.");
    }
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname);
    if (origin.origin !== base || origin.origin.length > 512 ||
        (origin.protocol !== "https:" && !(local && !production && origin.protocol === "http:"))) {
        throw new Error("Invalid APP_ORIGIN.");
    }
    const from = normalizeEmail(production ? env.BREVO_SENDER_EMAIL : env.SMTP_FROM);
    if (!from) throw new Error("Invalid mail sender.");
    const send = transport ?? (production ? brevoTransport(env) : smtpTransport(env));
    return (to, token, purpose = "reset") => {
        if (purpose === "reset") return send({
            from, to,
            subject: "Reset your Expense Tracker password",
            text: [
                "Use this link within 15 minutes to reset your Expense Tracker password:",
                origin.origin + "/reset-password#token=" + token,
                "Only the latest link works. If you did not request this, ignore this email."
            ].join("\n\n")
        });
        const existing = purpose === "existing";
        return send({
            from, to,
            subject: "Verify your email for Expense Tracker",
            text: [
                existing ? "To keep using your Expense Tracker account, confirm your current password and choose a new one."
                    : "Welcome to Expense Tracker. Verify your email and choose your own password to finish registration.",
                origin.origin + "/verify-email#token=" + token + (existing ? "&existing=1" : ""),
                "This link expires in 30 minutes. Only the latest link works.",
                "If you did not request registration or verification, ignore this email. Never share this link."
            ].join("\n\n")
        });
    };
};
