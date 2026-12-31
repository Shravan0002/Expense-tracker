const { timingSafeEqual } = require("node:crypto");

// Read once at startup. Unknown or incomplete settings must never open the app.
module.exports = function maintenance(env) {
    const mode = env.MAINTENANCE_MODE;
    const key = env.MAINTENANCE_KEY;
    const open = (mode === undefined || mode === "off") && key === undefined;
    const canVerify = mode === "verify" && typeof key === "string" &&
        /^[a-f0-9]{64}$/.test(key) && !/^(.+)\1+$/.test(key) &&
        key !== env.JWT_SECRET && key !== env.BREVO_API_KEY;
    const expected = canVerify ? Buffer.from(key) : null;

    return function guard(req, res, next) {
        // The server listens only after its normal startup probes succeed.
        if ((req.method === "GET" || req.method === "HEAD") && req.originalUrl === "/healthz") {
            return res.type("text/plain").end("ok");
        }
        if (open) return next();

        // No IP, query, cookie or Bearer exceptions. Duplicate headers are not valid.
        const supplied = req.headersDistinct["x-maintenance-key"];
        if (expected && supplied?.length === 1 && /^[a-f0-9]{64}$/.test(supplied[0]) &&
            timingSafeEqual(expected, Buffer.from(supplied[0]))) {
            res.locals.maintenanceOperator = true;
            return next(); // Normal authentication and ownership checks still apply.
        }
        res.set("Retry-After", "60").status(503).json({ error: "Maintenance in progress. Please try again later." });
    };
};
