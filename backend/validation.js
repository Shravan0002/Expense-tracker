const indiaDate = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit"
});

function validateId(req, res, next, id) {
    if (!/^[1-9]\d{0,9}$/.test(id) || Number(id) > 2147483647) {
        return res.status(400).json({ error: "Expense ID must be a positive integer within range." });
    }
    next();
}

function validateExpense(req, res, next) {
    if (!req.is("application/json")) {
        return res.status(415).json({ error: "Send the expense as application/json." });
    }

    const { description, amount, category, date } = req.body ?? {};
    if (typeof description !== "string" || !description.trim() ||
        description.trim().length > 80 || description.includes("\0")) {
        return res.status(400).json({ error: "Description must contain 1 to 80 characters." });
    }

    // Validate before PostgreSQL can round excess decimal places.
    if (!["number", "string"].includes(typeof amount) ||
        !/^\d{1,8}(\.\d{1,2})?$/.test(String(amount)) || Number(amount) <= 0) {
        return res.status(400).json({ error: "Amount must be 0.01 to 99999999.99 with at most two decimals." });
    }

    if (typeof category !== "string" || !category.trim() ||
        category.trim().length > 50 || category.includes("\0")) {
        return res.status(400).json({ error: "Choose a valid category." });
    }

    // Comparing the round trip catches rollover dates such as February 30.
    if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        date.startsWith("0000") || !Number.isFinite(Date.parse(date)) ||
        new Date(date).toISOString().slice(0, 10) !== date || date > indiaDate.format(new Date())) {
        return res.status(400).json({ error: "Use a valid YYYY-MM-DD date no later than today (IST)." });
    }

    // Never accept an owner or ID from the submitted expense.
    req.expense = { description: description.trim(), amount, category: category.trim(), date };
    next();
}

module.exports = { validateId, validateExpense };
