const path = require("node:path");
const express = require("express");
const cors = require("cors");
const { validateId, validateExpense } = require("./validation");

// Return a calendar date rather than converting local midnight to a UTC timestamp.
const fields = "id, description, amount, category, to_char(date, 'YYYY-MM-DD') AS date";

function createApp(db) {
    const app = express();
    app.disable("x-powered-by");

    // Only serve the three public files, never the repository or backend/.env.
    for (const file of ["index.html", "style.css", "script.js"]) {
        app.get("/" + file, (req, res) => res.sendFile(path.join(__dirname, "..", file)));
    }
    app.get("/", (req, res) => res.sendFile(path.join(__dirname, "..", "index.html")));

    // Local dev servers and the existing file:// client (Origin: null).
    app.use("/api", cors({ origin: [/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/, "null"] }));
    app.use(express.json({ limit: "16kb" }));
    app.param("id", validateId);

    app.get("/api/expenses", async (req, res) => {
        const result = await db.query(`SELECT ${fields} FROM expenses ORDER BY date DESC, id DESC`);
        res.json(result.rows);
    });

    app.get("/api/expenses/:id", async (req, res) => {
        const result = await db.query(`SELECT ${fields} FROM expenses WHERE id = $1`, [req.params.id]);
        if (!result.rowCount) return res.status(404).json({ error: "Expense not found" });
        res.json(result.rows[0]);
    });

    app.post("/api/expenses", validateExpense, async (req, res) => {
        const { description, amount, category, date } = req.expense;
        const result = await db.query(
            `INSERT INTO expenses (description, amount, category, date)
             VALUES ($1, $2, $3, $4) RETURNING ${fields}`,
            [description, amount, category, date]
        );
        const expense = result.rows[0];
        res.location(`/api/expenses/${expense.id}`).status(201).json(expense);
    });

    app.put("/api/expenses/:id", validateExpense, async (req, res) => {
        const { description, amount, category, date } = req.expense;
        const result = await db.query(
            `UPDATE expenses SET description = $1, amount = $2, category = $3, date = $4
             WHERE id = $5 RETURNING ${fields}`,
            [description, amount, category, date, req.params.id]
        );
        if (!result.rowCount) return res.status(404).json({ error: "Expense not found" });
        res.json(result.rows[0]);
    });

    app.delete("/api/expenses/:id", async (req, res) => {
        const result = await db.query("DELETE FROM expenses WHERE id = $1", [req.params.id]);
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
