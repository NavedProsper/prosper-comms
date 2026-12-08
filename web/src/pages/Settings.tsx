import { Fragment, useEffect, useState } from 'react';
import { api } from '../lib/api';
import { fmtDateTime } from '../lib/format';
import { useUser } from '../App';
import { DataTable } from '../components/DataTable';
import { Alert, Badge, ErrorBox, Field, Loading, Modal, PageHeader, useLoad, useToast } from '../components/ui';

type Tab = 'integrations' | 'profile' | 'templates' | 'whatsapp' | 'rules' | 'employees' | 'import' | 'audit';

export function Settings() {
  const user = useUser();
  const [tab, setTab] = useState<Tab>('integrations');
  const tabs: [Tab, string, boolean][] = [
    ['integrations', 'Integrations', true], ['profile', 'Company profile', true], ['templates', 'Email templates', true],
    ['whatsapp', 'WhatsApp templates', true], ['rules', 'Rules', true], ['employees', 'Employees', user.role !== 'Employee'],
    ['import', 'Import sheet', user.role === 'Admin'], ['audit', 'Audit log', user.role !== 'Employee'],
  ];
  return (
    <>
      <PageHeader title="Settings / Integrations" sub={user.role === 'Admin' ? 'Admins can change everything here.' : 'Read-only for your role, except where noted.'} />
      <div className="content">
        <div className="tabs">{tabs.filter((t) => t[2]).map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}</div>
        {tab === 'integrations' && <Integrations />}
        {tab === 'profile' && <Profile />}
        {tab === 'templates' && <Templates />}
        {tab === 'whatsapp' && <WaTemplates />}
        {tab === 'rules' && <Rules />}
        {tab === 'employees' && <Employees />}
        {tab === 'import' && <ImportSheet />}
        {tab === 'audit' && <Audit />}
      </div>
    </>
  );
}

const Ok = ({ ok, yes = 'Connected', no = 'Not configured' }: { ok: boolean; yes?: string; no?: string }) => <Badge tone={ok ? 'green' : 'amber'}>{ok ? yes : no}</Badge>;

