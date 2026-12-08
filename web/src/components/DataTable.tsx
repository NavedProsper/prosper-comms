import { useMemo, useState, type ReactNode } from 'react';
import { exportTable } from '../lib/api';
import { useToast } from './ui';

export interface Column<T> {
  key: string;
  label: string;
  render?: (row: T) => ReactNode;
  value?: (row: T) => string | number | null | undefined; // used for sort, search and export
  width?: number;
  clip?: boolean;
  hidden?: boolean;      // export-only column
}

interface Props<T> {
  rows: T[];
  columns: Column<T>[];
  searchKeys?: string[];
  searchPlaceholder?: string;
  filters?: ReactNode;
  toolbar?: ReactNode;
  onRowClick?: (row: T) => void;
  exportName?: string;
  pageSize?: number;
  rowKey: (row: T) => string | number;
  initialSort?: { key: string; dir: 'asc' | 'desc' };
  selectable?: { selected: Set<string>; onChange: (s: Set<string>) => void; id: (row: T) => string };
  emptyText?: string;
}

export function DataTable<T extends Record<string, any>>(p: Props<T>) {
  const toast = useToast();
  const [q, setQ] = useState('');
  const [sort, setSort] = useState(p.initialSort ?? null);
  const [page, setPage] = useState(0);
  const [size, setSize] = useState(p.pageSize ?? 25);
  const val = (c: Column<T>, r: T) => (c.value ? c.value(r) : r[c.key]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    let out = p.rows;
    if (needle) {
      const keys = p.searchKeys ?? p.columns.map((c) => c.key);
      out = out.filter((r) => keys.some((k) => String(r[k] ?? '').toLowerCase().includes(needle)));
    }
    if (sort) {
      const col = p.columns.find((c) => c.key === sort.key);
      if (col) out = [...out].sort((a, b) => {
        const x = val(col, a) ?? '', y = val(col, b) ?? '';
        const r = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true });
        return sort.dir === 'asc' ? r : -r;
      });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.rows, q, sort, p.columns]);

  const pages = Math.max(1, Math.ceil(filtered.length / size));
  const cur = Math.min(page, pages - 1);
  const shown = filtered.slice(cur * size, cur * size + size);
  const visible = p.columns.filter((c) => !c.hidden);

  const doExport = async (format: 'csv' | 'xlsx') => {
    try {
      const cols = p.columns.map((c) => ({ key: c.key, label: c.label }));
      const rows = filtered.map((r) => Object.fromEntries(p.columns.map((c) => [c.key, val(c, r) ?? ''])));
      await exportTable(p.exportName ?? 'export', format, cols, rows);
    } catch (e: any) { toast(e.message, true); }
  };

  const sel = p.selectable;
  const allOnPage = sel && shown.length > 0 && shown.every((r) => sel.selected.has(sel.id(r)));

  return (
    <div className="card">
      <div className="dt-tools">
        <input className="input" style={{ width: 260 }} placeholder={p.searchPlaceholder ?? 'Search…'} value={q} onChange={(e) => { setQ(e.target.value); setPage(0); }} />
        {p.filters}
        <div className="spacer" />
        {p.toolbar}
        {p.exportName && <>
          <button className="btn sm" onClick={() => doExport('csv')}>Export CSV</button>
          <button className="btn sm" onClick={() => doExport('xlsx')}>Export Excel</button>
        </>}
      </div>
      <div className="table-wrap">
        <table className="dt">
          <thead><tr>
            {sel && <th style={{ width: 32 }}><input type="checkbox" checked={!!allOnPage} onChange={(e) => {
              const s = new Set(sel.selected); shown.forEach((r) => (e.target.checked ? s.add(sel.id(r)) : s.delete(sel.id(r)))); sel.onChange(s);
            }} /></th>}
            {visible.map((c) => (
              <th key={c.key} style={c.width ? { width: c.width } : undefined}
                onClick={() => setSort((s) => (s?.key === c.key ? { key: c.key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key: c.key, dir: 'asc' }))}>
                {c.label}{sort?.key === c.key ? (sort.dir === 'asc' ? ' ▲' : ' ▼') : ''}
              </th>))}
          </tr></thead>
          <tbody>
            {shown.map((r) => (
              <tr key={p.rowKey(r)} className={p.onRowClick ? 'click' : ''} onClick={() => p.onRowClick?.(r)}>
                {sel && <td onClick={(e) => e.stopPropagation()}><input type="checkbox" checked={sel.selected.has(sel.id(r))} onChange={(e) => {
                  const s = new Set(sel.selected); if (e.target.checked) s.add(sel.id(r)); else s.delete(sel.id(r)); sel.onChange(s);
                }} /></td>}
                {visible.map((c) => <td key={c.key} className={c.clip ? 'clip' : ''}>{c.render ? c.render(r) : (val(c, r) ?? '—')}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
        {!shown.length && <div className="empty">{p.emptyText ?? 'No records match.'}</div>}
      </div>
      <div className="dt-foot">
        <span>{filtered.length} of {p.rows.length} records</span>
        <div className="spacer" />
        <select className="input" value={size} onChange={(e) => { setSize(Number(e.target.value)); setPage(0); }}>
          {[10, 25, 50, 100].map((n) => <option key={n} value={n}>{n} / page</option>)}
        </select>
        <button className="btn sm" disabled={cur === 0} onClick={() => setPage(cur - 1)}>‹ Prev</button>
        <span>Page {cur + 1} / {pages}</span>
        <button className="btn sm" disabled={cur >= pages - 1} onClick={() => setPage(cur + 1)}>Next ›</button>
      </div>
    </div>
  );
}
