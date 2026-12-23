import { useEffect, useRef, useState } from 'react';
import { categories, expenseError, todayInIndia } from '../utils/expenses.js';
import { ErrorMessage, Icon } from './Shared.jsx';

function blankExpense(month) {
  const today = todayInIndia();
  return { description: '', amount: '', category: categories[0], date: month === today.slice(0, 7) ? today : month + '-01' };
}

export default function ExpenseForm({ editing, month, save, pending, cancel, error, notice }) {
  const description = useRef(null);
  const [fields, setFields] = useState(() => blankExpense(month));
  const [problem, setProblem] = useState('');

  useEffect(() => {
    setFields(editing || blankExpense(month));
    setProblem('');
    if (editing) description.current.focus();
  }, [editing, month]);

  function change(event) {
    const { name, value } = event.target;
    setFields({ ...fields, [name]: value });
    setProblem('');
  }

  async function submit(event) {
    event.preventDefault();
    const message = expenseError(fields);
    setProblem(message);
    if (message || pending) return;
    const saved = await save({ ...fields, description: fields.description.trim() });
    if (saved) setFields(blankExpense(month));
  }

  return <section className="card editor">
    <h2>{editing ? 'Edit expense' : 'Add expense'}</h2>
    <form onSubmit={submit} noValidate>
      <label>Description
        <input ref={description} name="description" value={fields.description} onChange={change}
          maxLength={80} placeholder="e.g. Lunch with friends" required disabled={!!pending} />
      </label>
      <div className="pair">
        <label>Amount (₹)
          <input name="amount" inputMode="decimal" value={fields.amount} onChange={change}
            placeholder="0.00" required disabled={!!pending} />
        </label>
        <label>Date
          <input type="date" name="date" max={todayInIndia()} value={fields.date} onChange={change}
            required disabled={!!pending} />
        </label>
      </div>
      <label>Category
        <select name="category" value={fields.category} onChange={change} disabled={!!pending}>
          {categories.map(name => <option key={name}>{name}</option>)}
        </select>
      </label>
      <ErrorMessage message={problem || error} />
      <button className="primary" disabled={!!pending}>
        <Icon name={editing ? 'edit' : 'plus'} />
        {pending === 'save' ? 'Saving…' : editing ? 'Save changes' : 'Add expense'}
      </button>
      {editing && <button className="link" type="button" disabled={!!pending} onClick={cancel}>Cancel edit</button>}
    </form>
    <div className="status" role="status">{pending === 'edit' ? 'Loading expense…' : notice}</div>
  </section>;
}
