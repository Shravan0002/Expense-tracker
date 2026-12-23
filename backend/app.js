const path = require("node:path");
const express = require("express");
const createAuth = require("./auth");
const { validateId, validateExpense, validMonth } = require("./validation");
const monthlyRoutes = require("./monthly");

// Return a calendar date rather than converting local midnight to a UTC timestamp.
const fields = "id, description, amount, category, to_char(date, 'YYYY-MM-DD') AS date";

function createApp(db, env = process.env) {
    const app = express();
    const auth = createAuth(db, env);
    app.disable("x-powered-by");

    // Only serve the three public files, never the repository or backend/.env.
    for (const file of ["index.html", "style.css", "script.js"]) {
        app.get("/" + file, (req, res) => res.sendFile(path.join(__dirname, "..", file)));
    }
    app.get("/", (req, res) => res.sendFile(path.join(__dirname, "..", "index.html")));

    // The React client uses same-origin /api through Vite. No cross-origin grants.
    // The client sends plain JSON. Do not decompress untrusted request bodies.
    const json = express.json({ limit: "16kb", inflate: false });
    app.use("/api/auth", auth.limit, json, auth.router);
    // Authenticate before parsing bodies, months or IDs.
    app.use(["/api/expenses", "/api/budgets", "/api/reports"], auth.authenticate, json);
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

    app.post("/api/expenses", validateExpense, async (req, res) => {
        const { description, amount, category, date } = req.expense;
        const result = await db.query(
            `INSERT INTO expenses (description, amount, category, date, user_id)
             VALUES ($1, $2, $3, $4, $5) RETURNING ${fields}`,
            [description, amount, category, date, req.userId]
        );
        const expense = result.rows[0];
        res.location(`/api/expenses/${expense.id}`).status(201).json(expense);
    });

    app.put("/api/expenses/:id", validateExpense, async (req, res) => {
        const { description, amount, category, date } = req.expense;
        const result = await db.query(
            `UPDATE expenses SET description = $1, amount = $2, category = $3, date = $4
             WHERE id = $5 AND user_id = $6 RETURNING ${fields}`,
            [description, amount, category, date, req.params.id, req.userId]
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
    if (error.code === "23503" && error.constraint === "expenses_category_fk") {
        return res.status(400).json({ error: "Unknown category." });
    }
    console.error("Request failed:", error.code || "internal error");
    res.status(500).json({ error: "Internal server error" });
}

module.exports = createApp;
