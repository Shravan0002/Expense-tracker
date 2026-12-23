import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createExpenseApi } from '../src/services/api.js';
import { downloadReport, monthlyCsv } from '../src/utils/csv.js';
import { amountError, defaultFilters, formatDate, todayInIndia, visibleExpenses } from '../src/utils/expenses.js';
import { adjacentMonth, budgetStatus, inr, monthLabel, share } from '../src/utils/report.js';

test('monthly requests use Bearer auth and submit only the decimal budget', async t => {
  const calls = [];
  const api = createExpenseApi('fixture', assert.fail);
  t.mock.method(globalThis, 'fetch', async (path, options) => {
    assert.ok(options.headers.Authorization === 'Bearer fixture');
    calls.push([path, options.method, options.body]);
    return Response.json({ month: '2024-03', amount: '12.50' });
  });
  await api.report('2024-03');
  await api.setBudget('2024-03', '12.50');
  assert.deepEqual(calls, [
    ['/api/reports/2024-03', 'GET', undefined],
    ['/api/budgets/2024-03', 'PUT', '{"amount":"12.50"}'],
  ]);
});

for (const logout of [false, true]) {
  test('late reports and 401s are discarded after ' + (logout ? 'logout' : 'a month change'), async t => {
    const expired = t.mock.fn();
    const api = createExpenseApi('fixture', expired);
    const old = new AbortController();
    const delay = Promise.withResolvers();
    t.mock.method(globalThis, 'fetch', async path => {
      if (path.endsWith('03')) return Response.json({ month: '2024-03' });
      await delay.promise; // Simulate a transport ignoring abort.
      return path.endsWith('01') ? Response.json({ month: '2024-01' }) : new Response(null, { status: 401 });
    });
    const late = [api.report('2024-01', old.signal), api.report('2024-02', old.signal)];
    if (logout) {
      late.push(api.setBudget('2024-02', '1.25'));
      api.cancel();
    } else {
      old.abort();
      assert.equal((await api.report('2024-03')).month, '2024-03');
    }
    delay.resolve();
    await Promise.all(late.map(call => assert.rejects(call, { name: 'AbortError' })));
    assert.equal(expired.mock.callCount(), 0);
  });
}

test('India month rollover, labels and navigation across New Year', () => {
  assert.equal(todayInIndia(new Date('2024-12-31T18:29:59Z')).slice(0, 7), '2024-12');
  assert.equal(todayInIndia(new Date('2024-12-31T18:30:00Z')).slice(0, 7), '2025-01');
  assert.equal(adjacentMonth('2024-12', 1), '2025-01');
  assert.equal(adjacentMonth('2025-01', -1), '2024-12');
  assert.match(monthLabel('2024-02'), /February.*2024/);
});

test('exact budget warnings, INR totals and chart ratios including zero, 80%, 100% and overspend', () => {
  for (const amount of ['0', '0.00', '1.111', '-4', '1e2', '100000000']) assert.ok(amountError(amount));
  assert.equal(amountError('0.01'), '');
  assert.equal(budgetStatus({ spent: '32.00', budget: null, remaining: null }), null);
  const status = (spent, remaining) => budgetStatus({ spent, remaining, budget: '100.00' });
  assert.deepEqual(status('0.00', '100.00'), { percent: 0, warning: '', text: '₹100.00 remaining' });
  assert.equal(status('79.99', '20.01').warning, '');
  assert.equal(status('80.00', '20.00').warning, 'near');
  assert.equal(status('99.99', '0.01').warning, 'near');
  assert.deepEqual(status('100.00', '0.00'), { percent: 100, warning: 'reached', text: 'Budget reached' });
  assert.deepEqual(status('100.01', '-0.01'), { percent: 100.01, warning: 'reached', text: '₹0.01 over budget' });
  assert.equal(share(0n, 0n), 0);
  assert.equal(share(2n, 3n, true), 66.67);
  assert.equal(share(999999998n, 999999999n), 99.99);
  assert.equal(inr('9007199254740993.19'), '₹9,00,71,99,25,47,40,993.19');
});

