// Parse the standard Neon URL into explicit pg fields. Passing the raw URL to pg
// would allow sslmode/sslrootcert parameters to replace our TLS configuration.
function urlConfig(value) {
    try {
        const url = new URL(value);
        const mode = url.searchParams.get("sslmode");
        if (!["postgres:", "postgresql:"].includes(url.protocol) || !url.hostname ||
            !url.username || !url.password || !/^\/[^/]+$/.test(url.pathname) || url.hash ||
            (mode !== null && !["require", "verify-full"].includes(mode)) ||
            (url.port && Number(url.port) < 1)) throw new Error();
        return {
            host: url.hostname,
            port: Number(url.port || 5432),
            user: decodeURIComponent(url.username),
            password: decodeURIComponent(url.password),
            database: decodeURIComponent(url.pathname.slice(1)),
            ssl: { rejectUnauthorized: true, minVersion: "TLSv1.2", servername: url.hostname },
            enableChannelBinding: true,
            connectionTimeoutMillis: 15000
        };
    } catch {
        // URL parser errors can include the complete input.
        throw new Error("Invalid DATABASE_URL. Use a PostgreSQL URL with verified TLS.");
    }
}

module.exports = function databaseConfig(env) {
    if (env.RENDER === "true" && (env.NODE_ENV !== "production" || !env.DATABASE_URL)) {
        throw new Error("Render requires NODE_ENV=production and DATABASE_URL.");
    }
    if (env.DATABASE_URL) return urlConfig(env.DATABASE_URL);

    for (const key of ["DB_HOST", "DB_NAME", "DB_USER", "DB_PASSWORD"]) {
        if (!env[key]?.trim()) throw new Error(`Missing ${key}. Check backend/.env or the environment.`);
    }
    const port = Number(env.DB_PORT ?? 5432);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error("DB_PORT must be an integer from 1 to 65535.");
    }
    const local = ["127.0.0.1", "localhost", "::1"].includes(env.DB_HOST);
    const ssl = env.DB_SSL ?? (local ? "false" : "true");
    if (!["true", "false"].includes(ssl) || (!local && ssl !== "true" && env.NODE_ENV === "production")) {
        throw new Error("Use DB_SSL=true for remote production databases.");
    }
    return {
        ssl: ssl === "true" ? { rejectUnauthorized: true } : false,
        user: env.DB_USER, host: env.DB_HOST, database: env.DB_NAME, password: env.DB_PASSWORD,
        port, connectionTimeoutMillis: 5000
    };
};
