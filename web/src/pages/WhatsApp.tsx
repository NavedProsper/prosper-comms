import { useMemo, useState } from 'react';
import { api } from '../lib/api';
import { fmtDate, fmtDateTime, fmtTime } from '../lib/format';
import { DataTable, type Column } from '../components/DataTable';
import { Badge, ErrorBox, Kpi, Loading, Modal, PageHeader, useLoad } from '../components/ui';
import { WhatsAppCompose } from '../components/comms';

export function WhatsApp() {
  const msgs = useLoad<any[]>(() => api.get('/whatsapp/messages'), []);
  const replies = useLoad<any[]>(() => api.get('/whatsapp/replies'), []);
  const integ = useLoad(() => api.get('/settings/integrations'), []);
  const consultants = useLoad<any[]>(() => api.get('/consultants'), []);
  const [tab, setTab] = useState<'sent' | 'replies'>('sent');
  const [pick, setPick] = useState(false);
  const [agent, setAgent] = useState<string | null>(null);
  const [view, setView] = useState<any>(null);
  const reload = () => { msgs.reload(); replies.reload(); };
  const m = msgs.data ?? [];
  const count = (s: string) => m.filter((x) => x.delivery_status === s).length;
  const stats = useMemo(() => ({ sent: m.filter((x) => x.delivery_status !== 'Failed').length, delivered: count('Delivered') + count('Read'), read: count('Read'), failed: count('Failed') }), [m]);

  const sentCols: Column<any>[] = [
    { key: 'id', label: 'WhatsAppID', render: (x) => <span className="mono">W{x.id}</span> },
    { key: 'agent_id', label: 'AgentID', render: (x) => <span className="mono">{x.agent_id}</span> },
    { key: 'employee_name', label: 'EmployeeName' },
    { key: 'company_name', label: 'ConsultantName', render: (x) => <b>{x.company_name}</b> },
    { key: 'business_number', label: 'BusinessNumber', hidden: true },
    { key: 'recipient_number', label: 'RecipientNumber' },
    { key: 'message_type', label: 'MessageType', render: (x) => `${x.message_type}${x.template_name ? ` · ${x.template_name}` : ''}` },
    { key: 'content', label: 'CompleteMessageContent', clip: true },
    { key: 'attachment_name', label: 'AttachmentName', hidden: true }, { key: 'attachment_link', label: 'AttachmentLink', hidden: true },
    { key: 'date', label: 'DateSent', render: (x) => fmtDate(x.sent_at), value: (x) => x.sent_at },
    { key: 'time', label: 'TimeSent', render: (x) => fmtTime(x.sent_at), value: (x) => fmtTime(x.sent_at) },
    { key: 'wa_message_id', label: 'WhatsAppMessageID', hidden: true },
    { key: 'delivery_status', label: 'DeliveryStatus', render: (x) => <Badge>{x.delivery_status}</Badge> },
    { key: 'replies_after', label: 'ReplyReceived', render: (x) => (x.replies_after ? <Badge tone="green">Yes</Badge> : <span className="muted">No</span>), value: (x) => (x.replies_after ? 'Yes' : 'No') },
    { key: 'failure_reason', label: 'FailureReason', clip: true },
    { key: 'remarks', label: 'Remarks', hidden: true },
  ];
  const repCols: Column<any>[] = [
    { key: 'agent_id', label: 'AgentID', render: (x) => (x.agent_id ? <span className="mono">{x.agent_id}</span> : <Badge tone="amber">Unknown number</Badge>) },
    { key: 'company_name', label: 'Consultant', render: (x) => <><b>{x.company_name ?? '—'}</b><div className="muted small">{x.profile_name} · +{x.from_number}</div></> },
    { key: 'content', label: 'CompleteReplyContent', clip: true },
    { key: 'received_at', label: 'ReplyDate', render: (x) => fmtDateTime(x.received_at) },
    { key: 'message_type', label: 'Type' },
  ];
  const w = integ.data?.whatsapp;

  return (
    <>
      <PageHeader title="WhatsApp Messages" sub="WhatsApp Business Platform (Cloud API) – delivery and replies arrive by webhook.">
        <button className="btn primary" disabled={!w?.configured} onClick={() => setPick(true)}>+ New message</button>
      </PageHeader>
      <div className="content">
        {w && !w.configured && <div className="alert warn">The WhatsApp Cloud API is not connected yet. A normal WhatsApp or WhatsApp Business app number cannot be used here – see Settings → Integrations for what is needed. Until then this page shows only real recorded messages (currently none).</div>}
        <div className="kpis">
          <Kpi label="Messages sent" value={stats.sent} /><Kpi label="Delivered" value={stats.delivered} tone="good" />
          <Kpi label="Read (where available)" value={stats.read} tone="good" /><Kpi label="Failed" value={stats.failed} tone="bad" />
        </div>
        <div className="tabs"><button className={tab === 'sent' ? 'on' : ''} onClick={() => setTab('sent')}>Sent ({m.length})</button>
          <button className={tab === 'replies' ? 'on' : ''} onClick={() => setTab('replies')}>Incoming replies ({replies.data?.length ?? 0})</button></div>
        {msgs.error && <ErrorBox error={msgs.error} />}
        {tab === 'sent' && (!msgs.data ? <Loading /> : <DataTable rows={m} columns={sentCols} rowKey={(x) => x.id} exportName="Prosper_WhatsApp_Log" onRowClick={setView} initialSort={{ key: 'date', dir: 'desc' }} emptyText="No WhatsApp messages recorded." />)}
        {tab === 'replies' && (!replies.data ? <Loading /> : <DataTable rows={replies.data} columns={repCols} rowKey={(x) => x.id} exportName="Prosper_WhatsApp_Replies" onRowClick={setView} initialSort={{ key: 'received_at', dir: 'desc' }} emptyText="No WhatsApp replies recorded." />)}
      </div>
      {pick && <Modal title="Choose consultant" onClose={() => setPick(false)}>
        <select className="input" defaultValue="" onChange={(e) => { setAgent(e.target.value); setPick(false); }}>
          <option value="" disabled>Select…</option>
          {(consultants.data ?? []).map((c) => <option key={c.agent_id} value={c.agent_id}>{c.agent_id} – {c.company_name}{c.whatsapp_number ? '' : ' (no WhatsApp number)'}</option>)}
        </select></Modal>}
      {agent && <WhatsAppCompose agentId={agent} onClose={() => { setAgent(null); reload(); }} />}
      {view && <Modal title="WhatsApp message" onClose={() => setView(null)}><div className="email-preview">{view.content}</div>
        {view.failure_reason && <div className="alert error">{view.failure_reason}</div>}</Modal>}
    </>
  );
}