const row = { id: 7, description: 'Tea, "hot"\r\n₹ चाय', amount: '0.10', category: 'Food', date: '2024-02-29' };

test('CSV uses UTF-8 BOM, CRLF, explicit columns, exact decimals and escaped text', () => {
  const header = '\uFEFFID,Description,Amount,Category,Date\r\n';
  assert.equal(monthlyCsv([]), header);
  const csv = monthlyCsv([{ ...row, token: 'excluded', user_id: 32, password_hash: 'excluded' }]);
  assert.equal(csv, header + '7,"Tea, ""hot""\r\n₹ चाय",0.10,"Food",2024-02-29\r\n');
  assert.deepEqual([...new TextEncoder().encode(csv).slice(0, 3)], [239, 187, 191]);
});

test('CSV marks formula-like descriptions and categories as text, including hidden prefixes', () => {
  for (const prefix of ['=', '+', '-', '@', '\r', '\n', '\t', '  =', '\u200b@', '\uFEFF-', '＝', '＋', '＠', '－']) {
    const value = prefix + '1+2';
    const csv = monthlyCsv([{ ...row, description: value, category: value }]);
    assert.ok(csv.includes(`7,"'${value}",0.10,"'${value}",2024-02-29`));
  }
});

test('CSV keeps each expense ID paired with its original ISO calendar day across month boundaries', () => {
  const expenses = [
    { ...row, id: 8, description: 'Transit', date: '2024-02-29' },
    { ...row, id: 9, description: 'Lunch', date: '2024-02-14' },
    { ...row, id: 10, description: 'Tea', date: '2024-02-01' },
  ];
  const csv = monthlyCsv(expenses, '2024-02');
  assert.deepEqual(csv.split('\r\n').slice(1), [
    '8,"Transit",0.10,"Food",2024-02-29',
    '9,"Lunch",0.10,"Food",2024-02-14',
    '10,"Tea",0.10,"Food",2024-02-01',
    '',
  ]);
  for (const date of ['2023-12-31', '2024-01-01', '2024-03-01']) {
    assert.ok(monthlyCsv([{ ...row, date }], date.slice(0, 7)).endsWith(',' + date + '\r\n'));
  }
});

test('a bad date never produces a blank, shifted, formula or out-of-month cell, even in a later row', () => {
  for (const date of [undefined, null, '', '2024-2-01', '2024-02-30', '2024-02-01T00:00:00+05:30',
    '01/02/2024', '=TODAY()', '2024-01-31', '2024-03-01']) {
    const expenses = [row, { ...row, id: 8, date }];
    assert.throws(() => downloadReport({ month: '2024-02', expenses }), { name: 'RangeError', message: /date/ });
  }
  assert.equal(formatDate(null), 'Date unavailable');
  assert.equal(visibleExpenses([row, { ...row, date: null }], defaultFilters).length, 2);
});

test('download handler writes the full report as literal dates, independent of ledger filters', async t => {
  const expenses = [row, { ...row, id: 8, description: 'Metro', category: 'Travel', date: '2024-02-01' }];
  assert.equal(visibleExpenses(expenses, { ...defaultFilters, search: 'Metro', category: 'Travel' }).length, 1);
  let blob;
  const link = { click() { blob = fetch(this.href).then(response => response.blob()); } };
  // A real Blob URL exercises the browser handoff without a DOM dependency.
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { createElement: () => link } });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'document', previous);
    else Reflect.deleteProperty(globalThis, 'document');
  });
  downloadReport({ month: '2024-02', expenses });
  assert.equal(link.download, 'expense-tracker-2024-02.csv');
  const bytes = new Uint8Array(await (await blob).arrayBuffer());
  assert.deepEqual(bytes, new TextEncoder().encode(monthlyCsv(expenses, '2024-02')));
});
