export const categories = ['Food', 'Travel', 'Shopping', 'Bills', 'Other'];
export const defaultFilters = { search: '', category: '', sort: 'latest' };

const currency = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const calendar = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
});
const displayDate = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata', dateStyle: 'medium',
});

export function todayInIndia(now = new Date()) {
  const parts = Object.fromEntries(calendar.formatToParts(now).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

// Validate the calendar day without converting it to the viewer's local time.
export function isCalendarDate(date) {
  return typeof date === 'string' && /^(?!0000)\d{4}-\d{2}-\d{2}$/.test(date) &&
    Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date;
}

// Keep DATE strings as-is for inputs, requests and sorting. Anchor only for display.
export function formatDate(date) {
  if (!isCalendarDate(date)) return 'Date unavailable';
  return displayDate.format(new Date(date + 'T12:00:00+05:30'));
}

export function paise(amount) {
  const [whole, fraction = ''] = amount.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

export function money(value) {
  // Pass a decimal string so even totals beyond Number's safe range keep their paise.
  const digits = String(value).replace(/^-/, '').padStart(3, '0');
  return currency.format((value < 0 ? '-' : '') + digits.slice(0, -2) + '.' + digits.slice(-2));
}

export function totalPaise(expenses) {
  return expenses.reduce((sum, expense) => sum + paise(expense.amount), 0);
}

export function amountError(amount) {
  return /^\d{1,8}(\.\d{1,2})?$/.test(amount) && paise(amount) > 0
    ? '' : 'Enter ₹0.01 to ₹9,99,99,999.99 with at most two decimal places.';
}

export function categoryError(value) {
  const name = value.trim();
  return !name || !name.isWellFormed() || [...name].length > 50 || /\p{Cc}/u.test(name)
    ? 'Enter a category name of 1–50 characters without control characters.' : '';
}

export function expenseError({ description, category, amount, date }, available = categories) {
  if (!description.trim() || description.trim().length > 80 || description.includes('\0')) {
    return 'Enter a description of 1 to 80 characters.';
  }
  const problem = amountError(amount);
  if (problem) return problem;
  if (!available.includes(category)) return 'Choose a valid category.';
  if (!isCalendarDate(date) || date > todayInIndia()) {
    return 'Choose a valid date no later than today in India.';
  }
  return '';
}

const comparisons = {
  latest: (a, b) => String(b.date).localeCompare(a.date),
  oldest: (a, b) => String(a.date).localeCompare(b.date),
  high: (a, b) => paise(b.amount) - paise(a.amount),
  low: (a, b) => paise(a.amount) - paise(b.amount),
};

export function visibleExpenses(expenses, { search, category, sort }) {
  const query = search.trim().toLowerCase();
  return expenses.filter(item =>
    (!category || item.category === category) &&
    (item.description.toLowerCase().includes(query) || item.category.toLowerCase().includes(query))
  ).sort((a, b) => comparisons[sort](a, b) || b.id - a.id);
}
