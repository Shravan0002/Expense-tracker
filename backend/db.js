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

const local = ["127.0.0.1", "localhost", "::1"].includes(process.env.DB_HOST);
const ssl = process.env.DB_SSL ?? (local ? "false" : "true");
if (!["true", "false"].includes(ssl) || (!local && ssl !== "true" && process.env.NODE_ENV === "production")) {
    throw new Error("Use DB_SSL=true for remote production databases.");
}

const pool = new Pool({
    ssl: ssl === "true" ? { rejectUnauthorized: true } : false,
    user: process.env.DB_USER,
    host: process.env.DB_HOST,
    database: process.env.DB_NAME,
    password: process.env.DB_PASSWORD,
    port,
    connectionTimeoutMillis: 5000
});

pool.on("error", () => {
    console.error("Idle database connection failed.");
});

module.exports = pool;
