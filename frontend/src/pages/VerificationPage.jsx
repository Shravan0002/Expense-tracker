import { useEffect, useState } from 'react';
import { ErrorMessage } from '../components/Shared.jsx';
import { resendVerification, verifyEmail } from '../services/api.js';
import { emailError, passwordError } from '../utils/credentials.js';

export function PendingPage({ email = '', requested = false, existing = false }) {
  const [sent, setSent] = useState(requested);
  const [seconds, setSeconds] = useState(requested ? 60 : 0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!seconds) return;
    const timer = setTimeout(() => setSeconds(seconds - 1), 1000);
    return () => clearTimeout(timer);
  }, [seconds]);

  async function submit(event) {
    event.preventDefault();
    if (busy || seconds) return;
    const address = new FormData(event.currentTarget).get('email').trim().toLowerCase();
    const problem = emailError(address);
    if (problem) return setError(problem);
    setBusy(true);
    setError('');
    try {
      await resendVerification(address);
      setSent(true);
      setSeconds(60);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return <>
    <h1>{sent ? 'Check your inbox' : 'Verify your email'}</h1>
    {existing && <p>Before signing in, verify your email using your current password and a link from your inbox.</p>}
    {sent ? <p role="status">If verification is needed, use the latest link within 30 minutes to set your password.
      Check your spam folder too. Already verified? Sign in instead.</p> :
      !existing && <p>Enter the email you used to register. Only the latest verification link will work.</p>}
    <form onSubmit={submit} noValidate>
      <label>Email address
        <input name="email" type="email" autoComplete="email" defaultValue={email} required readOnly={!!email} />
      </label>
      <ErrorMessage message={error} />
      <button className="primary" disabled={busy || seconds > 0}>
        {busy ? 'Requesting link…' : seconds ? 'Resend in ' + seconds + 's' :
          sent ? 'Resend verification email' : 'Send verification email'}
      </button>
    </form>
    <p className="switch"><a className="link" href="/">Back to sign in</a></p>
  </>;
}

export function VerificationPage({ token, existing }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  async function submit(event) {
    event.preventDefault();
    if (!token || busy) return;
    const form = new FormData(event.currentTarget);
    const password = form.get('password');
    const current = existing ? form.get('currentPassword') : undefined;
    const problem = passwordError(password);
    if (problem) return setError(problem);
    if (existing && !current) return setError('Enter your current password.');
    if (password !== form.get('confirm')) return setError('Passwords do not match.');
    setError('');
    setBusy(true);
    try {
      const result = await verifyEmail(token, password, current);
      setMessage(result.message);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return <>
    <h1>{message ? 'Email verified' : 'Verify your email'}</h1>
    {!token ? <ErrorMessage message="This link is incomplete. Reopen the full email link or request another." /> :
      message ? <p className="notice" role="status">{message}</p> : <>
        <p>{existing ? 'Protect your records by confirming your current password and choosing a different one.' :
          'Choose your own password to finish registration. Never use a password someone sent you.'}</p>
        <form onSubmit={submit} noValidate>
          {existing && <label>Current password
            <input name="currentPassword" type="password" autoComplete="current-password" required />
          </label>}
          <label>New password
            <input name="password" type="password" autoComplete="new-password" required />
            <small>At least 8 characters, up to 72 UTF-8 bytes.</small>
          </label>
          <label>Confirm new password
            <input name="confirm" type="password" autoComplete="new-password" required />
          </label>
          <ErrorMessage message={error} />
          <button className="primary" disabled={busy}>{busy ? 'Verifying…' : 'Verify email and set password'}</button>
        </form>
      </>}
    <p className="switch recovery-links">
      {!message && <a className="link" href="/resend-verification">Request a new link</a>}
      <a className="link" href="/">Back to sign in</a>
    </p>
  </>;
}
