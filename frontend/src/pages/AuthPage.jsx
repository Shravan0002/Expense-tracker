import { useState } from 'react';
import { useAuth } from '../context/AuthContext.jsx';
import { credentialError } from '../utils/credentials.js';
import { Brand, ErrorMessage, Icon } from '../components/Shared.jsx';
import wallet from '../wallet.svg';

export default function AuthPage() {
  const { signIn, expired } = useAuth();
  const [register, setRegister] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const email = form.get('email').trim().toLowerCase();
    const password = form.get('password');
    const problem = credentialError(email, password);
    setError(problem);
    if (problem) return;
    setBusy(true);
    try {
      await signIn(register, email, password);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  function switchPage() {
    setRegister(!register);
    setError('');
    setShowPassword(false);
  }

  return (
    <main className="auth">
      <aside className="intro">
        <Brand />
        <div className="intro-content">
          <img src={wallet} alt="" />
          <p>Your spending,<br /><em>in one place.</em></p>
        </div>
      </aside>
      <section className="access">
        <div className="access-inner">
          <h1>{register ? 'Create an account' : 'Welcome back'}</h1>
          <p>{register ? 'Start tracking your everyday expenses.' : 'Sign in to your Expense Tracker account.'}</p>
          {expired && !register && <p className="notice" role="status">Your session expired. Sign in again.</p>}
          <form key={String(register)} noValidate onSubmit={submit}>
            <label>Email address
              <input type="email" name="email" autoComplete="email" placeholder="you@example.com" required />
            </label>
            <div>
              <label htmlFor="password">Password</label>
              <div className="password">
                <input type={showPassword ? 'text' : 'password'} name="password" id="password"
                  autoComplete={register ? 'new-password' : 'current-password'} required
                  placeholder={register ? 'Create a password' : 'Enter your password'} />
                <button type="button" className="icon-button" onClick={() => setShowPassword(!showPassword)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}>
                  <Icon name={showPassword ? 'hidden' : 'eye'} />
                </button>
              </div>
              {register && <small>At least 8 characters, up to 72 UTF-8 bytes.</small>}
            </div>
            <ErrorMessage message={error} />
            <button className="primary" disabled={busy}>
              {busy ? (register ? 'Creating account…' : 'Signing in…') : (register ? 'Create account' : 'Sign in')}
              <Icon name="arrow" />
            </button>
          </form>
          <p className="switch">{register ? 'Already have an account?' : 'New to Expense Tracker?'}{' '}
            <button className="link" disabled={busy} onClick={switchPage}>{register ? 'Sign in' : 'Create account'}</button>
          </p>
          <p className="session-note"><Icon name="lock" /> Refreshing the page signs you out.</p>
        </div>
      </section>
    </main>
  );
}
