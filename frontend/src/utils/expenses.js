export const categories = ['Food', 'Travel', 'Shopping', 'Bills', 'Other'];
// Preserve the original browser-only guard, not a monthly or server-side budget.
export const limitPaise = 25_000 * 100;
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

// Keep DATE strings as-is for inputs, requests and sorting. Anchor only for display.
export function formatDate(date) {
  return displayDate.format(new Date(date + 'T12:00:00+05:30'));
}

export function paise(amount) {
  const [whole, fraction = ''] = amount.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

export function money(value) {
  return currency.format(value / 100);
}

export function totalPaise(expenses) {
  return expenses.reduce((sum, expense) => sum + paise(expense.amount), 0);
}

export function expenseError({ description, category, amount, date }, available) {
  if (!description.trim() || description.trim().length > 80 || description.includes('\0')) {
    return 'Enter a description of 1 to 80 characters.';
  }
  if (!/^\d{1,8}(\.\d{1,2})?$/.test(amount) || paise(amount) < 1) {
    return 'Enter ₹0.01 to ₹9,99,99,999.99 with at most two decimal places.';
  }
  if (paise(amount) > available) return 'This expense exceeds your remaining balance.';
  if (!categories.includes(category)) return 'Choose a valid category.';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date.startsWith('0000') ||
      !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date ||
      date > todayInIndia()) {
    return 'Choose a valid date no later than today in India.';
  }
  return '';
}

const comparisons = {
  latest: (a, b) => b.date.localeCompare(a.date),
  oldest: (a, b) => a.date.localeCompare(b.date),
  high: (a, b) => paise(b.amount) - paise(a.amount),
  low: (a, b) => paise(a.amount) - paise(b.amount),
};

export function visibleExpenses(expenses, { search, category, sort }) {
  const query = search.trim().toLowerCase();
  return expenses.filter(item =>
    (!category || item.category === category) && item.description.toLowerCase().includes(query)
  ).sort((a, b) => comparisons[sort](a, b) || b.id - a.id);
}
