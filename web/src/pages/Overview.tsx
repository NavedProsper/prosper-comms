import { useState } from 'react';
import { api } from '../lib/api';
import { fmtDateTime, qs, rangeBounds, type DateRange } from '../lib/format';
import { useUser } from '../App';
import { Badge, DateFilter, ErrorBox, Kpi, Loading, PageHeader, useLoad } from '../components/ui';
import { ConsultantDrawer } from '../components/comms';

export function Overview() {
  const user = useUser();
  const [range, setRange] = useState<DateRange>({ preset: 'all' });
  const [f, setF] = useState({ employeeId: '', channel: '', q: '', country: '', status: '' });
  const [open, setOpen] = useState<string | null>(null);
  const meta = useLoad(() => api.get('/consultants/meta'), []);
  const emps = useLoad(() => (user.role === 'Employee' ? Promise.resolve([]) : api.get('/auth/employees')), []);
  const b = rangeBounds(range);
  const { data, error, reload } = useLoad(() => api.get(`/reports/kpis${qs({ ...b, ...f })}`), [JSON.stringify(b), JSON.stringify(f)]);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF((x) => ({ ...x, [k]: e.target.value }));
  const k = data?.kpis;
  const maxStatus = Math.max(1, ...(data?.statusBreakdown ?? []).map((s: any) => s.count));

  return (
    <>
      <PageHeader title="Dashboard Overview" sub="All figures are calculated from recorded emails, replies and WhatsApp messages.">
        <button className="btn" onClick={reload}>Refresh</button>
      </PageHeader>
      <div className="content">
        <div className="card card-b stack">
          <DateFilter value={range} onChange={setRange} />
          <div className="row wrap">
            {user.role !== 'Employee' && <select className="input" value={f.employeeId} onChange={set('employeeId')}>
              <option value="">All employees</option>{(emps.data ?? []).map((e: any) => <option key={e.id} value={e.id}>{e.name}</option>)}</select>}
            <select className="input" value={f.channel} onChange={set('channel')}><option value="">All channels</option><option>Email</option><option>WhatsApp</option></select>
            <input className="input" placeholder="Consultant / company name" value={f.q} onChange={set('q')} />
            <select className="input" value={f.country} onChange={set('country')}><option value="">All countries</option>{(meta.data?.countries ?? []).map((c: string) => <option key={c}>{c}</option>)}</select>
            <select className="input" value={f.status} onChange={set('status')}><option value="">All statuses</option>{(meta.data?.statuses ?? []).map((s: string) => <option key={s}>{s}</option>)}</select>
          </div>
        </div>
        {error && <ErrorBox error={error} />}
        {!k ? <Loading /> : (
          <div className="kpis">
            <Kpi label="Total Consultants in Database" value={k.totalConsultants} hint={user.role === 'Employee' ? 'Assigned to you' : undefined} />
            <Kpi label="Total Emails Sent" value={k.emailsSent} />
            <Kpi label="Total WhatsApp Messages Sent" value={k.whatsappSent} />
            <Kpi label="Total Email Replies Received" value={k.emailReplies} tone="good" />
            <Kpi label="Total WhatsApp Replies Received" value={k.whatsappReplies} tone="good" />
            <Kpi label="Emails Pending Follow-up" value={k.emailFollowUpsPending} tone="warn" hint="Open reminders" />
            <Kpi label="WhatsApp Follow-ups Pending" value={k.whatsappFollowUpsPending} tone="warn" hint="Open reminders" />
            <Kpi label="Total Failed Messages" value={k.failedMessages} tone="bad" hint="Email sends + WhatsApp" />
          </div>)}
        <div className="grid2">
          <div className="card">
            <div className="card-h"><h3>Consultants by communication status</h3></div>
            <div className="card-b bars">
              {(data?.statusBreakdown ?? []).map((s: any) => (
                <div key={s.status} className="bar"><span>{s.status}</span><div className="track"><div className="fill" style={{ width: `${(s.count / maxStatus) * 100}%` }} /></div><b>{s.count}</b></div>))}
            </div>
          </div>
          <div className="card">
            <div className="card-h"><h3>Recent activity</h3></div>
            <div className="card-b">
              {!data?.recent?.length && <div className="empty">No communication recorded yet. Activity appears here once emails are sent or Gmail is synced.</div>}
              <table className="dt"><tbody>{(data?.recent ?? []).map((r: any, i: number) => (
                <tr key={i} className="click" onClick={() => setOpen(r.agent_id)}><td><Badge tone={r.kind.includes('reply') ? 'green' : 'blue'}>{r.kind}</Badge></td>
                  <td><b>{r.company_name}</b><div className="muted small clip">{r.title}</div></td><td className="muted small">{fmtDateTime(r.at)}</td></tr>))}</tbody></table>
            </div>
          </div>
        </div>
      </div>
      {open && <ConsultantDrawer agentId={open} onClose={() => setOpen(null)} />}
    </>
  );
}
