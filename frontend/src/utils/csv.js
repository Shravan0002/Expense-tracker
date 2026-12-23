import { isCalendarDate } from './expenses.js';

function quote(value) {
  // Quoting alone won't stop spreadsheet formulas. Neutralize risky prefixes
  // even after whitespace, control characters or invisible Unicode marks.
  const unsafe = /^[\s\p{Cc}\p{Cf}]*[=+@\-＝＋＠－\t\r\n]/u.test(value);
  return '"' + (unsafe ? "'" : '') + value.replaceAll('"', '""') + '"';
}

export function monthlyCsv(expenses, month) {
  const rows = expenses.map(({ id, description, amount, category, date }) => {
    // Array.join silently turns null/undefined into an empty cell. Reject the
    // whole export instead of guessing a date or dropping a transaction.
    if (!isCalendarDate(date) || (month !== undefined && date.slice(0, 7) !== month)) {
      throw new RangeError('CSV not exported. An expense has a missing, invalid or out-of-month date.');
    }
    // Keep the literal DATE. CSV cannot set Excel widths or cell formats.
    return [id, quote(description), amount, quote(category), date].join(',');
  });
  return '\uFEFF' + ['ID,Description,Amount,Category,Date', ...rows, ''].join('\r\n');
}

export function downloadReport({ month, expenses }) {
  const blob = new Blob([monthlyCsv(expenses, month)], { type: 'text/csv;charset=utf-8' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = 'expense-tracker-' + month + '.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
