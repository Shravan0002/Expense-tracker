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
  if (!response.ok) throw new Error(data?.error || 'The server is unavailable. Please try again.');
  if (data === null) throw new Error('Unexpected server response. Please try again.');
  return data;
}

export function authenticate(register, email, password) {
  return request(register ? '/auth/register' : '/auth/login', {
    method: 'POST', body: { email, password },
  });
}

export function createExpenseApi(token, onUnauthorized) {
  const controller = new AbortController();
  function send(suffix = '', method, body) {
    return request('/expenses' + suffix, {
      method, body, token, onUnauthorized, signal: controller.signal,
    });
  }
  return {
    list: () => send(),
    get: id => send('/' + id),
    save: (id, { description, amount, category, date }) =>
      send(id ? '/' + id : '', id ? 'PUT' : 'POST', { description, amount, category, date }),
    remove: id => send('/' + id, 'DELETE'),
    cancel: () => controller.abort(),
  };
}
