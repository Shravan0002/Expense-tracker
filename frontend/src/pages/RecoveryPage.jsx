import { useState } from 'react';
import { ErrorMessage, Icon } from '../components/Shared.jsx';
import { requestPasswordReset, resetPassword } from '../services/api.js';
import { emailError, passwordError } from '../utils/credentials.js';

export default function RecoveryPage({ reset, token }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const missing = reset && !token;

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const email = form.get('email')?.trim().toLowerCase();
    const password = form.get('password');
    const problem = reset ? passwordError(password) : emailError(email);
    if (problem) return setError(problem);
    if (reset && password !== form.get('confirm')) return setError('Passwords do not match.');
    setBusy(true);
    setError('');
    try {
      const result = reset ? await resetPassword(token, password) : await requestPasswordReset(email);
      setMessage(result.message);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return <>
    <h1>{reset ? 'Reset password' : 'Forgot password?'}</h1>
    {missing ? <ErrorMessage message="Open the full link from your email or request a new one." /> :
      message ? <p className="notice" role="status">{message}</p> :
        <>
          <p>{reset ? 'Choose a new password for your account.' :
            'Password reset is available only after email verification. Enter your verified account email.'}</p>
          <form noValidate onSubmit={submit}>
            {reset ? <>
              <label>New password
                <input type="password" name="password" autoComplete="new-password" required />
                <small>At least 8 characters, up to 72 UTF-8 bytes.</small>
              </label>
              <label>Confirm new password
                <input type="password" name="confirm" autoComplete="new-password" required />
              </label>
            </> : <label>Email address
              <input type="email" name="email" autoComplete="email" placeholder="you@example.com" required />
            </label>}
            <ErrorMessage message={error} />
            <button className="primary" disabled={busy}>
              {busy ? 'Please wait…' : reset ? 'Reset password' : 'Send reset link'} <Icon name="arrow" />
            </button>
          </form>
        </>}
    <p className="switch recovery-links">
      {!reset && <a className="link" href="/resend-verification">Verify your email first</a>}
      {reset && !message && <a className="link" href="/forgot-password">Request a new link</a>}
      <a className="link" href="/">Back to sign in</a>
    </p>
  </>;
}
