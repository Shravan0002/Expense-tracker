const path = require("node:path");
const { Pool } = require("pg");
require("dotenv").config({ path: path.join(__dirname, ".env"), quiet: true });

for (const key of ["DB_HOST", "DB_NAME", "DB_USER", "DB_PASSWORD"]) {
    if (!process.env[key]?.trim()) {
        throw new Error(`Missing ${key}. Check backend/.env or the environment.`);
    }
}

const port = Number(process.env.DB_PORT ?? 5432);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("DB_PORT must be an integer from 1 to 65535.");
}

const pool = new Pool({
    user: process.env.DB_USER,
    host: process.env.DB_HOST,
    database: process.env.DB_NAME,
    password: process.env.DB_PASSWORD,
    port,
    connectionTimeoutMillis: 5000
});

pool.on("error", (error) => {
    console.error("Idle database connection failed:", error.code || "unknown error");
});

module.exports = pool;

