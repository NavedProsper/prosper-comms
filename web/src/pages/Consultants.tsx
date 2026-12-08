import { useMemo, useState } from 'react';
import { api } from '../lib/api';
import { fmtDate, parseJson } from '../lib/format';
import { useUser } from '../App';
import { DataTable, type Column } from '../components/DataTable';
import { Badge, ErrorBox, Loading, Modal, PageHeader, useLoad, useToast } from '../components/ui';
import { ConsultantDrawer } from '../components/comms';

export function Consultants() {
  const user = useUser();
  const toast = useToast();
  const { data, error, reload } = useLoad<any[]>(() => api.get('/consultants'), []);
  const meta = useLoad(() => api.get('/consultants/meta'), []);
  const emps = useLoad(() => (user.role === 'Employee' ? Promise.resolve([]) : api.get('/auth/employees')), []);
  const [open, setOpen] = useState<string | null>(null);
  const [f, setF] = useState({ city: '', state: '', country: '', contacted: '', replied: '', status: '', issues: '' });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [assignOpen, setAssignOpen] = useState(false);

  const rows = useMemo(() => (data ?? []).filter((c) =>
    (!f.city || c.city === f.city) && (!f.state || c.state === f.state) && (!f.country || c.country === f.country) &&
    (!f.status || c.response_status === f.status) &&
    (!f.contacted || (f.contacted === 'yes' ? c.emails_sent + c.whatsapp_sent > 0 : c.emails_sent + c.whatsapp_sent === 0)) &&
    (!f.replied || (f.replied === 'yes' ? c.email_replies + c.whatsapp_replies > 0 : c.email_replies + c.whatsapp_replies === 0)) &&
    (!f.issues || (f.issues === 'noemail' ? !c.primary_email : f.issues === 'nowa' ? !c.whatsapp_number : parseJson<string[]>(c.data_issues_json, []).length > 0))
  ), [data, f]);

  const cols: Column<any>[] = [
    { key: 'agent_id', label: 'AgentID', render: (c) => <span className="mono">{c.agent_id}</span> },
    { key: 'agent_name', label: 'Agent Name', hidden: true },
    { key: 'company_name', label: 'Company Name', width: 240, render: (c) => <div style={{ minWidth: 220 }}><b>{c.company_name}</b><div className="muted small" title={c.address} style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 260 }}>{c.address}</div></div> },
    { key: 'contact_person', label: 'Contact Person' },
    { key: 'city', label: 'City' },
    { key: 'state', label: 'State' },
    { key: 'country', label: 'Country' },
    { key: 'primary_email', label: 'Email ID', render: (c) => c.primary_email ?? <span style={{ color: 'var(--red)' }}>{c.email_raw ?? 'Missing'}</span>,
      value: (c) => c.email_raw },
    { key: 'phone_raw', label: 'Contact Number', clip: true },
    { key: 'website_url', label: 'Website URL', clip: true, render: (c) => (c.website_url ? <a href={c.website_url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>link</a> : '—') },
    { key: 'source_type', label: 'Source of Information', hidden: true },
    { key: 'assigned_employee', label: 'Assigned Employee' },
    { key: 'first_email_date', label: 'First Email Date', render: (c) => fmtDate(c.first_email_date) },
    { key: 'last_email_date', label: 'Last Email Date', render: (c) => fmtDate(c.last_email_date) },
    { key: 'follow_up_date', label: 'Follow-up Date', render: (c) => fmtDate(c.next_follow_up ?? c.follow_up_date), value: (c) => c.next_follow_up ?? c.follow_up_date },
    { key: 'response_status', label: 'Response Status', render: (c) => <Badge>{c.response_status}</Badge> },
    { key: 'partnership_interest', label: 'Partnership Interest' },
    { key: 'remarks', label: 'Remarks', clip: true },
    { key: 'emails_sent', label: 'Emails', render: (c) => `${c.emails_sent} / ${c.email_replies}`, value: (c) => c.emails_sent },
    { key: 'whatsapp_sent', label: 'WhatsApp', render: (c) => `${c.whatsapp_sent} / ${c.whatsapp_replies}`, value: (c) => c.whatsapp_sent },
    { key: 'data_issues_json', label: 'Data', render: (c) => { const n = parseJson<string[]>(c.data_issues_json, []).length; return n ? <Badge tone="amber">{n} to check</Badge> : <Badge tone="green">OK</Badge>; },
      value: (c) => parseJson<string[]>(c.data_issues_json, []).join('; ') },
  ];
  const sel = (k: keyof typeof f, opts: [string, string][], all: string) => (
    <select className="input" value={f[k]} onChange={(e) => setF((x) => ({ ...x, [k]: e.target.value }))}><option value="">{all}</option>{opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>);
  const m = meta.data;

  return (
    <>
      <PageHeader title="Consultant Database" sub={`${data?.length ?? '…'} consultants${user.role === 'Employee' ? ' assigned to you' : ''} · imported from Agents_Data.xlsx (original values are kept unchanged)`} />
      <div className="content">
        {m?.duplicateGroups?.length > 0 && user.role !== 'Employee' && <div className="alert info"><b>Companies with several branch records: </b>
          {m.duplicateGroups.map((g: any) => g.agent_ids).join(' · ')}. These are kept as separate records. Where branches share one email address, the dashboard warns before a second email goes to the same inbox.</div>}
        {error && <ErrorBox error={error} />}
        {!data ? <Loading /> : (
          <DataTable rows={rows} columns={cols} rowKey={(c) => c.agent_id} onRowClick={(c) => setOpen(c.agent_id)} exportName="Prosper_Consultants"
            searchKeys={['agent_id', 'company_name', 'contact_person', 'email_raw', 'primary_email', 'phone_raw', 'phones_json', 'address']}
            searchPlaceholder="Search name, company, email or mobile…"
            selectable={user.role !== 'Employee' ? { selected, onChange: setSelected, id: (c) => c.agent_id } : undefined}
            toolbar={user.role !== 'Employee' && selected.size > 0 ? <button className="btn sm primary" onClick={() => setAssignOpen(true)}>Assign {selected.size} selected…</button> : null}
            filters={<>
              {sel('city', (m?.cities ?? []).map((c: string) => [c, c]), 'All cities')}
              {sel('state', (m?.states ?? []).map((c: string) => [c, c]), 'All states')}
              {sel('country', (m?.countries ?? []).map((c: string) => [c, c]), 'All countries')}
              {sel('contacted', [['yes', 'Contacted'], ['no', 'Not contacted']], 'Contacted: any')}
              {sel('replied', [['yes', 'Replied'], ['no', 'Not replied']], 'Replied: any')}
              {sel('status', (m?.statuses ?? []).map((s: string) => [s, s]), 'All statuses')}
              {sel('issues', [['any', 'Has data issues'], ['noemail', 'No email'], ['nowa', 'No WhatsApp number']], 'Data: any')}
            </>} />)}
      </div>
      {open && <ConsultantDrawer agentId={open} onClose={() => setOpen(null)} onChanged={reload} />}
      {assignOpen && <AssignModal ids={[...selected]} employees={emps.data ?? []} onClose={() => setAssignOpen(false)}
        onDone={() => { setAssignOpen(false); setSelected(new Set()); reload(); toast('Consultants assigned.'); }} />}
    </>
  );
}

function AssignModal({ ids, employees, onClose, onDone }: { ids: string[]; employees: any[]; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [emp, setEmp] = useState('');
  return (
    <Modal title={`Assign ${ids.length} consultants`} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={() =>
        api.post('/consultants/assign', { agentIds: ids, employeeId: emp ? Number(emp) : null }).then(onDone).catch((e) => toast(e.message, true))}>Assign</button></>}>
      <div className="muted small">{ids.join(', ')}</div>
      <select className="input" value={emp} onChange={(e) => setEmp(e.target.value)}>
        <option value="">Unassigned</option>{employees.filter((e) => e.active).map((e) => <option key={e.id} value={e.id}>{e.name} ({e.role})</option>)}
      </select>
    </Modal>
  );
}
