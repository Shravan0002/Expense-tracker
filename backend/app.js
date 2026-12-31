const fs = require("node:fs");
const path = require("node:path");
const createMailer = require("./mailer");
const express = require("express");
const maintenance = require("./maintenance");
const createAuth = require("./auth");
const { validateId, validateExpense, validMonth } = require("./validation");
const categoryRoutes = require("./categories");
const monthlyRoutes = require("./monthly");

// Return a calendar date rather than converting local midnight to a UTC timestamp.
const fields = "id, description, amount, coalesce(custom_category, category) AS category, to_char(date, 'YYYY-MM-DD') AS date";

function createApp(db, env = process.env, transport) {
    const app = express();
    const production = env.NODE_ENV === "production";
    const auth = createAuth(db, env, createMailer(env, transport));
    app.disable("x-powered-by");

    if (env.TRUST_PROXY && env.TRUST_PROXY !== "loopback") throw new Error("Invalid TRUST_PROXY.");
    // Trust only the nearest forwarded address at Render's ingress, never the full header.
    if (production && env.RENDER === "true") app.set("trust proxy", 1);
    else if (env.TRUST_PROXY === "loopback") app.set("trust proxy", "loopback");
    app.use((req, res, next) => {
        res.set({
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
            "Referrer-Policy": "no-referrer",
            "X-Frame-Options": "DENY"
        });
        if (production) {
            res.set("Strict-Transport-Security", "max-age=31536000");
            res.set("Content-Security-Policy", "default-src 'self'; img-src 'self' data:; object-src 'none'; " +
                "base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
        }
        next();
    });
    app.use(maintenance(env));

    if (production) {
        const build = path.join(__dirname, "..", "frontend", "dist", "production");
        const index = path.join(build, "index.html");
        fs.accessSync(index, fs.constants.R_OK);
        app.use("/assets", express.static(path.join(build, "assets"), {
            index: false, redirect: false, dotfiles: "ignore",
            setHeaders(res) {
                if (!res.locals.maintenanceOperator) res.set("Cache-Control", "public, max-age=31536000, immutable");
            }
        }));
        // Explicit navigation routes: unknown API paths and private files stay JSON 404s.
        app.get(["/", "/index.html", "/forgot-password", "/reset-password", "/verify-email", "/resend-verification"], (req, res) => res.sendFile(index));
    } else {
        for (const file of ["index.html", "style.css", "script.js"]) {
            app.get("/" + file, (req, res) => res.sendFile(path.join(__dirname, "..", file)));
        }
        app.get("/", (req, res) => res.sendFile(path.join(__dirname, "..", "index.html")));
    }

    // The React client uses same-origin /api through Vite. No cross-origin grants.
    // The client sends plain JSON. Do not decompress untrusted request bodies.
    const json = express.json({ limit: "16kb", inflate: false });
    app.use("/api/auth", auth.limit, json, auth.router);
    // Authenticate before parsing bodies, months or IDs.
    app.use(["/api/expenses", "/api/budgets", "/api/reports", "/api/categories"], auth.authenticate, json);
    app.use("/api/categories", categoryRoutes(db));
    app.use("/api", monthlyRoutes(db));
    app.param("id", validateId);

    app.get("/api/expenses", async (req, res) => {
        const { month } = req.query;
        if (month !== undefined && !validMonth(month)) {
            return res.status(400).json({ error: "Use a valid YYYY-MM month." });
        }
        const result = await db.query(
            `SELECT ${fields} FROM expenses WHERE user_id = $1
             AND ($2::date IS NULL OR (date >= $2::date AND date < $2::date + interval '1 month'))
             ORDER BY date DESC, id DESC`,
            [req.userId, month ? month + "-01" : null]
        );
        res.json(result.rows);
    });

    app.get("/api/expenses/:id", async (req, res) => {
        const result = await db.query(
            `SELECT ${fields} FROM expenses WHERE id = $1 AND user_id = $2`,
            [req.params.id, req.userId]
        );
        if (!result.rowCount) return res.status(404).json({ error: "Expense not found" });
        res.json(result.rows[0]);
    });

    // Resolve only the caller's labels. Both foreign keys recheck the selection
    // when writing, even if a concurrent rename or delete wins the race.
    async function resolveCategory(req, res, next) {
        const result = await db.query(
            "SELECT name FROM custom_categories WHERE user_id = $1 AND name = $2",
            [req.userId, req.expense.category]
        );
        req.customCategory = result.rows[0]?.name ?? null;
        next();
    }

    app.post("/api/expenses", validateExpense, resolveCategory, async (req, res) => {
        const { description, amount, category, date } = req.expense;
        const result = await db.query(
            `INSERT INTO expenses (description, amount, category, date, user_id, custom_category)
             VALUES ($1, $2, $3, $4, $5, $6) RETURNING ${fields}`,
            [description, amount, req.customCategory ? "Other" : category, date, req.userId, req.customCategory]
        );
        const expense = result.rows[0];
        res.location(`/api/expenses/${expense.id}`).status(201).json(expense);
    });

    app.put("/api/expenses/:id", validateExpense, resolveCategory, async (req, res) => {
        const { description, amount, category, date } = req.expense;
        const result = await db.query(
            `UPDATE expenses SET description = $1, amount = $2, category = $3, date = $4, custom_category = $7
             WHERE id = $5 AND user_id = $6 RETURNING ${fields}`,
            [description, amount, req.customCategory ? "Other" : category, date, req.params.id, req.userId, req.customCategory]
        );
        if (!result.rowCount) return res.status(404).json({ error: "Expense not found" });
        res.json(result.rows[0]);
    });

    app.delete("/api/expenses/:id", async (req, res) => {
        const result = await db.query(
            "DELETE FROM expenses WHERE id = $1 AND user_id = $2", [req.params.id, req.userId]
        );
        if (!result.rowCount) return res.status(404).json({ error: "Expense not found" });
        res.json({ message: "Expense deleted successfully" });
    });

    app.use((req, res) => res.status(404).json({ error: "Route not found" }));
    app.use(handleError);
    return app;
}

// Express 5 forwards rejected async route promises here automatically.
function handleError(error, req, res, next) {
    if (res.headersSent) return next(error);
    if (error.type === "entity.too.large") {
        return res.status(413).json({ error: "Request body exceeds 16 KB." });
    }
    if (error.status === 415) {
        return res.status(415).json({ error: "Unsupported request encoding." });
    }
    if (error.status === 400) {
        return res.status(400).json({ error: "Malformed request or JSON body." });
    }
    if (error.code === "23503" && ["expenses_category_fk", "expenses_custom_category_fk"].includes(error.constraint)) {
        return res.status(400).json({ error: "Unknown category." });
    }
    console.error("Request failed.");
    res.status(500).json({ error: "Internal server error" });
}

module.exports = createApp;
