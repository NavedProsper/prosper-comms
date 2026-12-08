import { useState } from 'react';
import { api } from '../lib/api';
import { fmtDate, fmtDateTime, fmtTime } from '../lib/format';
import { DataTable, type Column } from '../components/DataTable';
import { Badge, ErrorBox, Loading, PageHeader, useLoad, useToast } from '../components/ui';
import { ThreadModal } from '../components/comms';

export function SyncButton({ onDone }: { onDone: () => void }) {
  const toast = useToast();
  const integ = useLoad(() => api.get('/settings/integrations'), []);
  const [busy, setBusy] = useState(false);
  const g = integ.data?.gmail;
  return (
    <div className="row">
      <span className="muted small">{g?.connected ? <>Connected: <b>{g.email}</b> · last sync {fmtDateTime(g.lastSyncAt)}</> : 'Gmail not connected'}</span>
      <button className="btn" disabled={busy || !g?.connected} onClick={async () => {
        setBusy(true);
        try { const r = await api.post('/emails/sync'); toast(`Sync complete: ${r.sent} sent and ${r.replies} replies added.`); integ.reload(); onDone(); }
        catch (e: any) { toast(e.message, true); } finally { setBusy(false); }
      }}>{busy ? 'Syncing…' : 'Sync now'}</button>
    </div>
  );
}

export function SentEmails() {
  const { data, error, reload } = useLoad<any[]>(() => api.get('/emails/sent'), []);
  const [thread, setThread] = useState<string | null>(null);
  const cols: Column<any>[] = [
    { key: 'id', label: 'EmailID', render: (m) => <span className="mono">E{m.id}</span> },
    { key: 'agent_id', label: 'AgentID', render: (m) => <span className="mono">{m.agent_id}</span> },
    { key: 'employee_name', label: 'EmployeeName', value: (m) => m.employee_name ?? (m.source === 'Gmail sync' ? '(sent from Gmail)' : '') },
    { key: 'sender_email', label: 'SenderEmail', hidden: true },
    { key: 'company_name', label: 'RecipientName', render: (m) => <b>{m.company_name ?? m.recipient_name}</b> },
    { key: 'recipient_email', label: 'RecipientEmail' },
    { key: 'cc', label: 'CC', hidden: true }, { key: 'bcc', label: 'BCC', hidden: true },
    { key: 'subject', label: 'Subject', clip: true },
    { key: 'body', label: 'CompleteEmailContent', hidden: true },
    { key: 'attachment_names', label: 'AttachmentName', hidden: true },
    { key: 'date', label: 'DateSent', render: (m) => fmtDate(m.sent_at), value: (m) => m.sent_at },
    { key: 'time', label: 'TimeSent', render: (m) => fmtTime(m.sent_at), value: (m) => fmtTime(m.sent_at) },
    { key: 'gmail_message_id', label: 'GmailMessageID', hidden: true }, { key: 'gmail_thread_id', label: 'GmailThreadID', hidden: true },
    { key: 'reply_count', label: 'ReplyReceived', render: (m) => (m.reply_count ? <Badge tone="green">Yes ({m.reply_count})</Badge> : <span className="muted">No</span>), value: (m) => (m.reply_count ? 'Yes' : 'No') },
    { key: 'reply_date', label: 'ReplyDate', render: (m) => fmtDate(m.reply_date) },
    { key: 'delivery_status', label: 'DeliveryStatus', render: (m) => <Badge>{m.delivery_status}</Badge> },
    { key: 'source', label: 'Source' },
  ];
  return (
    <>
      <PageHeader title="Gmail Sent Emails" sub="Every email actually sent – from the dashboard or found in the connected mailbox."><SyncButton onDone={reload} /></PageHeader>
      <div className="content">
        {error && <ErrorBox error={error} />}
        {!data ? <Loading /> : <DataTable rows={data} columns={cols} rowKey={(m) => m.id} exportName="Prosper_Email_Log" initialSort={{ key: 'date', dir: 'desc' }}
          onRowClick={(m) => m.gmail_thread_id && setThread(m.gmail_thread_id)} emptyText="No emails recorded yet." />}
      </div>
      {thread && <ThreadModal threadId={thread} onClose={() => setThread(null)} />}
    </>
  );
}
