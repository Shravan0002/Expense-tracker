import { useEffect, useState } from 'react';
import { Brand, ErrorMessage, Icon } from '../components/Shared.jsx';
import ExpenseForm from '../components/ExpenseForm.jsx';
import ExpenseList from '../components/ExpenseList.jsx';
import ConfirmDialog from '../components/ConfirmDialog.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import MonthlySummary from '../components/MonthlySummary.jsx';
import Analytics from '../components/Analytics.jsx';
import { todayInIndia } from '../utils/expenses.js';
import { adjacentMonth, monthLabel } from '../utils/report.js';
import { downloadReport } from '../utils/csv.js';

function Navbar({ user, logout }) {
  return <header>
    <nav className="container">
      <Brand />
      <span className="account">{user.email}</span>
      <button className="secondary" onClick={logout}><Icon name="logout" />Log out</button>
    </nav>
  </header>;
}

function MonthPicker({ month, change, busy }) {
  return <div className="picker">
    <button className="icon-button" aria-label="Previous month" disabled={busy || month === '0001-01'}
      onClick={() => change(adjacentMonth(month, -1))}><Icon name="left" /></button>
    <input aria-label="Report month" type="month" min="0001-01" max="9999-12" value={month}
      disabled={busy} onChange={event => {
        const value = event.target.value;
        if (/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(value)) change(value);
      }} />
    <button className="icon-button" aria-label="Next month" disabled={busy || month === '9999-12'}
      onClick={() => change(adjacentMonth(month, 1))}><Icon name="right" /></button>
  </div>;
}

export default function Dashboard() {
  const { session } = useAuth();
  const { api } = session;
  const [month, setMonth] = useState(() => todayInIndia().slice(0, 7));
  const [categories, setCategories] = useState([]);
  const [report, setReport] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [loadError, setLoadError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(null);
  const [budgetOpen, setBudgetOpen] = useState(false);
  const [deleting, setDeleting] = useState(null);
  const [pending, setPending] = useState('');
  const [notice, setNotice] = useState('');
  const [exportStatus, setExportStatus] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([api.report(month, controller.signal), api.categories(controller.signal)]).then(([data, labels]) => {
      if (controller.signal.aborted) return;
      setCategories(labels);
      setReport(data);
      setRefreshing(false);
    }).catch(err => {
      if (controller.signal.aborted) return;
      setLoadError(err.message);
      setRefreshing(false);
      setReport(null);
    });
    return () => controller.abort();
  }, [api, month, attempt]);

  function changeMonth(value) {
    if (pending || value === month) return;
    setExportStatus('');
    setMonth(value);
    setReport(null);
    setEditing(null);
    setBudgetOpen(false);
    setNotice('');
    setError('');
    setLoadError('');
  }

  function refresh() {
    setExportStatus('');
    setLoadError('');
    setRefreshing(true);
    setAttempt(current => current + 1);
  }

  function exportCsv() {
    try {
      downloadReport(report);
      setExportStatus(report.expenses.length ? 'dates' : 'empty');
    } catch (err) {
      setExportStatus(err instanceof RangeError ? 'invalid-date' : 'error');
    }
  }

  async function run(action, operation) {
    if (pending || refreshing) return;
    setPending(action);
    setError('');
    setNotice('');
    try {
      await operation();
      // Never patch a filtered list or a single chart. Re-read the entire snapshot;
      // unselected months are fetched fresh on entry, including after a date edit.
      if (action !== 'edit') refresh();
      return true;
    } catch (err) {
      if (err.name !== 'AbortError') setError(err.message);
      return false;
    } finally {
      setPending('');
    }
  }

  function edit(id) {
    run('edit', async () => setEditing(await api.get(id)));
  }

  function save(fields) {
    return run('save', async () => {
      const row = await api.save(editing?.id, fields);
      setEditing(null);
      const destination = row.date.slice(0, 7);
      setNotice(destination !== month ? 'Expense saved in ' + monthLabel(destination) + '.'
        : editing ? 'Expense updated.' : 'Expense added.');
    });
  }

  async function saveCategory(item, name) {
    const result = name ? await api.saveCategory(item?.id, name) : await api.removeCategory(item.id);
    setError('');
    setNotice(!name ? 'Category deleted.' : item ? 'Category renamed.' : 'Category created.');
    refresh();
    return result;
  }

  function saveBudget(amount) {
    run('budget', async () => {
      await api.setBudget(month, amount);
      setBudgetOpen(false);
      setNotice('Budget saved.');
    });
  }

  function remove() {
    run('delete', async () => {
      await api.remove(deleting.id);
      if (editing?.id === deleting.id) setEditing(null);
      setDeleting(null);
      setNotice('Expense deleted.');
    });
  }

  const busy = pending || (refreshing ? 'refresh' : '');
  const expensePending = busy || (budgetOpen ? 'budget' : '');
  return <>
    <Navbar user={session.user} logout={session.logout} />
    <main className="container dashboard">
      <div className="toolbar">
        <h1>Monthly report</h1>
        <MonthPicker month={month} change={changeMonth} busy={!!pending} />
        <button className="secondary export" disabled={!report || !!busy}
          title="Export all transactions for the selected month" onClick={exportCsv}>
          <Icon name="download" />Export CSV
        </button>
      </div>
      {exportStatus === 'error' && <ErrorMessage message="Could not download the CSV. Please try again." />}
      {exportStatus === 'invalid-date' && <ErrorMessage
        message="CSV not exported. Check that every expense has a valid date in this month." />}
      {exportStatus === 'dates' && <p className="export-tip" role="status">
        If Excel shows ####, double-click the divider between columns E and F to widen Date.
        To keep YYYY-MM-DD, import the Date column as Text.
      </p>}
      {exportStatus === 'empty' && <p className="export-tip" role="status">No expenses this month. The CSV contains only column headings.</p>}
      {loadError ? (
        <div className="card">
          {notice && <p>{notice}</p>}
          <ErrorMessage message={loadError} />
          <button className="secondary" onClick={refresh}>Try again</button>
        </div>
      ) : !report ? <p role="status">Loading monthly report…</p> : (
        <>
          <MonthlySummary report={report} editing={budgetOpen} pending={busy} error={error}
            open={() => { setBudgetOpen(true); setError(''); setNotice(''); }}
            cancel={() => { setBudgetOpen(false); setError(''); }} save={saveBudget} />
          <Analytics report={report} />
          <div className="workspace">
            <ExpenseForm categories={categories} saveCategory={saveCategory} editing={editing} month={month} save={save} pending={expensePending}
              cancel={() => { setEditing(null); setError(''); }} error={!budgetOpen && !deleting && error}
              notice={refreshing ? 'Updating report…' : notice} />
            <ExpenseList categories={categories} expenses={report.expenses} edit={edit} pending={expensePending}
              askDelete={item => { setError(''); setNotice(''); setDeleting(item); }} />
          </div>
          {deleting && <ConfirmDialog item={deleting} confirm={remove} busy={pending === 'delete'}
            error={error} cancel={() => { setDeleting(null); setError(''); }} />}
        </>
      )}
    </main>
  </>;
}