function Integrations() {
  const user = useUser();
  const toast = useToast();
  const { data: d, error, reload } = useLoad(() => api.get('/settings/integrations'), []);
  const [busy, setBusy] = useState('');
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    if (p.get('gmail') === 'connected') toast(`Gmail connected: ${p.get('email')}`);
    if (p.get('gmail') === 'error') toast(`Gmail connection failed: ${p.get('message')}`, true);
    if (p.get('gmail')) window.history.replaceState({}, '', '/settings');
  }, [toast]);
  const test = async (which: string) => {
    setBusy(which);
    try { const r = await api.post(`/settings/integrations/test/${which}`); toast(`Test passed – ${r.result}`); reload(); } catch (e: any) { toast(`Test failed – ${e.message}`, true); } finally { setBusy(''); }
  };
  if (error) return <ErrorBox error={error} />;
  if (!d) return <Loading />;
  const admin = user.role === 'Admin';
  return (
    <div className="stack">
      <Alert tone="info">An integration only counts as working once its <b>Test</b> button succeeds. Secrets (API keys, OAuth client secret, tokens) live only in the server's environment file and are never sent to the browser.</Alert>
      <div className="grid3">
        <div className="card"><div className="card-h"><h3>Claude AI</h3><div className="spacer" /><Ok ok={d.claude.configured} yes="Key set" /></div>
          <div className="card-b stack small">
            <div>Model: <span className="mono">{d.claude.model}</span></div>
            {!d.claude.configured && <div>Add <span className="mono">ANTHROPIC_API_KEY</span> (from console.anthropic.com) to the server's <span className="mono">.env</span>. Until then drafts come from templates.</div>}
            {user.role !== 'Employee' && <button className="btn" disabled={!d.claude.configured || busy === 'claude'} onClick={() => test('claude')}>{busy === 'claude' ? 'Testing…' : 'Test connection'}</button>}
          </div></div>
        <div className="card"><div className="card-h"><h3>Gmail (Google Workspace)</h3><div className="spacer" /><Ok ok={d.gmail.connected} no={d.gmail.configured ? 'Not connected' : 'Not configured'} /></div>
          <div className="card-b stack small">
            {d.gmail.connected ? <>
              <div>Mailbox: <b>{d.gmail.email}</b></div><div>Connected {fmtDateTime(d.gmail.connectedAt)}</div>
              <div>Last sync: {fmtDateTime(d.gmail.lastSyncAt)}<div className="muted">{d.gmail.lastSyncResult}</div></div>
            </> : <div>{d.gmail.configured ? 'OAuth client is set. An Admin must connect the official mailbox.' : <>Set <span className="mono">GOOGLE_CLIENT_ID</span>, <span className="mono">GOOGLE_CLIENT_SECRET</span> and <span className="mono">ENCRYPTION_KEY</span> on the server.</>}</div>}
            <div className="muted">Redirect URI to register in Google Cloud: <span className="mono">{d.gmail.redirectUri}</span>{d.gmail.allowedDomain && <> · only @{d.gmail.allowedDomain} accounts allowed</>}</div>
            <div className="row wrap">
              {admin && <button className="btn primary" disabled={!d.gmail.configured || !d.security.encryptionKeySet} onClick={async () => {
                try { const r = await api.get('/settings/integrations/gmail/connect'); window.location.href = r.url; } catch (e: any) { toast(e.message, true); } }}>{d.gmail.connected ? 'Reconnect' : 'Connect Gmail'}</button>}
              {user.role !== 'Employee' && d.gmail.connected && <button className="btn" disabled={busy === 'gmail'} onClick={() => test('gmail')}>{busy === 'gmail' ? 'Syncing…' : 'Test (sync)'}</button>}
              {admin && d.gmail.connected && <button className="btn danger" onClick={() => api.post('/settings/integrations/gmail/disconnect').then(reload)}>Disconnect</button>}
            </div>
          </div></div>
        <div className="card"><div className="card-h"><h3>WhatsApp Cloud API</h3><div className="spacer" /><Ok ok={d.whatsapp.configured} yes="Credentials set" /></div>
          <div className="card-b stack small">
            {d.whatsapp.businessNumber && <div>Business number: <b>{d.whatsapp.businessNumber}</b></div>}
            <div>Webhook: <Ok ok={d.whatsapp.webhookReady} yes="Secret + verify token set" no="Not set" /></div>
            <div className="muted">Webhook URL for Meta: <span className="mono">{window.location.origin}/api/webhooks/whatsapp</span></div>
            {!d.whatsapp.configured && <div>Needs a Meta Business account, a WhatsApp Business Platform number (not one already used in the WhatsApp app), a permanent access token and the phone number ID.</div>}
            {user.role !== 'Employee' && <button className="btn" disabled={!d.whatsapp.configured || busy === 'whatsapp'} onClick={() => test('whatsapp')}>{busy === 'whatsapp' ? 'Testing…' : 'Test connection'}</button>}
          </div></div>
      </div>
      <div className="card card-b row wrap small">
        <span>Company profile: <Ok ok={d.profileApproved} yes="Approved" no="Not approved" /></span>
        <span>Email templates approved: <b>{d.templatesApproved} / {d.templatesTotal}</b></span>
        <span>Encryption key: <Ok ok={d.security.encryptionKeySet} yes="Set" no="Missing" /></span>
        <span>Secure cookies: <Ok ok={d.security.secureCookies} yes="On (HTTPS)" no="Off – turn on in production" /></span>
      </div>
    </div>
  );
}

const PROFILE_FIELDS: [string, string, string][] = [
  ['company_name', 'Company name', ''], ['legal_entity', 'Legal entity line', ''], ['location', 'Location', ''],
  ['company_intro', 'Company introduction (2–3 sentences)', 'Used in introduction emails.'],
  ['services', 'Services offered', 'e.g. application processing, offer-letter follow-up, visa documentation guidance'],
  ['destinations', 'Study destinations', 'e.g. UK, Ireland, Germany, Canada, Australia'],
  ['partner_support', 'Support for partner consultants', 'What partners get from working with us.'],
  ['partnership_offer', 'Partnership / commission terms (exact wording)', 'Only filled by management. Claude copies this exactly and never invents terms. Leave blank to keep terms out of emails.'],
  ['sender_title', 'Sender title in signature', ''], ['phone', 'Signature phone', ''], ['email', 'Signature email', ''], ['website', 'Website', ''],
  ['meeting_options', 'Meeting options', '{{city}} is replaced with the consultant’s city.'],
];

