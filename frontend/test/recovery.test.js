import { test } from 'node:test';
import assert from 'node:assert/strict';
import { requestPasswordReset, resetPassword } from '../src/services/api.js';
import { takeResetToken, takeVerification } from '../src/utils/recovery.js';
import { emailError, passwordError } from '../src/utils/credentials.js';

test('recovery reads only a complete fragment and removes it from history, even on bad links', () => {
  const token = 'ab'.repeat(32);
  for (const hash of ['#token=' + token, '', '#token=bad', '#token=' + token + '&token=bad']) {
    let cleaned = false;
    const history = {
      replaceState(state, title, url) {
        assert.deepEqual([state, title, url], [null, '', '/reset-password']);
        cleaned = true;
      },
    };
    assert.equal(takeResetToken({ hash }, history), hash === '#token=' + token ? token : null);
    assert.ok(cleaned);
  }
});

test('recovery uses the existing mailbox and untrimmed Unicode password rules', () => {
  assert.ok(emailError('bad@localhost'));
  assert.equal(emailError('user@example.test'), '');
  assert.ok(passwordError('😀'.repeat(7)));
  assert.ok(passwordError('😀'.repeat(18) + 'a'));
  assert.equal(passwordError(' abcdef '), '');
});

test('recovery POSTs only required JSON fields, without Bearer or URL credentials', async t => {
  const email = 'user@example.test';
  const expected = [
    ['/api/auth/forgot-password', { email }],
    ['/api/auth/reset-password', { token: 'fixture', password: ' test password ' }],
  ];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.deepEqual([url, JSON.parse(options.body)], expected.shift());
    assert.equal(options.method, 'POST');
    assert.equal(options.cache, 'no-store');
    assert.equal(options.headers.Authorization, undefined);
    assert.equal(options.headers['Content-Type'], 'application/json');
    return Response.json({ message: 'OK' });
  });
  await requestPasswordReset(email);
  await resetPassword('fixture', ' test password ');
  assert.equal(expected.length, 0);
});

test('verification fragments are stripped even when malformed; only an explicit legacy flag enables the current password field', () => {
  const token = 'cd'.repeat(32);
  for (const suffix of ['', '&existing=1', '&token=another', '&existing=0']) {
    let cleaned = false;
    const result = takeVerification({ hash: '#token=' + token + suffix }, {
      replaceState(state, title, path) {
        cleaned = path === '/verify-email' && state === null && !title;
      },
    });
    assert.ok(cleaned);
    assert.ok(result.token === (['', '&existing=1'].includes(suffix) ? token : undefined));
    assert.equal(result.existing, suffix === '&existing=1');
  }
});
