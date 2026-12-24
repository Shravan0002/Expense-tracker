const express = require("express");
const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");
const { rateLimit } = require("express-rate-limit");
const { createHash, randomBytes } = require("node:crypto");
const { isValidId, validateEmail, validatePassword } = require("./validation");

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

function digest(token) {
    return createHash("sha256").update(token).digest("hex");
}

function createAuth(db, env, sendResetEmail) {
    const { secret, expiresIn } = tokenSettings(env);
    const router = express.Router();
    const limit = rateLimit({
        windowMs: 15 * 60 * 1000,
        limit: 15,
        standardHeaders: "draft-7",
        legacyHeaders: false,
        message: { error: "Too many authentication attempts. Try again later." }
    });

    function issueSession(res, status, { id, email, token_version }) {
        const token = jwt.sign({ ver: token_version }, secret, { algorithm, subject: String(id), expiresIn });
        res.set("Cache-Control", "no-store").status(status).json({ user: { id, email }, token });
    }

    router.post("/register", validateEmail, validatePassword, async (req, res) => {
        const { email, password } = req.credentials;
        const hash = await bcrypt.hash(password, cost);
        // The unique index arbitrates simultaneous signups in one atomic statement.
        const result = await db.query(
            `INSERT INTO users (email, password_hash) VALUES ($1, $2)
             ON CONFLICT (email) DO NOTHING RETURNING id, email, token_version`, [email, hash]
        );
        if (!result.rowCount) return res.status(409).json({ error: "Email already registered." });
        issueSession(res, 201, result.rows[0]);
    });

    router.post("/login", validateEmail, validatePassword, async (req, res) => {
        const { email, password } = req.credentials;
        const result = await db.query("SELECT id, email, password_hash, token_version FROM users WHERE email = $1", [email]);
        const user = result.rows[0];
        // Do comparable bcrypt work on a miss instead of returning immediately.
        if (!user) await bcrypt.hash(password, cost);
        if (!user || !await bcrypt.compare(password, user.password_hash)) {
            return res.status(401).json({ error: "Invalid email or password." });
        }
        issueSession(res, 200, user);
    });

    const accepted = { message: "If an account exists, a reset link will be sent. It expires in 15 minutes." };
    const mailboxLimit = rateLimit({
        windowMs: 15 * 60 * 1000,
        limit: 3,
        keyGenerator: req => req.email,
        standardHeaders: false,
        legacyHeaders: false,
        // Don't reveal whether anyone else has requested mail for this address.
        handler: (req, res) => res.status(202).json(accepted)
    });
    router.post("/forgot-password", validateEmail, mailboxLimit, async (req, res) => {
        // Finish the same response before any account-dependent work, including SMTP.
        res.status(202).json(accepted);
        if (!sendResetEmail) return;
        try {
            const token = randomBytes(32).toString("hex");
            const result = await db.query(
                `UPDATE users SET reset_token_hash = $1,
                    reset_expires_at = clock_timestamp() + interval '15 minutes'
                 WHERE email = $2 RETURNING email`, [digest(token), req.email]
            );
            if (result.rowCount) await sendResetEmail(result.rows[0].email, token);
        } catch {
            // Never pass transport errors (which can include mail content) to logs.
            console.error("Password recovery delivery failed.");
        }
    });

    router.post("/reset-password", validatePassword, async (req, res) => {
        const { token } = req.body;
        const invalid = () => res.status(400).json({ error: "Invalid or expired reset link. Request a new link." });
        if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) return invalid();
        const hash = await bcrypt.hash(req.credentials.password, cost);
        // PostgreSQL rechecks the predicate on a competing update. Only one can win.
        const result = await db.query(
            `UPDATE users SET password_hash = $1, token_version = token_version + 1,
                reset_token_hash = NULL, reset_expires_at = NULL
             WHERE reset_token_hash = $2 AND reset_expires_at > clock_timestamp()`, [hash, digest(token)]
        );
        if (!result.rowCount) return invalid();
        res.json({ message: "Password updated. Sign in with your new password." });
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
        if (!Number.isInteger(claims.ver) || claims.ver < 0 || claims.ver > 2147483647) return unauthorized();
        const user = await db.query("SELECT 1 FROM users WHERE id = $1 AND token_version = $2", [userId, claims.ver]);
        if (!user.rowCount) return unauthorized();
        req.userId = userId;
        next();
    }

    return { router, limit, authenticate };
}

module.exports = createAuth;
