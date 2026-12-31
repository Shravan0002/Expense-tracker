// The fragment never goes to the HTTP server. Remove it from browser history too.
export function takeResetToken(location, history) {
  const match = /^#token=([a-f0-9]{64})$/.exec(location.hash);
  history.replaceState(null, '', '/reset-password');
  return match?.[1] ?? null;
}

export function takeVerification(location, history) {
  const match = /^#token=([a-f0-9]{64})(&existing=1)?$/.exec(location.hash);
  history.replaceState(null, '', '/verify-email');
  return { token: match?.[1], existing: !!match?.[2] };
}
