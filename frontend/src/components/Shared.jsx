const paths = {
  download: 'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  left: 'm15 6-6 6 6 6',
  right: 'm9 6 6 6-6 6',
  wallet: 'M19 8H5a2 2 0 0 1 0-4h13v4M3 6v12a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V9a1 1 0 0 0-1-1M21 12h-4a2 2 0 0 0 0 4h4',
  eye: 'M2 12s3-7 10-7 10 7 10 7-3 7-10 7S2 12 2 12Zm13 0a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  hidden: 'm3 3 18 18M10 5.2A11 11 0 0 1 22 12a15 15 0 0 1-3 4M6 6.7A16 16 0 0 0 2 12s3 7 10 7a10 10 0 0 0 5-1.3M10 10a3 3 0 0 0 4 4',
  lock: 'M5 10h14v11H5zM8 10V7a4 4 0 1 1 8 0v3m-4 5v2',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  logout: 'M10 4H4v16h6m0-8h11m-5-5 5 5-5 5',
  plus: 'M5 12h14M12 5v14',
  search: 'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0ZM16 16l5 5',
  edit: 'M4 16 17 3l4 4L8 20l-5 1ZM14 6l4 4',
  delete: 'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15m-8 4v7m4-7v7',
  receipt: 'M5 3l3 2 4-2 4 2 3-2v18l-3-2-4 2-4-2-3 2ZM9 10h6m-6 4h4',
  rupee: 'M6 4h12M6 9h12M7 4h3a5 5 0 0 1 0 10H7l8 7',
};

export function Icon({ name }) {
  return <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d={paths[name]} />
  </svg>;
}

export function Brand() {
  return <div className="brand"><span><Icon name="wallet" /></span>Expense Tracker</div>;
}

export function ErrorMessage({ message }) {
  return message && <p className="error" role="alert">{message}</p>;
}