function Profile() {
  const user = useUser();
  const toast = useToast();
  const { data, error, reload } = useLoad(() => api.get('/settings/profile'), []);
  const [f, setF] = useState<Record<string, any>>({});
  useEffect(() => { if (data) setF(data); }, [data]);
  if (error) return <ErrorBox error={error} />;
  if (!data) return <Loading />;
  const ro = user.role !== 'Admin';
  return (
    <div className="card card-b stack">
      <Alert tone="warn">These are the <b>only</b> business facts Claude may use. Fields left blank are simply left out of emails. Please check every field, add the missing details (services, destinations, partner support, commission terms and contact details), then tick “approved”.</Alert>
      <div className="grid2">{PROFILE_FIELDS.map(([k, l, hint]) => (
        <Field key={k} label={l}>
          {['company_intro', 'partnership_offer', 'partner_support', 'services'].includes(k)
            ? <textarea className="input" rows={3} disabled={ro} value={f[k] ?? ''} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
            : <input className="input" disabled={ro} value={f[k] ?? ''} onChange={(e) => setF({ ...f, [k]: e.target.value })} />}
          {hint && <span className="muted small">{hint}</span>}
        </Field>))}</div>
      <label className="row"><input type="checkbox" disabled={ro} checked={!!f.approved} onChange={(e) => setF({ ...f, approved: e.target.checked })} /> Management has reviewed and approved this company information</label>
      {!ro && <div className="row"><div className="spacer" /><button className="btn primary" onClick={() => api.put('/settings/profile', f).then(() => { toast('Company profile saved.'); reload(); }).catch((e) => toast(e.message, true))}>Save profile</button></div>}
    </div>
  );
}

function Templates() {
  const user = useUser();
  const toast = useToast();
  const { data, error, reload } = useLoad<any[]>(() => api.get('/settings/templates'), []);
  const [edit, setEdit] = useState<any>(null);
  if (error) return <ErrorBox error={error} />;
  if (!data) return <Loading />;
  return (
    <div className="stack">
      <Alert tone="info">Reference templates for each email purpose. Claude keeps their facts and structure, then personalises the wording for each consultant. <span className="mono">{'{{placeholders}}'}</span> are filled from the consultant record and company profile; a line whose placeholder has no value is dropped.</Alert>
      <div className="card"><table className="dt"><thead><tr><th>Purpose</th><th>Subject</th><th>Status</th><th>Updated</th></tr></thead>
        <tbody>{data.map((t) => <tr key={t.id} className="click" onClick={() => setEdit({ ...t, approved: !!t.approved })}>
          <td><b>{t.purpose}</b></td><td className="clip mono">{t.subject}</td><td>{t.approved ? <Badge tone="green">Approved</Badge> : <Badge tone="amber">Needs review</Badge>}</td><td>{fmtDateTime(t.updated_at)}</td></tr>)}</tbody></table></div>
      {edit && <Modal wide title={edit.purpose} onClose={() => setEdit(null)}
        footer={user.role === 'Admin' ? <><button className="btn" onClick={() => setEdit(null)}>Cancel</button><button className="btn primary" onClick={() =>
          api.put(`/settings/templates/${edit.id}`, { subject: edit.subject, body: edit.body, approved: edit.approved }).then(() => { toast('Template saved.'); setEdit(null); reload(); }).catch((e) => toast(e.message, true))}>Save</button></> : undefined}>
        <Field label="Subject"><input className="input mono" disabled={user.role !== 'Admin'} value={edit.subject} onChange={(e) => setEdit({ ...edit, subject: e.target.value })} /></Field>
        <Field label="Body"><textarea className="input mono" rows={22} disabled={user.role !== 'Admin'} value={edit.body} onChange={(e) => setEdit({ ...edit, body: e.target.value })} /></Field>
        <label className="row"><input type="checkbox" disabled={user.role !== 'Admin'} checked={edit.approved} onChange={(e) => setEdit({ ...edit, approved: e.target.checked })} /> Approved for use</label>
        <div className="muted small">Placeholders: greeting_name, company_name_consultant, branch_phrase, city, country, employee_name, previous_subject, previous_date, plus every company profile field (company_name, legal_entity, location, company_intro, services, destinations, partner_support, partnership_offer, sender_title, phone, email, website, meeting_options).</div>
      </Modal>}
    </div>
  );
}

