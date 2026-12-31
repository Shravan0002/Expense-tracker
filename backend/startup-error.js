// Log only fixed hints and the startup step chosen by the server. Driver
// messages, connection strings, stack traces and provider details stay private.
module.exports = function startupError(stage, error) {
    const prefix = `Startup failed (${stage}): `;
    if (stage === "configuration") {
        if (error.code === "ENOENT" || error.code === "EACCES") {
            return prefix + "check the React production build.";
        }
        if (error.message === "Invalid mail sender.") return prefix + "check BREVO_SENDER_EMAIL or SMTP_FROM.";
        if (error.message === "Invalid port") return prefix + "check PORT.";
        for (const name of ["DATABASE_URL", "NODE_ENV", "JWT_SECRET", "JWT_EXPIRES_IN",
            "BREVO_API_KEY", "APP_ORIGIN", "TRUST_PROXY", "SMTP"]) {
            if (error.message?.includes(name)) return prefix + `check ${name}.`;
        }
        return prefix + "check environment settings.";
    }
    if (stage === "HTTP listener") return prefix + "check PORT.";
    switch (error.code) {
        case "ENOTFOUND": return prefix + "database hostname not found. Check the database URL and DNS.";
        case "EAI_AGAIN": return prefix + "temporary database DNS failure.";
        case "28P01": case "28000": return prefix + "database authentication failed. Check the role and password.";
        case "3D000": return prefix + "database not found. Check the selected database.";
        case "42P01": case "42703": return prefix + "missing table or column. Check the target schema and migrations.";
        case "42501": return prefix + "database role lacks access. Check schema and table grants.";
        case "ERR_TLS_CERT_ALTNAME_INVALID": case "UNABLE_TO_VERIFY_LEAF_SIGNATURE":
            return prefix + "database TLS verification failed. Check the endpoint and certificate chain.";
        default: return prefix + "check database connectivity and schema.";
    }
};
