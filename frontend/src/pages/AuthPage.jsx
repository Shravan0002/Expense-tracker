import { useState } from 'react';
import { useAuth } from '../context/AuthContext.jsx';
import { credentialError, emailError } from '../utils/credentials.js';
import { Brand, ErrorMessage, Icon } from '../components/Shared.jsx';
import wallet from '../wallet.svg';
import RecoveryPage from './RecoveryPage.jsx';
import { requestRegistration } from '../services/api.js';
import { VerificationPage, PendingPage } from './VerificationPage.jsx';
import { takeResetToken, takeVerification } from '../utils/recovery.js';

// Read once outside React: StrictMode can run component initializers twice.
const page = location.pathname.toLowerCase().replace(/\/$/, '');
const reset = page === '/reset-password';
const forgot = page === '/forgot-password';
const verification = page === '/verify-email' ? takeVerification(location, history) : null;
const resetToken = reset ? takeResetToken(location, history) : null;

function SignInForm() {
  const { signIn, expired } = useAuth();
  const [pending, setPending] = useState(null);
  const [register, setRegister] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const email = form.get('email').trim().toLowerCase();
    const password = register ? undefined : form.get('password');
    const problem = register ? emailError(email) : credentialError(email, password);
    setError(problem);
    if (problem) return;
    setBusy(true);
    try {
      if (register) {
        await requestRegistration(email);
        setPending({ email, requested: true });
      } else {
        await signIn(email, password);
      }
    } catch (err) {
      if (!register && err.status === 403) setPending({ email, existing: true });
      else setError(err.message);
      setBusy(false);
    }
  }

  if (pending) return <PendingPage {...pending} />;

  function switchPage() {
    setRegister(!register);
    setError('');
    setShowPassword(false);
  }

  return (
    <>
      <h1>{register ? 'Create an account' : 'Welcome back'}</h1>
      <p>{register ? 'We’ll email you a link to create and confirm your password. The link expires in 30 minutes.' : 'Sign in to your Expense Tracker account.'}</p>
      {expired && !register && <p className="notice" role="status">Your session expired. Sign in again.</p>}
      <form key={String(register)} noValidate onSubmit={submit}>
        <label>Email address
          <input type="email" name="email" autoComplete="email" placeholder="you@example.com" required />
        </label>
        {!register && <div>
          <label htmlFor="password">Password</label>
          <div className="password">
            <input type={showPassword ? 'text' : 'password'} name="password" id="password"
              autoComplete="current-password" required placeholder="Enter your password" />
            <button type="button" className="icon-button" onClick={() => setShowPassword(!showPassword)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}>
              <Icon name={showPassword ? 'hidden' : 'eye'} />
            </button>
          </div>
          <a className="link forgot" href="/forgot-password">Forgot password?</a>
        </div>}
        <ErrorMessage message={error} />
        <button className="primary" disabled={busy}>
          {busy ? (register ? 'Requesting link…' : 'Signing in…') : (register ? 'Send verification link' : 'Sign in')}
          <Icon name="arrow" />
        </button>
      </form>
      <p className="switch">{register ? 'Already have an account?' : 'New to Expense Tracker?'}{' '}
        <button className="link" disabled={busy} onClick={switchPage}>{register ? 'Sign in' : 'Create account'}</button>
      </p>
      {!register && <p className="switch verification-link"><a className="link" href="/resend-verification">Need a verification link?</a></p>}
      <p className="session-note"><Icon name="lock" /> Refreshing the page signs you out.</p>
    </>
  );
}

export default function AuthPage() {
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
          {verification ? <VerificationPage {...verification} /> :
            page === '/resend-verification' ? <PendingPage /> :
            reset || forgot ? <RecoveryPage reset={reset} token={resetToken} /> : <SignInForm />}
        </div>
      </section>
    </main>
  );
}