function WaTemplates() {
  const user = useUser();
  const toast = useToast();
  const { data, reload } = useLoad<any[]>(() => api.get('/whatsapp/templates'), []);
  const fields = useLoad<string[]>(() => api.get('/settings/whatsapp-param-fields'), []);
  const [edit, setEdit] = useState<any>(null);
  return (
    <div className="stack">
      <Alert tone="info">WhatsApp only lets businesses start a conversation with a template that Meta has approved. Create and get templates approved in WhatsApp Manager first, then register each one here with the exact name, language and body text, and choose which consultant field fills each {'{{1}}, {{2}}'}…</Alert>
      {user.role === 'Admin' && <div><button className="btn primary" onClick={() => setEdit({ name: '', language: 'en', body_preview: '', param_fields: [], active: true })}>+ Register template</button></div>}
      <div className="card"><table className="dt"><thead><tr><th>Name</th><th>Language</th><th>Body</th><th>Parameters</th><th>Active</th></tr></thead>
        <tbody>{(data ?? []).map((t) => <tr key={t.id} className={user.role === 'Admin' ? 'click' : ''} onClick={() => user.role === 'Admin' && setEdit({ ...t, param_fields: JSON.parse(t.param_fields), active: !!t.active })}>
          <td className="mono">{t.name}</td><td>{t.language}</td><td className="clip">{t.body_preview}</td><td className="small">{JSON.parse(t.param_fields).join(', ')}</td><td>{t.active ? 'Yes' : 'No'}</td></tr>)}</tbody></table>
        {!data?.length && <div className="empty">No templates registered.</div>}</div>
      {edit && <Modal title="WhatsApp template" onClose={() => setEdit(null)} footer={<><button className="btn" onClick={() => setEdit(null)}>Cancel</button>
        <button className="btn primary" onClick={() => api.post('/whatsapp/templates', edit).then(() => { toast('Template saved.'); setEdit(null); reload(); }).catch((e) => toast(e.message, true))}>Save</button></>}>
        <Field label="Template name (exactly as in WhatsApp Manager)"><input className="input mono" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
        <Field label="Language code"><input className="input" value={edit.language} onChange={(e) => setEdit({ ...edit, language: e.target.value })} /></Field>
        <Field label="Body text (with {{1}}, {{2}} …)"><textarea className="input" rows={5} value={edit.body_preview} onChange={(e) => setEdit({ ...edit, body_preview: e.target.value })} /></Field>
        {[...new Set((edit.body_preview.match(/\{\{(\d+)\}\}/g) ?? []) as string[])].map((ph, i) => (
          <Field key={ph} label={`${ph} is filled with`}>
            <select className="input" value={edit.param_fields[i] ?? ''} onChange={(e) => { const p = [...edit.param_fields]; p[i] = e.target.value; setEdit({ ...edit, param_fields: p }); }}>
              <option value="">Select…</option>{(fields.data ?? []).map((f) => <option key={f}>{f}</option>)}</select></Field>))}
        <label className="row"><input type="checkbox" checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} /> Active</label>
      </Modal>}
    </div>
  );
}

function Rules() {
  const user = useUser();
  const toast = useToast();
  const { data, reload } = useLoad(() => api.get('/settings/general'), []);
  const [f, setF] = useState<any>(null);
  useEffect(() => { if (data) setF(data); }, [data]);
  if (!f) return <Loading />;
  const ro = user.role !== 'Admin';
  const num = (k: string, l: string, hint: string) => <Field label={l}><input className="input" type="number" disabled={ro} value={f[k]} onChange={(e) => setF({ ...f, [k]: Number(e.target.value) })} /><span className="muted small">{hint}</span></Field>;
  return (
    <div className="card card-b stack">
      <div className="grid2">
        {num('duplicate_window_days', 'Duplicate protection window (days)', 'Warn before emailing an address that was emailed within this many days.')}
        {num('followup_interval_days', 'Follow-up after (days)', 'A reminder is created this many days after an unanswered email.')}
        {num('max_no_response_followups', 'Maximum unanswered follow-ups', 'After this many unanswered follow-ups, further follow-ups are blocked.')}
        {num('initial_sync_days', 'First Gmail sync looks back (days)', 'Used only the first time Gmail is synced.')}
      </div>
      <label className="row"><input type="checkbox" disabled={ro} checked={f.require_approval} onChange={(e) => setF({ ...f, require_approval: e.target.checked })} /> Drafts must be approved by a Manager or Admin before sending</label>
      {!ro && <div className="row"><div className="spacer" /><button className="btn primary" onClick={() => api.put('/settings/general', f).then(() => { toast('Rules saved.'); reload(); }).catch((e) => toast(e.message, true))}>Save rules</button></div>}
    </div>
  );
}

