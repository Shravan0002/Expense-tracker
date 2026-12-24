const fs = require("node:fs");
const path = require("node:path");
const pool = require("./db");

async function setup() {
    const sql = fs.readFileSync(path.join(__dirname, "schema.sql"), "utf8");
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        await client.query("SET LOCAL search_path TO public");
        await client.query("SET LOCAL lock_timeout = '5s'");
        await client.query(sql);
        await client.query("COMMIT");
        console.log("Database schema ready.");
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}

setup().catch(() => {
    console.error("Database setup failed. Check configuration, permissions and schema compatibility.");
    process.exitCode = 1;
}).finally(() => pool.end());
