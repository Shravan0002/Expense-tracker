import { useState } from 'react';
import { categories as defaults, defaultFilters, formatDate, money, paise, visibleExpenses } from '../utils/expenses.js';
import { Icon } from './Shared.jsx';

function ExpenseFilters({ categories, filters, setFilters }) {
  function change(event) {
    setFilters({ ...filters, [event.target.name]: event.target.value });
  }
  return <div className="filters">
    <label className="search">
      <Icon name="search" />
      <input type="search" aria-label="Search description or category" name="search" placeholder="Search description or category"
        value={filters.search} onChange={change} />
    </label>
    <select aria-label="Filter by category" name="category" value={filters.category} onChange={change}>
      <option value="">All categories</option>
      {categories.map(({ name }) => <option key={name} value={name}>{name}</option>)}
    </select>
    <select aria-label="Sort expenses" name="sort" value={filters.sort} onChange={change}>
      <option value="latest">Latest first</option>
      <option value="oldest">Oldest first</option>
      <option value="high">Highest amount</option>
      <option value="low">Lowest amount</option>
    </select>
  </div>;
}

function ExpenseItem({ item, edit, askDelete, pending }) {
  return <li>
    <div className="details">
      <strong>{item.description}</strong>
      <div><span className={defaults.includes(item.category) ? 'tag ' + item.category : 'tag'}>{item.category}</span>
        <time dateTime={item.date}>{formatDate(item.date)}</time>
      </div>
    </div>
    <strong className="amount">{money(paise(item.amount))}</strong>
    <div className="actions">
      <button className="icon-button" aria-label={'Edit ' + item.description} title="Edit"
        disabled={!!pending} onClick={() => edit(item.id)}><Icon name="edit" /></button>
      <button className="icon-button danger" aria-label={'Delete ' + item.description} title="Delete"
        disabled={!!pending} onClick={() => askDelete(item)}><Icon name="delete" /></button>
    </div>
  </li>;
}

export default function ExpenseList({ expenses, categories, ...actions }) {
  const [filters, setFilters] = useState(defaultFilters);
  const active = categories.some(item => item.name === filters.category) ? filters : { ...filters, category: '' };
  const items = visibleExpenses(expenses, active);
  return <section className="card ledger">
    <h2>Expenses <span className="count">{items.length}</span></h2>
    <ExpenseFilters categories={categories} filters={active} setFilters={setFilters} />
    {items.length ? (
      <ul>{items.map(item => <ExpenseItem key={item.id} item={item} {...actions} />)}</ul>
    ) : (
      <div className="empty" role="status">
        <Icon name={expenses.length ? 'search' : 'receipt'} />
        <strong>{expenses.length ? 'No matching expenses' : 'No expenses yet'}</strong>
        {expenses.length ? <button className="link" onClick={() => setFilters(defaultFilters)}>Clear filters</button>
          : <p>Add your first expense to see it here.</p>}
      </div>
    )}
  </section>;
}
