import { useEffect, useRef, useState } from 'react';
import CategoryDialog from './CategoryDialog.jsx';
import { expenseError, todayInIndia } from '../utils/expenses.js';
import { ErrorMessage, Icon } from './Shared.jsx';

function blankExpense(month) {
  const today = todayInIndia();
  return { description: '', amount: '', category: 'Food', date: month === today.slice(0, 7) ? today : month + '-01' };
}

export default function ExpenseForm({ categories, saveCategory, editing, month, save, pending, cancel, error, notice }) {
  const [dialog, setDialog] = useState('');
  const description = useRef(null);
  const [fields, setFields] = useState(() => blankExpense(month));
  const [problem, setProblem] = useState('');

  useEffect(() => {
    setFields(editing || blankExpense(month));
    setProblem('');
    if (editing) description.current.focus();
  }, [editing, month]);

  async function updateCategory(item, name) {
    const result = await saveCategory(item, name);
    if (!item || fields.category === item.name) {
      setFields(current => ({ ...current, category: result.name ?? 'Food' }));
    }
    setProblem('');
    setDialog('');
  }

  function change(event) {
    const { name, value } = event.target;
    if (name === 'category' && !value) return setDialog('create');
    setFields({ ...fields, [name]: value });
    setProblem('');
  }

  async function submit(event) {
    event.preventDefault();
    const message = expenseError(fields, categories.map(item => item.name));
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
      <div>
        <div className="category-heading">
          <label htmlFor="expense-category">Category</label>
          <button type="button" className="link" disabled={!!pending} onClick={() => setDialog('manage')}>Manage categories</button>
        </div>
        <select id="expense-category" name="category" value={fields.category} onChange={change} disabled={!!pending}>
          {categories.map(({ name }) => <option key={name} value={name}>{name}</option>)}
          <option value="">+ Create custom category</option>
        </select>
      </div>
      <ErrorMessage message={problem || error} />
      <button className="primary" disabled={!!pending}>
        <Icon name={editing ? 'edit' : 'plus'} />
        {pending === 'save' ? 'Saving…' : editing ? 'Save changes' : 'Add expense'}
      </button>
      {editing && <button className="link" type="button" disabled={!!pending} onClick={cancel}>Cancel edit</button>}
    </form>
    {dialog && <CategoryDialog initial={dialog} items={categories.filter(item => !item.isDefault)}
      save={updateCategory} close={() => setDialog('')} />}
    <div className="status" role="status">{pending === 'edit' ? 'Loading expense…' : notice}</div>
  </section>;
}
