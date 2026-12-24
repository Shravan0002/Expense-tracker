const path = require("node:path");
const { Pool } = require("pg");
const databaseConfig = require("./database-config");
if (process.env.RENDER !== "true") {
    require("dotenv").config({ path: path.join(__dirname, ".env"), quiet: true });
}

const pool = new Pool(databaseConfig(process.env));

pool.on("error", () => {
    console.error("Idle database connection failed.");
});

module.exports = pool;
