const pool = require("./db");
const createApp = require("./app");

async function start() {
    const port = Number(process.env.PORT ?? 3000);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error("Invalid port");
    }

    const app = createApp(pool);
    // Validate the required columns without loading any application data.
    await pool.query("SELECT id, email, password_hash FROM users LIMIT 0");
    await pool.query("SELECT id, user_id, description, amount, category, date FROM expenses WHERE false");
    app.listen(port, "127.0.0.1", (error) => {
        if (error) {
            console.error("Cannot start HTTP server:", error.code);
            process.exitCode = 1;
            return pool.end();
        }
        console.log(`Expense Tracker running at http://localhost:${port}`);
    });
}

start().catch((error) => {
    console.error("Startup failed. Check JWT_SECRET, JWT_EXPIRES_IN, PORT, database configuration and npm run db:setup.", error.code || "");
    process.exitCode = 1;
    return pool.end();
});
