const express = require("express");
const { validMonth, validAmount } = require("./validation");

// A single PostgreSQL snapshot keeps the ledger, CSV and charts consistent.
// Expenses are India calendar DATEs, not instants. Use half-open date ranges
// and timestamp *without* time zone for the series, independent of server TZ.
const reportSql = `
    WITH selected AS (
        SELECT id, description, amount, coalesce(custom_category, category) AS category, to_char(date, 'YYYY-MM-DD') AS date
        FROM expenses
        WHERE user_id = $1 AND date >= $2::date AND date < $2::date + interval '1 month'
    ), breakdown AS (
        SELECT category, sum(amount) AS total FROM selected GROUP BY category
    ), history AS (
        SELECT date_trunc('month', date::timestamp) AS start, sum(amount) AS total
        FROM expenses
        WHERE user_id = $1 AND date >= $2::date - interval '5 months' AND date < $2::date
        GROUP BY 1
    ), summary AS (
        SELECT count(*)::integer AS transactions, coalesce(sum(amount), 0.00) AS spent
        FROM selected
    ), trend AS (
        SELECT start, CASE WHEN extract(year FROM start) < 0 THEN '0000-' || to_char(start, 'MM')
                           ELSE to_char(start, 'YYYY-MM') END AS month,
               CASE WHEN start = $2::date THEN summary.spent ELSE coalesce(history.total, 0.00) END AS total
        FROM generate_series($2::date - interval '5 months', $2::date::timestamp, interval '1 month') AS months(start)
        LEFT JOIN history USING (start) CROSS JOIN summary
    )
    SELECT transactions, spent, b.amount AS budget, b.amount - spent AS remaining,
           coalesce((SELECT json_agg(json_build_object('id', id, 'description', description, 'amount', amount::text,
                                                'category', category, 'date', date) ORDER BY date DESC, id DESC)
                     FROM selected), '[]') AS expenses,
           coalesce((SELECT json_agg(json_build_object('category', category, 'amount', total::text)
                                     ORDER BY total DESC, category) FROM breakdown), '[]') AS categories,
           (SELECT json_agg(json_build_object('month', month, 'amount', total::text) ORDER BY start) FROM trend) AS trend
    FROM summary LEFT JOIN budgets b ON b.user_id = $1 AND b.month = $2::date`;

module.exports = function monthlyRoutes(db) {
    const router = express.Router();
    router.param("month", (req, res, next, month) => {
        if (!validMonth(month)) return res.status(400).json({ error: "Use a valid YYYY-MM month." });
        res.set("Cache-Control", "no-store");
        req.monthStart = month + "-01";
        next();
    });

    router.get("/budgets/:month", async (req, res) => {
        const { rows } = await db.query(
            "SELECT amount FROM budgets WHERE user_id = $1 AND month = $2",
            [req.userId, req.monthStart]
        );
        res.json({ month: req.params.month, amount: rows[0]?.amount ?? null });
    });

    router.put("/budgets/:month", async (req, res) => {
        if (!req.is("application/json")) {
            return res.status(415).json({ error: "Send the budget as application/json." });
        }
        const amount = req.body?.amount;
        if (typeof amount !== "string" || !validAmount(amount)) {
            return res.status(400).json({ error: "Send a decimal string from 0.01 to 99999999.99 with at most two decimals." });
        }
        const { rows } = await db.query(
            `INSERT INTO budgets (user_id, month, amount) VALUES ($1, $2, $3)
             ON CONFLICT (user_id, month) DO UPDATE
             SET amount = excluded.amount, updated_at = statement_timestamp()
             RETURNING amount`,
            [req.userId, req.monthStart, amount]
        );
        res.json({ month: req.params.month, amount: rows[0].amount });
    });

    router.get("/reports/:month", async (req, res) => {
        const { rows } = await db.query(reportSql, [req.userId, req.monthStart]);
        res.json({ month: req.params.month, ...rows[0] });
    });

    return router;
};
