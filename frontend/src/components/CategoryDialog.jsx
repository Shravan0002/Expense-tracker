import { useEffect, useRef, useState } from 'react';
import { categoryError } from '../utils/expenses.js';
import { ErrorMessage } from './Shared.jsx';

export default function CategoryDialog({ initial, items, save, close }) {
  const dialog = useRef(null);
  const [mode, setMode] = useState(initial);
  const [item, setItem] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const removing = mode === 'delete';

  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);

  function choose(action, category) {
    setItem(category);
    setMode(action);
  }

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    const name = removing ? null : new FormData(event.currentTarget).get('name').trim();
    const problem = !removing && categoryError(name);
    if (problem) return setError(problem);
    setBusy(true);
    setError('');
    try {
      await save(item, name);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return <dialog ref={dialog} className="category-dialog" aria-labelledby="category-title"
    onCancel={event => { event.preventDefault(); if (!busy) close(); }}>
    <h2 id="category-title">{mode === 'manage' ? 'Manage categories' :
      removing ? 'Delete category?' : item ? 'Rename category' : 'Create custom category'}</h2>
    {mode === 'manage' ? <>
      <p>Default categories are shared and cannot be changed.</p>
      <ul>{items.map(category => <li key={category.id}>
        <span>{category.name}</span>
        <button className="link" aria-label={'Rename ' + category.name} onClick={() => choose('rename', category)}>Rename</button>
        <button className="danger" aria-label={'Delete ' + category.name} onClick={() => choose('delete', category)}>Delete</button>
      </li>)}</ul>
      <div>
        <button className="secondary" onClick={close}>Close</button>
        <button className="primary" onClick={() => choose('create')}>Create category</button>
      </div>
    </> : <form onSubmit={submit} noValidate>
      {removing ? <p>Delete “{item.name}”? Only unused categories can be deleted.</p> :
        <label>Category name
          <input name="name" autoFocus required defaultValue={item?.name ?? ''} disabled={busy} />
          <small>{item ? 'Renaming updates expenses in every month.' : '1–50 characters. Only you can use this category.'}</small>
        </label>}
      <ErrorMessage message={error} />
      <div>
        <button autoFocus={removing} type="button" className="secondary" onClick={close} disabled={busy}>Cancel</button>
        <button className={removing ? 'destructive' : 'primary'} disabled={busy}>
          {busy ? 'Please wait…' : removing ? 'Delete' : item ? 'Save name' : 'Create category'}
        </button>
      </div>
    </form>}
  </dialog>;
}
