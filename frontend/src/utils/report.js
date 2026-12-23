import { money } from './expenses.js';

// PostgreSQL NUMERIC totals can exceed a single expense's eight-digit range.
// The API always sends scaled, two-decimal strings, including negative balances.
export function reportPaise(value) {
  return BigInt(value.replace('.', ''));
}

export function inr(value) {
  return money(reportPaise(value));
}

export function share(part, total, round = false) {
  // Do not round a nearly exhausted budget up to 100% before it is reached.
  if (total === 0n) return 0;
  return Number((part * 10000n + (round ? total / 2n : 0n)) / total) / 100;
}

export function budgetStatus({ spent, budget, remaining }) {
  if (budget === null) return null;
  const used = reportPaise(spent);
  const limit = reportPaise(budget);
  const percent = share(used, limit);
  const over = used > limit;
  const warning = used >= limit ? 'reached' : used * 5n >= limit * 4n ? 'near' : '';
  const text = over ? money(-reportPaise(remaining)) + ' over budget'
    : used === limit ? 'Budget reached' : inr(remaining) + ' remaining';
  return { percent, warning, text };
}

export function adjacentMonth(month, offset) {
  const date = new Date(month + '-01T00:00:00Z');
  date.setUTCMonth(date.getUTCMonth() + offset);
  return date.toISOString().slice(0, 7);
}

export function monthLabel(month, short = false) {
  return new Date(month + '-01T00:00:00Z').toLocaleDateString('en-IN', {
    month: short ? 'short' : 'long', year: short ? undefined : 'numeric', timeZone: 'Asia/Kolkata',
  });
}
