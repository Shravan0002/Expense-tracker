const express = require("express");
const bcrypt = require("bcrypt");
const { Pool } = require("pg");
const jwt = require("jsonwebtoken");
const { rateLimit } = require("express-rate-limit");
const { createHash, randomBytes } = require("node:crypto");
const { isValidId, validateEmail, validatePassword, validPassword } = require("./validation");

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

// Serialize challenge issuance and consumption for one normalized mailbox, even
// before a users row exists. A separate statement after the lock is essential:
// READ COMMITTED then sees the winner's commit instead of a pre-wait snapshot.
async function verificationWrite(db, email, sql, values) {
    const pooled = db instanceof Pool;
    const client = pooled ? await db.connect() : db;
    // Injected clients may already belong to a caller-managed test transaction.
    const ownTransaction = pooled || client.getTransactionStatus?.() !== "T";
    let discard = false;
    try {
        if (ownTransaction) await client.query("BEGIN ISOLATION LEVEL READ COMMITTED");
        await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [email]);
        const result = await client.query(sql, values);
        if (ownTransaction) await client.query("COMMIT");
        return result;
    } catch (error) {
        if (ownTransaction) {
            try {
                await client.query("ROLLBACK");
            } catch {
                discard = true;
            }
        }
        throw error;
    } finally {
        if (pooled) client.release(discard);
    }
}

