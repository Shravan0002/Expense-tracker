import { useEffect, useRef } from 'react';
import { money, paise } from '../utils/expenses.js';
import { ErrorMessage } from './Shared.jsx';

export default function ConfirmDialog({ item, confirm, cancel, busy, error }) {
  const dialog = useRef(null);
  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);

  function dismiss(event) {
    event.preventDefault();
    if (!busy) cancel();
  }

  return <dialog ref={dialog} aria-labelledby="confirm-title" aria-describedby="confirm-description"
    onCancel={dismiss} onKeyDown={event => { if (event.key === 'Escape') dismiss(event); }}>
    <h2 id="confirm-title">Delete expense?</h2>
    <p id="confirm-description">Remove “{item.description}” ({money(paise(item.amount))})? This cannot be undone.</p>
    <ErrorMessage message={error} />
    <div>
      <button className="secondary" disabled={busy} onClick={cancel}>Cancel</button>
      <button className="destructive" disabled={busy} onClick={confirm}>{busy ? 'Deleting…' : 'Delete'}</button>
    </div>
  </dialog>;
}
