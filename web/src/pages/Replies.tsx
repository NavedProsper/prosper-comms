import { useMemo, useState } from 'react';
import { api } from '../lib/api';
import { fmtDateTime } from '../lib/format';
import { DataTable, type Column } from '../components/DataTable';
import { Badge, ErrorBox, Loading, PageHeader, useLoad, useToast } from '../components/ui';
import { ThreadModal } from '../components/comms';
import { SyncButton } from './SentEmails';

const CLASSES = ['Positive response', 'Information requested', 'Meeting requested', 'Partnership discussion', 'Partner', 'Not interested', 'Replied'];

export function Replies() {
  const toast = useToast();
  const { data, error, reload } = useLoad<any[]>(() => api.get('/emails/replies'), []);
  const [thread, setThread] = useState<string | null>(null);
  const [onlyNew, setOnlyNew] = useState(false);
  const rows = useMemo(() => (data ?? []).filter((r) => !onlyNew || !r.handled), [data, onlyNew]);
  const classify = async (id: number, classification: string) => {
    try { await api.post(`/emails/replies/${id}/classify`, { classification }); toast('Reply classified and consultant status updated.'); reload(); } catch (e: any) { toast(e.message, true); }
  };
  const cols: Column<any>[] = [
    { key: 'agent_id', label: 'AgentID', render: (r) => <span className="mono">{r.agent_id}</span> },
    { key: 'company_name', label: 'Consultant', render: (r) => <><b>{r.company_name}</b><div className="muted small">{r.from_name} &lt;{r.from_email}&gt;</div></> },
    { key: 'subject', label: 'Subject', render: (r) => <><div>{r.subject}</div><div className="muted small clip" style={{ maxWidth: 380 }}>{r.preview}</div></> },
    { key: 'received_at', label: 'Received', render: (r) => fmtDateTime(r.received_at) },
    { key: 'assigned_employee', label: 'Assigned to' },
    { key: 'classification', label: 'Classification', render: (r) => (
      <select className="input" value={r.classification ?? ''} onClick={(e) => e.stopPropagation()} onChange={(e) => classify(r.id, e.target.value)}>
        <option value="" disabled>Classify…</option>{CLASSES.map((c) => <option key={c}>{c}</option>)}</select>) },
    { key: 'handled', label: 'State', render: (r) => (r.handled ? <Badge tone="green">Handled</Badge> : <Badge tone="amber">New</Badge>), value: (r) => (r.handled ? 'Handled' : 'New') },
  ];
  return (
    <>
      <PageHeader title="Gmail Replies" sub="Replies from consultants, linked by address and Gmail thread."><SyncButton onDone={reload} /></PageHeader>
      <div className="content">
        <div className="alert info">Read each reply and set its classification. The consultant's status – and the next email the dashboard suggests – follow from it.</div>
        {error && <ErrorBox error={error} />}
        {!data ? <Loading /> : <DataTable rows={rows} columns={cols} rowKey={(r) => r.id} exportName="Prosper_Email_Replies" initialSort={{ key: 'received_at', dir: 'desc' }}
          onRowClick={(r) => r.gmail_thread_id && setThread(r.gmail_thread_id)} emptyText="No replies recorded yet."
          filters={<label className="row small"><input type="checkbox" checked={onlyNew} onChange={(e) => setOnlyNew(e.target.checked)} /> Unhandled only</label>} />}
      </div>
      {thread && <ThreadModal threadId={thread} onClose={() => setThread(null)} />}
    </>
  );
}