function Employees() {
  const user = useUser();
  const toast = useToast();
  const { data, reload } = useLoad<any[]>(() => api.get('/auth/employees'), []);
  const [edit, setEdit] = useState<any>(null);
  const admin = user.role === 'Admin';
  const save = () => {
    const body: any = { name: edit.name, role: edit.role, email: edit.email, active: edit.active };
    if (edit.password) body.password = edit.password;
    (edit.id ? api.put(`/auth/employees/${edit.id}`, body) : api.post('/auth/employees', body))
      .then(() => { toast('Employee saved.'); setEdit(null); reload(); }).catch((e) => toast(e.message, true));
  };
  return (
    <div className="stack">
      {admin && <div><button className="btn primary" onClick={() => setEdit({ name: '', email: '', role: 'Employee', active: true, password: '' })}>+ Add employee</button></div>}
      {data ? <DataTable rows={data} rowKey={(e) => e.id} onRowClick={admin ? (e) => setEdit({ ...e, active: !!e.active, password: '' }) : undefined} exportName="Prosper_Employees"
        columns={[{ key: 'name', label: 'Name' }, { key: 'email', label: 'Email' }, { key: 'role', label: 'Role', render: (e) => <Badge tone="blue">{e.role}</Badge> },
          { key: 'assigned_count', label: 'Consultants assigned' }, { key: 'active', label: 'Active', render: (e) => (e.active ? 'Yes' : 'No') }]} /> : <Loading />}
      {edit && <Modal title={edit.id ? 'Edit employee' : 'Add employee'} onClose={() => setEdit(null)} footer={<><button className="btn" onClick={() => setEdit(null)}>Cancel</button><button className="btn primary" onClick={save}>Save</button></>}>
        <Field label="Name"><input className="input" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
        <Field label="Work email"><input className="input" disabled={!!edit.id} value={edit.email} onChange={(e) => setEdit({ ...edit, email: e.target.value })} /></Field>
        <Field label="Role"><select className="input" value={edit.role} onChange={(e) => setEdit({ ...edit, role: e.target.value })}><option>Employee</option><option>Manager</option><option>Admin</option></select></Field>
        <Field label={edit.id ? 'New password (leave blank to keep)' : 'Password (min 10 characters)'}><input className="input" type="password" value={edit.password} onChange={(e) => setEdit({ ...edit, password: e.target.value })} /></Field>
        {edit.id && <label className="row"><input type="checkbox" checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} /> Active</label>}
      </Modal>}
    </div>
  );
}

function ImportSheet() {
  const toast = useToast();
  const [report, setReport] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="card card-b stack">
      <Alert tone="info">Upload an updated copy of the consultant workbook (.xlsx, “Agents” tab). New AgentIDs are added. For existing AgentIDs only the sheet columns are refreshed – contact names, assignments, statuses, chosen emails, WhatsApp numbers and remarks entered in the dashboard are kept. Nothing is deleted.</Alert>
      <input type="file" accept=".xlsx" disabled={busy} onChange={async (e) => {
        const file = e.target.files?.[0]; if (!file) return;
        setBusy(true);
        try { setReport(await api.upload('/settings/import', file)); toast('Import complete.'); } catch (err: any) { toast(err.message, true); } finally { setBusy(false); e.target.value = ''; }
      }} />
      {report && <div className="stack small">
        <Alert tone="ok">Sheet “{report.sheet}”: {report.rowsRead} rows read · {report.inserted} added · {report.updated} updated · {report.skipped.length} skipped · {report.issues.length} records with data to check.</Alert>
        <dl className="kv">{Object.entries(report.columnMapping).map(([k, v]) => <Fragment key={k}><dt>{k}</dt><dd>{(v as string) ?? <span className="muted">not in sheet</span>}</dd></Fragment>)}</dl>
        {report.skipped.map((s: any) => <div key={s.row}>Row {s.row}: {s.reason}</div>)}
      </div>}
    </div>
  );
}

function Audit() {
  const { data, error } = useLoad<any[]>(() => api.get('/settings/audit?limit=2000'), []);
  if (error) return <ErrorBox error={error} />;
  if (!data) return <Loading />;
  return <DataTable rows={data} rowKey={(a) => a.id} exportName="Prosper_Audit_Log" initialSort={{ key: 'created_at', dir: 'desc' }}
    columns={[{ key: 'created_at', label: 'When', render: (a) => fmtDateTime(a.created_at) }, { key: 'employee_name', label: 'Employee' },
      { key: 'action', label: 'Action' }, { key: 'entity', label: 'Record type' }, { key: 'entity_id', label: 'Record' },
      { key: 'details', label: 'Details', clip: true }]} />;
}
