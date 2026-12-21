import { useEffect, useState } from 'react';
import { Brand, ErrorMessage, Icon } from '../components/Shared.jsx';
import ExpenseForm from '../components/ExpenseForm.jsx';
import ExpenseList from '../components/ExpenseList.jsx';
import ConfirmDialog from '../components/ConfirmDialog.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { limitPaise, money, totalPaise } from '../utils/expenses.js';

function Navbar({ user, logout }) {
  return <header>
    <nav className="container">
      <Brand />
      <span className="account">{user.email}</span>
      <button className="secondary" onClick={logout}><Icon name="logout" />Log out</button>
    </nav>
  </header>;
}

function SummaryCards({ spent, count }) {
  return <section className="summary" aria-label="All expenses">
    <div className="card featured"><span><Icon name="rupee" />Total spending</span><strong>{money(spent)}</strong></div>
    <div className="card"><span><Icon name="receipt" />Total expenses</span><strong>{count}</strong></div>
    <div className="card"><span><Icon name="wallet" />Balance left</span>
      <strong>{money(limitPaise - spent)}</strong><small>of {money(limitPaise)} · fixed limit</small>
    </div>
  </section>;
}

export default function Dashboard() {
  const { session } = useAuth();
  const { api } = session;
  const [expenses, setExpenses] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const [pending, setPending] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let active = true;
    api.list().then(rows => {
      if (active) setExpenses(rows);
    }).catch(err => {
      if (active) setError(err.message);
    });
    return () => { active = false; };
  }, [api, attempt]);

  async function run(action, operation) {
    if (pending) return;
    setPending(action);
    setError('');
    setNotice('');
    try {
      await operation();
      return true;
    } catch (err) {
      if (err.name !== 'AbortError') setError(err.message);
      return false;
    } finally {
      setPending('');
    }
  }

  function edit(id) {
    run('edit', async () => {
      const row = await api.get(id);
      setEditing(row);
    });
  }

  function save(fields) {
    return run('save', async () => {
      const row = await api.save(editing?.id, fields);
      setExpenses(current => [row, ...current.filter(item => item.id !== row.id)]);
      setEditing(null);
      setNotice(editing ? 'Expense updated.' : 'Expense added.');
    });
  }

  function remove() {
    run('delete', async () => {
      await api.remove(deleting.id);
      setExpenses(current => current.filter(item => item.id !== deleting.id));
      if (editing?.id === deleting.id) setEditing(null);
      setDeleting(null);
      setNotice('Expense deleted.');
    });
  }

  const spent = expenses && totalPaise(expenses);
  return <>
    <Navbar user={session.user} logout={session.logout} />
    <main className="container dashboard">
      <h1>Overview</h1>
      {!expenses ? error ? (
        <div className="card">
          <ErrorMessage message={error} />
          <button className="secondary" onClick={() => { setError(''); setAttempt(attempt + 1); }}>Try again</button>
        </div>
      ) : <p role="status">Loading expenses…</p> : (
        <>
          <SummaryCards spent={spent} count={expenses.length} />
          <div className="workspace">
            <ExpenseForm editing={editing} available={limitPaise - spent} save={save} pending={pending}
              cancel={() => { setEditing(null); setError(''); }} error={!deleting && error} notice={notice} />
            <ExpenseList expenses={expenses} edit={edit} pending={pending}
              askDelete={item => { setError(''); setNotice(''); setDeleting(item); }} />
          </div>
          {deleting && <ConfirmDialog item={deleting} confirm={remove} busy={pending === 'delete'}
            error={error} cancel={() => { setDeleting(null); setError(''); }} />}
        </>
      )}
    </main>
  </>;
}
