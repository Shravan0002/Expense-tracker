import { test } from 'node:test';
import assert from 'node:assert/strict';
import { monthlyCsv } from '../src/utils/csv.js';
import { credentialError } from '../src/utils/credentials.js';
import {
  categoryError, defaultFilters, expenseError, formatDate, money, paise, todayInIndia, totalPaise, visibleExpenses,
} from '../src/utils/expenses.js';

const lunch = { id: 1, description: 'Lunch', amount: '10.20', date: '2024-02-29', category: 'Food' };
const rows = [
  lunch,
  { ...lunch, id: 2, description: 'Tea', amount: '2.90', date: '2024-03-01' },
  { ...lunch, id: 3, description: 'Tea set', amount: '100.00', category: 'Shopping' },
];

test('mailbox syntax and bcrypt Unicode boundaries match the server', () => {
  const email = 'a+b@shop.example.test';
  const good = '😀'.repeat(18);
  assert.equal(credentialError(email, good), '');
  assert.equal(credentialError(email, ' '.repeat(8)), '');
  for (const invalid of ['a@@test.net', 'a@b', 'a@-x.test', 'a..b@example.test', 'a'.repeat(65) + '@a.test']) {
    assert.ok(credentialError(invalid, good));
  }
  for (const invalid of [good + 'a', 'x'.repeat(73), '😀'.repeat(7), 'a'.repeat(8) + '\ud800']) {
    assert.ok(credentialError(email, invalid));
  }
});

test('India midnight and leap dates do not depend on the browser timezone', () => {
  assert.equal(todayInIndia(new Date('2024-02-28T18:29:59Z')), '2024-02-28');
  assert.equal(todayInIndia(new Date('2024-02-28T18:30:00Z')), '2024-02-29');
  assert.match(formatDate(lunch.date), /29 Feb 2024/);
  assert.equal(expenseError(lunch), '');
  for (const date of ['2024-02-30', '2023-02-29', '9999-12-31', '0000-01-01', '']) {
    assert.ok(expenseError({ ...lunch, date }));
  }
});

test('expense validation rejects malformed input, never rejects spending over a budget', () => {
  for (const amount of ['0', '-1', '1.123', '1e2', '100000000', '1.', '', '.1']) {
    assert.ok(expenseError({ ...lunch, amount }));
  }
  for (const changes of [{ description: ' ' }, { description: 'a'.repeat(81) }, { category: 'Unknown' }]) {
    assert.ok(expenseError({ ...lunch, ...changes }));
  }
  assert.equal(expenseError({ ...lunch, amount: '99999999.99' }), '');
  assert.equal(expenseError({ ...lunch, amount: '25000.01' }), '');
});

test('sum decimal strings exactly and format INR', () => {
  assert.equal(paise('0.1') + paise('0.20'), 30);
  assert.equal(totalPaise(rows), 11310);
  assert.equal(money(12345678), '₹1,23,456.78');
});

test('combined filters and all four sort orders leave input and totals intact', () => {
  const ids = filters => visibleExpenses(rows, { ...defaultFilters, ...filters }).map(row => row.id);
  assert.deepEqual(ids({ search: ' TEA ', category: 'Food' }), [2]);
  assert.deepEqual(ids({ search: 'rice' }), []);
  assert.deepEqual(ids({ sort: 'latest' }), [2, 3, 1]);
  assert.deepEqual(ids({ sort: 'oldest' }), [3, 1, 2]);
  assert.deepEqual(ids({ sort: 'high' }), [3, 1, 2]);
  assert.deepEqual(ids({ sort: 'low' }), [2, 1, 3]);
  assert.deepEqual(rows.map(row => row.id), [1, 2, 3]);
});

test('custom names validate by Unicode character, work in search and filters and remain intact in CSV', () => {
  for (const name of [' ', 'a'.repeat(51), 'a\nb', 'a\0b', '\ud800']) assert.ok(categoryError(name));
  assert.equal(categoryError('😀'.repeat(50)), '');
  const custom = { ...lunch, category: 'Health, "Care"' };
  assert.equal(expenseError(custom, ['Food', custom.category]), '');
  assert.ok(expenseError(custom, ['Food']));
  const filters = { ...defaultFilters, search: ' HEalth ', category: custom.category };
  assert.deepEqual(visibleExpenses([lunch, custom], filters), [custom]);
  assert.deepEqual(visibleExpenses([custom], { ...filters, category: 'Travel' }), []);
  assert.ok(monthlyCsv([custom], '2024-02').includes('"Health, ""Care"""'));
});
