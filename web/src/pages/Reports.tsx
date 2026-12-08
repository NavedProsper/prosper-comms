import { useState } from 'react';
import { api } from '../lib/api';
import { qs, rangeBounds, type DateRange } from '../lib/format';
import { useUser } from '../App';
import { DataTable, type Column } from '../components/DataTable';
import { DateFilter, ErrorBox, Loading, PageHeader, useLoad } from '../components/ui';

const METRICS: [string, string][] = [
  ['drafted', 'Emails drafted'], ['emails_sent', 'Emails sent'], ['email_replies', 'Email replies'],
  ['whatsapp_sent', 'WhatsApp sent'], ['whatsapp_replies', 'WhatsApp replies'], ['followups_completed', 'Follow-ups completed'],
];

export function Reports() {
  const user = useUser();
  const [period, setPeriod] = useState<'daily' | 'weekly' | 'monthly'>('daily');
  const [range, setRange] = useState<DateRange>({ preset: 'month' });
  const [employeeId, setEmployeeId] = useState('');
  const emps = useLoad(() => (user.role === 'Employee' ? Promise.resolve([]) : api.get('/auth/employees')), []);
  const b = rangeBounds(range);
  const { data, error } = useLoad(() => api.get(`/reports/activity${qs({ ...b, period, employeeId })}`), [JSON.stringify(b), period, employeeId]);
  const rows: any[] = data?.rows ?? [];
  const max = Math.max(1, ...rows.flatMap((r) => METRICS.map(([k]) => r[k])));
  const label = period === 'weekly' ? 'Week starting' : period === 'monthly' ? 'Month' : 'Date';
  const cols: Column<any>[] = [{ key: 'period', label }, ...METRICS.map(([k, l]) => ({ key: k, label: l }))];
  const totals = Object.fromEntries(METRICS.map(([k]) => [k, rows.reduce((s, r) => s + r[k], 0)]));

  return (
    <>
      <PageHeader title="Reports" sub="Daily, weekly and monthly activity (India time). Export any report to Excel or CSV." />
      <div className="content">
        <div className="card card-b stack">
          <div className="row wrap">
            <div className="seg">{(['daily', 'weekly', 'monthly'] as const).map((p) => <button key={p} className={period === p ? 'on' : ''} onClick={() => setPeriod(p)}>{p[0].toUpperCase() + p.slice(1)}</button>)}</div>
            {user.role !== 'Employee' && <select className="input" value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
              <option value="">All employees</option>{(emps.data ?? []).map((e: any) => <option key={e.id} value={e.id}>{e.name}</option>)}</select>}
          </div>
          <DateFilter value={range} onChange={setRange} />
        </div>
        {error && <ErrorBox error={error} />}
        {!data ? <Loading /> : <>
          <div className="card">
            <div className="card-h"><h3>Totals for the period</h3></div>
            <div className="card-b bars">{METRICS.map(([k, l]) => (
              <div className="bar" key={k}><span>{l}</span><div className="track"><div className="fill" style={{ width: `${(totals[k] / Math.max(1, ...Object.values(totals))) * 100}%` }} /></div><b>{totals[k]}</b></div>))}</div>
          </div>
          <DataTable rows={rows} columns={cols.map((c) => c.key === 'period' ? c : { ...c, render: (r: any) => (
            <div className="row"><div className="track" style={{ width: 60, height: 6, background: 'var(--grey-bg)', borderRadius: 3 }}><div style={{ width: `${(r[c.key] / max) * 100}%`, height: '100%', background: 'var(--indigo-600)', borderRadius: 3 }} /></div>{r[c.key]}</div>) })}
            rowKey={(r) => r.period} exportName={`Prosper_${period}_report`} initialSort={{ key: 'period', dir: 'desc' }} emptyText="No activity in this period." />
        </>}
      </div>
    </>
  );
}
