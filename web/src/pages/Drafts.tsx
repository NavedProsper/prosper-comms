import { useMemo, useState } from 'react';
import { api } from '../lib/api';
import { fmtDate, fmtTime } from '../lib/format';
import { DataTable, type Column } from '../components/DataTable';
import { Badge, ErrorBox, Loading, PageHeader, useLoad } from '../components/ui';
import { ComposeEmail, DraftEditor } from '../components/comms';

export function Drafts() {
  const { data, error, reload } = useLoad<any[]>(() => api.get('/drafts'), []);
  const integ = useLoad(() => api.get('/settings/integrations'), []);
  const [compose, setCompose] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const [f, setF] = useState({ approval: '', sent: '' });
  const rows = useMemo(() => (data ?? []).filter((d) => (!f.approval || d.approval_status === f.approval) && (!f.sent || d.sent_status === f.sent)), [data, f]);

  const cols: Column<any>[] = [
    { key: 'id', label: 'DraftID', render: (d) => <span className="mono">D{d.id}</span> },
    { key: 'agent_id', label: 'AgentID', render: (d) => <span className="mono">{d.agent_id}</span> },
    { key: 'company_name', label: 'Company Name', render: (d) => <b>{d.company_name}</b> },
    { key: 'contact_person', label: 'Consultant Name' },
    { key: 'recipient_email', label: 'Recipient Email' },
    { key: 'purpose', label: 'Email Purpose' },
    { key: 'subject', label: 'Email Subject', clip: true },
    { key: 'created_at', label: 'Created Date', render: (d) => fmtDate(d.created_at) },
    { key: 'created_time', label: 'Created Time', render: (d) => fmtTime(d.created_at), value: (d) => fmtTime(d.created_at) },
    { key: 'created_by_name', label: 'Created By' },
    { key: 'ai_model', label: 'AI Model' },
    { key: 'approval_status', label: 'Approval Status', render: (d) => <Badge>{d.approval_status}</Badge> },
    { key: 'gmail_draft_id', label: 'Gmail Draft ID', render: (d) => (d.gmail_draft_id ? <span className="mono" title={d.gmail_draft_id}>{d.gmail_synced_version === d.version ? '✓ synced' : '⚠ out of date'}</span> : '—') },
    { key: 'sent_status', label: 'Sent Status', render: (d) => <Badge>{d.sent_status}</Badge> },
    { key: 'gmail_message_id', label: 'Gmail Message ID', hidden: true },
    { key: 'gmail_thread_id', label: 'Gmail Thread ID', hidden: true },
    { key: 'sent_at', label: 'Actual Sent Date', render: (d) => fmtDate(d.sent_at) },
  ];
  const pending = (data ?? []).filter((d) => d.approval_status === 'Pending approval').length;

  return (
    <>
      <PageHeader title="AI Email Drafts" sub="Every draft is stored here. Nothing is sent without approval and an explicit confirmation.">
        <button className="btn primary" onClick={() => setCompose(true)}>+ Generate draft</button>
      </PageHeader>
      <div className="content">
        {integ.data && !integ.data.claude.configured && <div className="alert warn">The Claude API key is not configured on the server yet, so drafts are filled from the reference templates and labelled “Template (no AI)”. Add ANTHROPIC_API_KEY to enable Claude-written drafts.</div>}
        {integ.data && !integ.data.profileApproved && <div className="alert warn">The company profile has not been approved yet. Drafts use only the details already filled in Settings → Company profile; commission and partnership terms are left out until management adds and approves them.</div>}
        {pending > 0 && <div className="alert info">{pending} draft{pending > 1 ? 's are' : ' is'} waiting for approval.</div>}
        {error && <ErrorBox error={error} />}
        {!data ? <Loading /> : (
          <DataTable rows={rows} columns={cols} rowKey={(d) => d.id} onRowClick={(d) => setOpen(d.id)} exportName="Prosper_Email_Drafts" initialSort={{ key: 'id', dir: 'desc' }}
            searchPlaceholder="Search drafts…" emptyText="No drafts yet. Click “Generate draft” to create one."
            filters={<>
              <select className="input" value={f.approval} onChange={(e) => setF({ ...f, approval: e.target.value })}><option value="">Approval: any</option>{['Draft', 'Pending approval', 'Approved', 'Rejected'].map((s) => <option key={s}>{s}</option>)}</select>
              <select className="input" value={f.sent} onChange={(e) => setF({ ...f, sent: e.target.value })}><option value="">Sent: any</option>{['Not sent', 'Sent', 'Failed'].map((s) => <option key={s}>{s}</option>)}</select>
            </>} />)}
      </div>
      {compose && <ComposeEmail onClose={() => setCompose(false)} onCreated={(id) => { setCompose(false); setOpen(id); reload(); }} />}
      {open && <DraftEditor draftId={open} onClose={() => { setOpen(null); reload(); }} />}
    </>
  );
}
