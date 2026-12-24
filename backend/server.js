const pool = require("./db");
const createApp = require("./app");

async function start() {
    const port = Number(process.env.PORT ?? 3000);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error("Invalid port");
    }

    if (!["development", "production"].includes(process.env.NODE_ENV ?? "development")) {
        throw new Error("Invalid NODE_ENV");
    }
    const app = createApp(pool);
    if (!process.env.SMTP_HOST) console.warn("Development only: recovery mail is disabled until SMTP is configured.");
    // Validate the required columns without loading any application data.
    await pool.query("SELECT id, email, password_hash, token_version, reset_token_hash, reset_expires_at FROM users LIMIT 0");
    await pool.query("SELECT id, user_id, description, amount, category, date FROM expenses WHERE false");
    await pool.query("SELECT user_id, month, amount, updated_at FROM budgets LIMIT 0");
    app.listen(port, "127.0.0.1", (error) => {
        if (error) {
            console.error("Cannot start HTTP server. Check PORT.");
            process.exitCode = 1;
            return pool.end();
        }
        console.log(`Expense Tracker running at http://localhost:${port}`);
    });
}

start().catch(() => {
    console.error("Startup failed. Check environment, database schema, SMTP settings and React production build.");
    process.exitCode = 1;
    return pool.end();
});