function createAuth(db, env, sendMail) {
    const { secret, expiresIn } = tokenSettings(env);
    const router = express.Router();
    const limit = rateLimit({
        windowMs: 15 * 60 * 1000,
        limit: 15,
        standardHeaders: "draft-7",
        legacyHeaders: false,
        message: { error: "Too many authentication attempts. Try again later." }
    });

    function issueSession(res, { id, email, token_version }) {
        const token = jwt.sign({ ver: token_version }, secret, { algorithm, subject: String(id), expiresIn });
        res.set("Cache-Control", "no-store").json({ user: { id, email }, token });
    }

    const pending = { message: "If verification is needed, check your inbox for a link valid for 30 minutes." };
    function emailLimit(limit, message) {
        return rateLimit({
            windowMs: 15 * 60 * 1000, limit,
            keyGenerator: req => req.email,
            standardHeaders: false, legacyHeaders: false,
            // Suppressed mail must look exactly like a successful request.
            ...(message && { handler: (req, res) => res.status(202).json(message) }),
            message: { error: "Too many attempts. Try again later." }
        });
    }
    const verificationLimit = emailLimit(3, pending);

    async function requestVerification(req, res) {
        // Only the inbox holder sets credentials, during verification.
        res.status(202).json(pending);
        if (!sendMail) return;
        const resend = req.route.path === "/resend-verification";
        const token = randomBytes(32).toString("hex");
        try {
            const result = await verificationWrite(db, req.email,
                `INSERT INTO email_verifications (email, user_id, token_hash, expires_at)
                 SELECT $1, u.id, $2, clock_timestamp() + interval '30 minutes'
                 FROM (SELECT 1) seed LEFT JOIN users u ON u.email = $1
                 WHERE u.email_verified_at IS NULL AND
                       (NOT $3 OR u.id IS NOT NULL OR EXISTS (SELECT FROM email_verifications WHERE email = $1))
                 ON CONFLICT (email) DO UPDATE SET user_id = excluded.user_id,
                     token_hash = excluded.token_hash, expires_at = excluded.expires_at
                 WHERE $3 OR email_verifications.expires_at <= clock_timestamp()
                 RETURNING user_id`, [req.email, digest(token), resend]
            );
            if (result.rowCount) await sendMail(req.email, token, result.rows[0].user_id ? "existing" : "new");
        } catch {
            console.error("Verification delivery failed.");
        }
    }

    router.post("/register", validateEmail, verificationLimit, requestVerification);
    router.post("/resend-verification", validateEmail, verificationLimit, requestVerification);

    function invalidLink(res) {
        return res.status(400).json({ error: "Invalid, expired or already used verification link. Request a new link." });
    }

    async function findVerification(req, res, next) {
        const { token } = req.body;
        if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) return invalidLink(res);
        req.tokenHash = digest(token);
        const result = await db.query(
            `SELECT v.email, v.user_id, u.password_hash FROM email_verifications v
             LEFT JOIN users u ON u.id = v.user_id AND u.email = v.email AND u.email_verified_at IS NULL
             WHERE v.token_hash = $1 AND v.expires_at > clock_timestamp()`, [req.tokenHash]
        );
        req.verification = result.rows[0];
        if (!req.verification) return invalidLink(res);
        req.email = req.verification.email;
        next();
    }

    router.post("/verify-email", validatePassword, findVerification, emailLimit(8), async (req, res) => {
        const { user_id, password_hash } = req.verification;
        const { currentPassword, password } = req.body;
        // A recycled mailbox alone must never unlock somebody else's financial history.
        if (user_id) {
            if (!password_hash || !validPassword(currentPassword) || !await bcrypt.compare(currentPassword, password_hash)) {
                return res.status(400).json({ error: "Enter the current account password to verify this address." });
            }
            if (await bcrypt.compare(password, password_hash)) {
                return res.status(400).json({ error: "Choose a different new password." });
            }
        }
        const hash = await bcrypt.hash(password, cost);
        // Recheck the digest and deadline AFTER bcrypt. The one-time challenge and
        // account mutation share one statement; a competing consumer gets no row.
        const result = user_id ? await verificationWrite(db, req.email,
            `WITH proof AS (
                 DELETE FROM email_verifications WHERE token_hash = $1 AND expires_at > clock_timestamp()
                    AND user_id = $3 RETURNING email, user_id
             )
             UPDATE users u SET email_verified_at = clock_timestamp(), password_hash = $2,
                    token_version = token_version + 1, reset_token_hash = NULL, reset_expires_at = NULL
             FROM proof WHERE u.id = proof.user_id AND u.email = proof.email
                    AND u.password_hash = $4 AND u.email_verified_at IS NULL`,
            [req.tokenHash, hash, user_id, password_hash]
        ) : await verificationWrite(db, req.email,
            `WITH proof AS (
                 DELETE FROM email_verifications WHERE token_hash = $1 AND expires_at > clock_timestamp()
                    AND user_id IS NULL RETURNING email
             )
             INSERT INTO users (email, password_hash, email_verified_at)
             SELECT email, $2, clock_timestamp() FROM proof ON CONFLICT (email) DO NOTHING`,
            [req.tokenHash, hash]
        );
        if (!result.rowCount) return invalidLink(res);
        res.json({ message: "Email verified. Sign in with the password you just set." });
    });

    router.post("/login", validateEmail, validatePassword, emailLimit(10), async (req, res) => {
        const { email, password } = req.credentials;
        const result = await db.query("SELECT id, email, password_hash, token_version, email_verified_at FROM users WHERE email = $1", [email]);
        const user = result.rows[0];
        // Do comparable bcrypt work on a miss instead of returning immediately.
        if (!user) await bcrypt.hash(password, cost);
        if (!user || !await bcrypt.compare(password, user.password_hash)) {
            return res.status(401).json({ error: "Invalid email or password." });
        }
        if (!user.email_verified_at) {
            return res.status(403).json({ error: "Verify your email before signing in." });
        }
        issueSession(res, user);
    });

    const accepted = { message: "If an account exists, a reset link will be sent. It expires in 15 minutes." };
    const mailboxLimit = emailLimit(3, accepted);
    router.post("/forgot-password", validateEmail, mailboxLimit, async (req, res) => {
        // Finish the same response before any account-dependent work, including SMTP.
        res.status(202).json(accepted);
        if (!sendMail) return;
        try {
            const token = randomBytes(32).toString("hex");
            const result = await db.query(
                `UPDATE users SET reset_token_hash = $1,
                    reset_expires_at = clock_timestamp() + interval '15 minutes'
                 WHERE email = $2 AND email_verified_at IS NOT NULL RETURNING email`, [digest(token), req.email]
            );
            if (result.rowCount) await sendMail(result.rows[0].email, token);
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
             WHERE email_verified_at IS NOT NULL AND reset_token_hash = $2 AND reset_expires_at > clock_timestamp()`, [hash, digest(token)]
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
        const user = await db.query("SELECT 1 FROM users WHERE id = $1 AND token_version = $2 AND email_verified_at IS NOT NULL", [userId, claims.ver]);
        if (!user.rowCount) return unauthorized();
        req.userId = userId;
        next();
    }

    return { router, limit, authenticate };
}

module.exports = createAuth;
