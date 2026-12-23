import { useState } from 'react';
import { amountError } from '../utils/expenses.js';
import { budgetStatus, inr, monthLabel } from '../utils/report.js';
import { ErrorMessage, Icon } from './Shared.jsx';

function BudgetForm({ report, save, cancel, pending, error }) {
  const [amount, setAmount] = useState(report.budget ?? '');
  const [problem, setProblem] = useState('');

  function submit(event) {
    event.preventDefault();
    const message = amountError(amount);
    setProblem(message);
    if (!message && !pending) save(amount);
  }

  return <form className="budget-form" onSubmit={submit} noValidate>
    <label>Budget for {monthLabel(report.month)} (₹)
      <input name="budget" inputMode="decimal" autoFocus required placeholder="0.00"
        value={amount} disabled={!!pending} onChange={e => { setAmount(e.target.value); setProblem(''); }} />
    </label>
    <button className="primary" disabled={!!pending}>{pending === 'budget' ? 'Saving…' : 'Save budget'}</button>
    <button type="button" className="link" disabled={!!pending} onClick={cancel}>Cancel</button>
    <ErrorMessage message={problem || error} />
  </form>;
}

export default function MonthlySummary({ report, editing, open, ...actions }) {
  const status = budgetStatus(report);
  return <section className="summary" aria-label="Monthly summary">
    <div className="card featured">
      <span><Icon name="rupee" />Monthly spending</span><strong>{inr(report.spent)}</strong>
    </div>
    <div className="card">
      <span><Icon name="receipt" />Transactions</span><strong>{report.transactions}</strong>
    </div>
    <div className={'card budget ' + (status?.warning || '')}>
      {editing ? <BudgetForm report={report} {...actions} /> : <>
        <div className="budget-heading">
          <span><Icon name="wallet" />Monthly budget</span>
          <button className="link" disabled={!!actions.pending} onClick={open}>
            <Icon name={status ? 'edit' : 'plus'} />{status ? 'Edit budget' : 'Set budget'}
          </button>
        </div>
        {status ? <>
          <div className="balance" role="status">
            <b>{inr(report.budget)}</b>
            <span>{status.warning === 'near' && 'Near limit · '}{status.text}</span>
          </div>
          <div className="usage">
            <progress max="100" value={Math.min(status.percent, 100)} aria-label="Monthly budget used"
              aria-valuetext={status.percent + '% used'} />
            <b>{status.percent}% used</b>
          </div>
        </> : <><b className="unset">No budget set</b><small>You can still record expenses this month.</small></>}
      </>}
    </div>
  </section>;
}
