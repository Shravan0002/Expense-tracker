// Mirror the API's ASCII mailbox rules; the server is still authoritative.
export function emailError(email) {
  const [local, domain, extra] = email.split('@');
  if (email.length > 254 || !local || local.length > 64 || !domain || extra !== undefined ||
      local.startsWith('.') || local.endsWith('.') || local.includes('..') ||
      !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/.test(local) || !domain.includes('.') ||
      domain.split('.').some(label => !/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) {
    return 'Enter a valid email address.';
  }
  return '';
}

export function credentialError(email, password) {
  return emailError(email) || passwordError(password);
}

export function passwordError(password) {
  if (!password.isWellFormed() || [...password].length < 8 || new TextEncoder().encode(password).length > 72) {
    return 'Password must be at least 8 characters and at most 72 UTF-8 bytes.';
  }
  return '';
}
