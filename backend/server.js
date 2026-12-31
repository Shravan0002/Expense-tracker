const createApp = require("./app");
const startupError = require("./startup-error");

let pool;
let stage = "configuration";

async function start() {
    pool = require("./db");
    const render = process.env.RENDER === "true";
    const host = render ? "0.0.0.0" : "127.0.0.1";
    const port = Number(process.env.PORT ?? (render ? 10000 : 3000));
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error("Invalid port");
    }

    if (!["development", "production"].includes(process.env.NODE_ENV ?? "development")) {
        throw new Error("Invalid NODE_ENV");
    }
    const app = createApp(pool);
    if (process.env.NODE_ENV !== "production" && !process.env.SMTP_HOST) {
        console.warn("Development only: verification and recovery require SMTP configuration.");
    }
    // Validate the required columns without loading any application data.
    stage = "users";
    await pool.query("SELECT id, email, password_hash, token_version, reset_token_hash, reset_expires_at, email_verified_at FROM users LIMIT 0");
    stage = "email verification";
    await pool.query("SELECT email, user_id, token_hash, expires_at FROM email_verifications LIMIT 0");
    stage = "categories";
    await pool.query("SELECT id, name, user_id FROM custom_categories LIMIT 0");
    await pool.query("SELECT name FROM categories LIMIT 0");
    stage = "expenses";
    await pool.query("SELECT id, user_id, description, amount, category, custom_category, date FROM expenses WHERE false");
    stage = "budgets";
    await pool.query("SELECT user_id, month, amount, updated_at FROM budgets LIMIT 0");
    stage = "HTTP listener";
    app.listen(port, host, (error) => {
        if (error) {
            console.error("Cannot start HTTP server. Check PORT.");
            process.exitCode = 1;
            return pool.end();
        }
        console.log(`Expense Tracker listening on ${host}:${port}`);
    });
}

start().catch(error => {
    console.error(startupError(stage, error));
    process.exitCode = 1;
    return pool?.end();
});
