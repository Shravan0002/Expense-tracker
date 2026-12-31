import { test } from 'node:test';
import assert from 'node:assert/strict';
import { login, requestRegistration, createExpenseApi, verifyEmail, resendVerification } from '../src/services/api.js';

test('all five expense requests are relative, authenticated and never submit an owner', async t => {
  const api = createExpenseApi('fixture', assert.fail);
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (path, options) => {
    assert.ok(options.headers.Authorization === 'Bearer fixture');
    if (options.body) {
      assert.deepEqual(Object.keys(JSON.parse(options.body)).sort(), ['amount', 'category', 'date', 'description']);
      assert.equal(options.headers['Content-Type'], 'application/json');
    }
    calls.push([options.method, path]);
    return Response.json({ id: 2 });
  });
  const row = { description: 'Tea', amount: '1.20', category: 'Food', date: '2024-02-29', user_id: 9, id: 8 };
  await api.list();
  await api.get(2);
  assert.equal((await api.save(null, row)).id, 2);
  await api.save(2, row);
  await api.remove(2);
  assert.deepEqual(calls, [
    ['GET', '/api/expenses'], ['GET', '/api/expenses/2'], ['POST', '/api/expenses'],
    ['PUT', '/api/expenses/2'], ['DELETE', '/api/expenses/2'],
  ]);
});

test('registration posts only the email and returns a pending message, not a session', async t => {
  const email = 'user@example.test';
  t.mock.method(globalThis, 'fetch', async (path, options) => {
    assert.equal(path, '/api/auth/register');
    assert.equal(options.method, 'POST');
    assert.equal(options.headers.Authorization, undefined);
    assert.equal(options.headers['Content-Type'], 'application/json');
    assert.deepEqual(JSON.parse(options.body), { email });
    return Response.json({ message: 'Check your inbox.' }, { status: 202 });
  });
  assert.deepEqual(await requestRegistration(email), { message: 'Check your inbox.' });
});

test('login 401 shows the API error without a Bearer header', async t => {
  t.mock.method(globalThis, 'fetch', async (path, options) => {
    assert.equal(path, '/api/auth/login');
    assert.equal(options.headers.Authorization, undefined);
    return Response.json({ error: 'Invalid email or password.' }, { status: 401 });
  });
  await assert.rejects(login('user@example.test', 'wrong fixture'), /Invalid email or password/);
});

test('only a protected 401 expires the active session', async t => {
  const expire = t.mock.fn();
  const api = createExpenseApi('fixture', expire);
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 401 }));
  await assert.rejects(api.list(), /expired/);
  assert.equal(expire.mock.callCount(), 1);
});

test('logout discards late results and stale unauthorized responses even if fetch ignores abort', async t => {
  const expire = t.mock.fn();
  const api = createExpenseApi('fixture', expire);
  const pending = Promise.withResolvers();
  t.mock.method(globalThis, 'fetch', async path => {
    await pending.promise;
    return path.endsWith('/1') ? Response.json({ id: 1 }) : new Response(null, { status: 401 });
  });
  const requests = [api.get(1), api.list()];
  api.cancel();
  pending.resolve();
  await Promise.all(requests.map(request => assert.rejects(request, { name: 'AbortError' })));
  assert.equal(expire.mock.callCount(), 0);
});

test('network failures, non-JSON proxy errors, validation and retry delays are actionable', async t => {
  const responses = [
    new Response(null, { status: 502 }),
    Response.json({ error: 'Unknown category.' }, { status: 400 }),
    new Response(null, { status: 429, headers: { 'Retry-After': '42' } }),
    new Response(null, { status: 429, headers: { 'Retry-After': new Date(Date.now() + 60000).toUTCString() } }),
  ];
  t.mock.method(globalThis, 'fetch', async () => {
    if (!responses.length) throw new TypeError('offline');
    return responses.shift();
  });
  const api = createExpenseApi('fixture', assert.fail);
  for (const message of [/unavailable/, /Unknown category/, /42 seconds/, /in \d+ seconds/, /connection/]) {
    await assert.rejects(api.list(), message);
  }
});

test('verification and resend use public POST bodies, and legacy login exposes a 403 for the pending screen', async t => {
  const expected = [
    ['/api/auth/resend-verification', ['email']],
    ['/api/auth/verify-email', ['token', 'password']],
    ['/api/auth/verify-email', ['token', 'password', 'currentPassword']],
    ['/api/auth/login', ['email', 'password']],
  ];
  t.mock.method(globalThis, 'fetch', async (path, options) => {
    assert.equal(options.method, 'POST');
    assert.equal(options.headers.Authorization, undefined);
    assert.deepEqual([path, Object.keys(JSON.parse(options.body))], expected.shift());
    return path.endsWith('/login') ? Response.json({ error: 'Verify first' }, { status: 403 }) : Response.json({ message: 'OK' });
  });
  await resendVerification('user@example.test');
  await verifyEmail('fixture', 'new fixture');
  await verifyEmail('fixture', 'new fixture', 'old fixture');
  await assert.rejects(login('user@example.test', 'old fixture'), { status: 403 });
  assert.equal(expected.length, 0);
});

test('category actions are authenticated and send names, not ownership or expense fields', async t => {
  const api = createExpenseApi('fixture', assert.fail);
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (path, options) => {
    assert.ok(options.headers.Authorization === 'Bearer fixture');
    calls.push([options.method, path, options.body && JSON.parse(options.body)]);
    return Response.json({});
  });
  await api.categories();
  await api.saveCategory(null, 'Health');
  await api.saveCategory(12, 'Wellness');
  await api.removeCategory(12);
  assert.deepEqual(calls, [
    ['GET', '/api/categories', undefined], ['POST', '/api/categories', { name: 'Health' }],
    ['PUT', '/api/categories/12', { name: 'Wellness' }], ['DELETE', '/api/categories/12', undefined],
  ]);
});
