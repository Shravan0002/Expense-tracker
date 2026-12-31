const indiaDate = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit"
});

function isValidId(id) {
    return typeof id === "string" && /^[1-9]\d{0,9}$/.test(id) && Number(id) <= 2147483647;
}

function validateId(req, res, next, id) {
    if (!isValidId(id)) {
        return res.status(400).json({ error: "Expense ID must be a positive integer within range." });
    }
    next();
}

// Common ASCII mailbox syntax. Normalize case, not provider-specific dots or plus tags.
function normalizeEmail(value) {
    if (typeof value !== "string") return null;
    const email = value.trim().toLowerCase();
    const [local, domain, extra] = email.split("@");
    if (email.length > 254 || !local || local.length > 64 || !domain || extra !== undefined ||
        local.startsWith(".") || local.endsWith(".") || local.includes("..") ||
        !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/.test(local)) return null;

    const labels = domain.split(".");
    if (labels.length < 2 || labels.some(label => !/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) {
        return null;
    }
    return email;
}

function validateEmail(req, res, next) {
    if (!req.is("application/json")) {
        return res.status(415).json({ error: "Send credentials as application/json." });
    }
    const email = normalizeEmail(req.body?.email);
    if (!email) return res.status(400).json({ error: "Enter a valid email address." });
    req.email = email;
    next();
}

function validPassword(password) {
    return typeof password === "string" && password.isWellFormed() &&
        Buffer.byteLength(password, "utf8") <= 72 && [...password].length >= 8;
}

function validatePassword(req, res, next) {
    if (!req.is("application/json")) {
        return res.status(415).json({ error: "Send credentials as application/json." });
    }
    const password = req.body?.password;
    // Count Unicode code points for the minimum, but bytes for bcrypt's truncation limit.
    if (!validPassword(password)) {
        return res.status(400).json({ error: "Password must be at least 8 characters and at most 72 UTF-8 bytes." });
    }
    req.credentials = { email: req.email, password };
    next();
}

function validMonth(value) {
    return typeof value === "string" && /^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(value);
}

function validAmount(value) {
    return /^\d{1,8}(\.\d{1,2})?$/.test(value) && /[1-9]/.test(value);
}

function categoryName(value) {
    if (typeof value !== "string" || !value.isWellFormed()) return null;
    const name = value.trim();
    return name && [...name].length <= 50 && !/\p{Cc}/u.test(name) ? name : null;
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
    if (!["number", "string"].includes(typeof amount) || !validAmount(String(amount))) {
        return res.status(400).json({ error: "Amount must be 0.01 to 99999999.99 with at most two decimals." });
    }

    if (!categoryName(category)) {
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

module.exports = { isValidId, validateId, validateExpense, normalizeEmail, validateEmail, validatePassword,
    validPassword, categoryName, validMonth, validAmount };
