import { reportPaise, inr, monthLabel, share } from '../utils/report.js';

const colors = { Food: '#da9029', Travel: '#3882b9', Shopping: '#8972c7', Bills: '#128668', Other: '#788b91' };

function categoryColor(name) {
  if (Object.hasOwn(colors, name)) return colors[name];
  let hash = 0;
  for (const letter of name) hash = (hash * 31 + letter.codePointAt(0)) >>> 0;
  return 'hsl(' + (hash % 360) + ' 55% 42%)';
}

function Categories({ categories, spent }) {
  let start = 0;
  const slices = categories.map(({ category, amount }) => {
    const color = categoryColor(category);
    const percent = share(reportPaise(amount), reportPaise(spent), true);
    const segment = `${color} ${start}% ${start + percent}%`;
    start += percent;
    return { category, amount, color, percent, segment };
  });

  return <section className="card breakdown" aria-labelledby="category-heading">
    <h2 id="category-heading">Spending by category</h2>
    <div className="distribution">
      <div aria-hidden="true" className="donut" style={slices.length ? {
        background: 'conic-gradient(' + slices.map(item => item.segment).join(',') + ')',
      } : undefined}>
        <div><b>{slices.length}</b>{slices.length === 1 ? 'category' : 'categories'}</div>
      </div>
      {slices.length ? <ul aria-label="Category amounts and shares">
        {slices.map(({ category, color, amount, percent }) => <li key={category}>
          <i style={{ background: color }} aria-hidden="true" />{category}
          <b>{inr(amount)}</b><span>{percent ? percent + '%' : '<0.01%'}</span>
        </li>)}
      </ul> : <p>No spending this month.</p>}
    </div>
  </section>;
}

function Trend({ trend }) {
  const peak = trend.reduce((max, row) => reportPaise(row.amount) > max ? reportPaise(row.amount) : max, 0n);
  return <section className="card trend" aria-labelledby="trend-heading">
    <h2 id="trend-heading">Six-month spending</h2>
    <ul>{trend.map(({ month, amount }) => <li key={month}>
      <time dateTime={month}>{monthLabel(month, true)} {month.slice(0, 4)}</time>
      <div className="track" aria-hidden="true">
        <div style={{ width: share(reportPaise(amount), peak) + '%', minWidth: reportPaise(amount) ? 2 : 0 }} />
      </div>
      <b>{inr(amount)}</b>
    </li>)}</ul>
  </section>;
}

export default function Analytics({ report }) {
  return <div className="analytics">
    <Categories categories={report.categories} spent={report.spent} />
    <Trend trend={report.trend} />
  </div>;
}
