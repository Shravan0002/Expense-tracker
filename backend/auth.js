const express = require("express");
const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");
const { rateLimit } = require("express-rate-limit");
const { isValidId, validateCredentials } = require("./validation");

const cost = 12;
const algorithm = "HS256";

function tokenSettings(env) {
    const secret = env.JWT_SECRET;
    // Require the documented 32-byte hex format and reject repeated sample patterns.
    if (typeof secret !== "string" || !/^[a-f0-9]{64}$/i.test(secret) || /^(.+)\1+$/i.test(secret)) {
        throw new Error("JWT_SECRET must be 32 random bytes encoded as hex.");
    }
    const duration = env.JWT_EXPIRES_IN ?? "1h";
    const match = /^([1-9]\d{0,8})([smhd]?)$/.exec(duration);
    if (!match) throw new Error("JWT_EXPIRES_IN must be a positive duration, e.g. 1h.");
    const seconds = { "": 1, s: 1, m: 60, h: 3600, d: 86400 };
    return { secret, expiresIn: Number(match[1]) * seconds[match[2]] };
}

function createAuth(db, env) {
    const { secret, expiresIn } = tokenSettings(env);
    const router = express.Router();
    const limit = rateLimit({
        windowMs: 15 * 60 * 1000,
        limit: 15,
        standardHeaders: "draft-7",
        legacyHeaders: false,
        message: { error: "Too many authentication attempts. Try again later." }
    });

    function issueSession(res, status, { id, email }) {
        const token = jwt.sign({}, secret, { algorithm, subject: String(id), expiresIn });
        res.set("Cache-Control", "no-store").status(status).json({ user: { id, email }, token });
    }

    router.post("/register", validateCredentials, async (req, res) => {
        const { email, password } = req.credentials;
        const hash = await bcrypt.hash(password, cost);
        // The unique index arbitrates simultaneous signups in one atomic statement.
        const result = await db.query(
            `INSERT INTO users (email, password_hash) VALUES ($1, $2)
             ON CONFLICT (email) DO NOTHING RETURNING id, email`, [email, hash]
        );
        if (!result.rowCount) return res.status(409).json({ error: "Email already registered." });
        issueSession(res, 201, result.rows[0]);
    });

    router.post("/login", validateCredentials, async (req, res) => {
        const { email, password } = req.credentials;
        const result = await db.query("SELECT id, email, password_hash FROM users WHERE email = $1", [email]);
        const user = result.rows[0];
        // Do comparable bcrypt work on a miss instead of returning immediately.
        if (!user) await bcrypt.hash(password, cost);
        if (!user || !await bcrypt.compare(password, user.password_hash)) {
            return res.status(401).json({ error: "Invalid email or password." });
        }
        issueSession(res, 200, user);
    });

    async function authenticate(req, res, next) {
        function unauthorized() {
            return res.set("WWW-Authenticate", "Bearer").status(401).json({ error: "Authentication required." });
        }

        const match = /^Bearer +([^\s]+)$/i.exec(req.get("Authorization") ?? "");
        if (!match) return unauthorized();
        let claims;
        try {
            claims = jwt.verify(match[1], secret, { algorithms: [algorithm] });
        } catch {
            return unauthorized();
        }
        // verify checks expiration when present; explicitly reject tokens with no exp.
        if (!Number.isSafeInteger(claims?.exp) || !isValidId(claims.sub)) return unauthorized();
        const userId = Number(claims.sub);
        const user = await db.query("SELECT 1 FROM users WHERE id = $1", [userId]);
        if (!user.rowCount) return unauthorized();
        req.userId = userId;
        next();
    }

    return { router, limit, authenticate };
}

module.exports = createAuth;
