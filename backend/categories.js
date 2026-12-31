const express = require("express");
const { categoryName, isValidId } = require("./validation");

module.exports = function categoryRoutes(db) {
    const router = express.Router();
    const missing = res => res.status(404).json({ error: "Custom category not found." });
    const duplicate = res => res.status(409).json({ error: "You already have a category with that name." });

    router.param("id", (req, res, next, id) => isValidId(id) ? next() : missing(res));

    router.get("/", async (req, res) => {
        const result = await db.query(
            `SELECT id, name, id IS NULL AS "isDefault" FROM (
                 SELECT NULL::integer AS id, name FROM categories
                 UNION ALL SELECT id, name FROM custom_categories WHERE user_id = $1
             ) available
             ORDER BY id IS NOT NULL, array_position(ARRAY['Food','Travel','Shopping','Bills','Other'], name::text),
                      lower(name), id`, [req.userId]
        );
        res.json(result.rows);
    });

    async function save(req, res) {
        if (!req.is("application/json")) return res.status(415).json({ error: "Send the category as application/json." });
        const name = categoryName(req.body?.name);
        if (!name) return res.status(400).json({ error: "Enter a category name of 1–50 characters without control characters." });
        const { id } = req.params;
        // The shared catalog is read-only to the runtime. Include legacy labels too.
        const shared = await db.query("SELECT 1 FROM categories WHERE lower(name) = lower($1)", [name]);
        if (shared.rowCount) return duplicate(res);
        try {
            const result = id ? await db.query(
                `UPDATE custom_categories SET name = $1 WHERE user_id = $2 AND id = $3
                 RETURNING id, name, false AS "isDefault"`, [name, req.userId, id]
            ) : await db.query(
                `INSERT INTO custom_categories (name, user_id) VALUES ($1, $2)
                 ON CONFLICT DO NOTHING RETURNING id, name, false AS "isDefault"`, [name, req.userId]
            );
            if (!result.rowCount) return id ? missing(res) : duplicate(res);
            res.status(id ? 200 : 201).json(result.rows[0]);
        } catch (error) {
            if (error.code === "23505") return duplicate(res);
            throw error;
        }
    }
    router.post("/", save);
    router.put("/:id", save);
    router.delete("/:id", async (req, res) => {
        try {
            const result = await db.query("DELETE FROM custom_categories WHERE id = $1 AND user_id = $2",
                [req.params.id, req.userId]);
            if (!result.rowCount) return missing(res);
            res.json({ message: "Category deleted." });
        } catch (error) {
            if (["23001", "23503"].includes(error.code) && error.constraint === "expenses_custom_category_fk") {
                return res.status(409).json({ error: "Move all expenses out of this category before deleting it." });
            }
            throw error;
        }
    });
    return router;
};
