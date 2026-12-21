import { createContext, useContext, useEffect, useState } from 'react';
import { authenticate, createExpenseApi } from '../services/api.js';

const AuthContext = createContext(null);

export function useAuth() {
  return useContext(AuthContext);
}

export function AuthProvider({ children }) {
  const [session, setSession] = useState(null);
  const [expired, setExpired] = useState(false);

  async function signIn(register, email, password) {
    const { user, token } = await authenticate(register, email, password);
    // Read exp only for the idle UI timer. Express verifies every protected request.
    const payload = token.split('.')[1].replaceAll('-', '+').replaceAll('_', '/');
    const expiresAt = JSON.parse(atob(payload)).exp * 1000;
    function endSession(timedOut) {
      api.cancel();
      setExpired(timedOut);
      setSession(null);
    }
    const api = createExpenseApi(token, () => endSession(true));
    setExpired(false);
    setSession({ user, api, expiresAt, logout: () => endSession(false), expire: () => endSession(true) });
  }

  useEffect(() => {
    if (!session) return;
    let timer;
    function checkExpiry() {
      const remaining = session.expiresAt - Date.now();
      if (remaining <= 0) session.expire();
      else timer = setTimeout(checkExpiry, Math.min(remaining, 2_147_483_647));
    }
    checkExpiry();
    return () => clearTimeout(timer);
  }, [session]);

  return (
    <AuthContext.Provider value={{ session, signIn, expired }}>
      {children}
    </AuthContext.Provider>
  );
}
