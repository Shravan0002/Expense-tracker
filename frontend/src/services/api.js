function retryMessage(header) {
  if (!header) return 'Too many requests. Please try again later.';
  const seconds = /^\d+$/.test(header) ? Number(header) : Math.ceil((Date.parse(header) - Date.now()) / 1000);
  if (!Number.isFinite(seconds)) return 'Too many requests. Please try again later.';
  const wait = Math.max(1, seconds);
  return `Too many requests. Try again in ${wait} second${wait === 1 ? '' : 's'}.`;
}

async function request(path, { method = 'GET', body, token, signal, onUnauthorized } = {}) {
  const headers = { Accept: 'application/json' };
  if (body) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = 'Bearer ' + token;

  let response;
  let data;
  try {
    response = await fetch('/api' + path, {
      method, headers, signal, body: JSON.stringify(body), cache: 'no-store',
    });
    data = await response.json().catch(() => null);
  } catch {
    signal?.throwIfAborted();
    throw new Error('Cannot reach the server. Check your connection and try again.');
  }

  // A late response (even a 401) must never affect a replacement session.
  signal?.throwIfAborted();
  if (response.status === 401 && token) {
    onUnauthorized();
    throw new Error('Session expired.');
  }
  if (response.status === 429) throw new Error(retryMessage(response.headers.get('Retry-After')));
  if (!response.ok) {
    const error = new Error(data?.error || 'The server is unavailable. Please try again.');
    error.status = response.status;
    throw error;
  }
  if (data === null) throw new Error('Unexpected server response. Please try again.');
  return data;
}

export function requestRegistration(email) {
  return request('/auth/register', { method: 'POST', body: { email } });
}

export function login(email, password) {
  return request('/auth/login', { method: 'POST', body: { email, password } });
}

export function resendVerification(email) {
  return request('/auth/resend-verification', { method: 'POST', body: { email } });
}

export function verifyEmail(token, password, currentPassword) {
  return request('/auth/verify-email', { method: 'POST', body: { token, password, currentPassword } });
}

export function requestPasswordReset(email) {
  return request('/auth/forgot-password', { method: 'POST', body: { email } });
}

export function resetPassword(token, password) {
  return request('/auth/reset-password', { method: 'POST', body: { token, password } });
}

export function createExpenseApi(token, onUnauthorized) {
  const controller = new AbortController();
  function send(path, method, body, signal) {
    const lifetime = signal ? AbortSignal.any([controller.signal, signal]) : controller.signal;
    return request(path, { method, body, token, onUnauthorized, signal: lifetime });
  }
  return {
    categories: signal => send('/categories', 'GET', undefined, signal),
    saveCategory: (id, name) => send(id ? '/categories/' + id : '/categories', id ? 'PUT' : 'POST', { name }),
    removeCategory: id => send('/categories/' + id, 'DELETE'),
    list: () => send('/expenses'),
    report: (month, signal) => send('/reports/' + encodeURIComponent(month), 'GET', undefined, signal),
    setBudget: (month, amount) => send('/budgets/' + encodeURIComponent(month), 'PUT', { amount }),
    get: id => send('/expenses/' + id),
    save: (id, { description, amount, category, date }) =>
      send(id ? '/expenses/' + id : '/expenses', id ? 'PUT' : 'POST', { description, amount, category, date }),
    remove: id => send('/expenses/' + id, 'DELETE'),
    cancel: () => controller.abort(),
  };
}
