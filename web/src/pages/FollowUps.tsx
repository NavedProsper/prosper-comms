import { useState } from 'react';
import { api } from '../lib/api';
import { fmtDate } from '../lib/format';
import { Badge, ErrorBox, Loading, PageHeader, useLoad, useToast } from '../components/ui';
import { ConsultantDrawer } from '../components/comms';

const BUCKETS: [string, string, string][] = [
  ['overdue', 'Follow-up overdue', 'red'], ['dueToday', 'Follow-up due today', 'amber'], ['upcoming', 'Upcoming follow-ups', 'blue'],
  ['notContacted', 'Consultants not contacted', ''], ['initialSent', 'Initial emails sent', 'blue'], ['noResponse', 'No response received', 'amber'],
  ['replied', 'Replied – needs classifying', 'violet'], ['positive', 'Positive responses', 'green'], ['infoRequested', 'Information requested', 'violet'],
  ['meetingRequested', 'Meeting requested', 'violet'], ['inDiscussion', 'Partnership discussion in progress', 'violet'], ['partners', 'Partners', 'green'],
  ['notInterested', 'Not interested', 'red'],
];

export function FollowUps() {
  const toast = useToast();
  const { data, error, reload } = useLoad(() => api.get('/followups'), []);
  const [bucket, setBucket] = useState('overdue');
  const [open, setOpen] = useState<string | null>(null);
  const act = async (id: number, action: 'complete' | 'cancel') => {
    try { await api.post(`/followups/${id}/${action}`); toast(action === 'complete' ? 'Marked complete.' : 'Reminder cancelled.'); reload(); } catch (e: any) { toast(e.message, true); }
  };
  const rows: any[] = data?.buckets?.[bucket] ?? [];
  const isReminder = ['overdue', 'dueToday', 'upcoming'].includes(bucket);

  return (
    <>
      <PageHeader title="Follow-up Management" sub="Reminders are created automatically from the last email and its status. Nothing is sent automatically – open the consultant to prepare and approve each message." />
      <div className="content">
        {error && <ErrorBox error={error} />}
        {!data ? <Loading /> : (
          <div style={{ display: 'grid', gridTemplateColumns: '280px 1fr', gap: 16, alignItems: 'start' }}>
            <div className="card">
              {BUCKETS.map(([k, l, tone]) => (
                <div key={k} onClick={() => setBucket(k)} className="row" style={{ padding: '9px 14px', borderBottom: '1px solid var(--border)', cursor: 'pointer', background: bucket === k ? 'var(--indigo-50)' : undefined, fontWeight: bucket === k ? 600 : 400 }}>
                  {l}<div className="spacer" /><Badge tone={data.buckets[k].length ? tone : ''}>{data.buckets[k].length}</Badge>
                </div>))}
            </div>
            <div className="card">
              <div className="card-h"><h3>{BUCKETS.find((b) => b[0] === bucket)?.[1]}</h3><div className="spacer" /><span className="muted small">Today (IST): {fmtDate(`${data.today}T06:00:00Z`)}</span></div>
              <table className="dt">
                <thead><tr><th>AgentID</th><th>Company</th>{isReminder ? <><th>Due</th><th>Channel</th><th>Reason</th><th>Assigned</th><th /></> : <><th>Status</th><th>Last email</th><th>Last reply</th><th>Assigned</th></>}</tr></thead>
                <tbody>{rows.map((r) => (
                  <tr key={isReminder ? r.id : r.agent_id} className="click" onClick={() => setOpen(r.agent_id)}>
                    <td className="mono">{r.agent_id}</td><td><b>{r.company_name}</b></td>
                    {isReminder ? <>
                      <td>{fmtDate(`${r.due_date}T06:00:00Z`)}</td><td>{r.channel}</td><td>{r.reason}</td><td>{r.assigned_to_name ?? '—'}</td>
                      <td onClick={(e) => e.stopPropagation()} className="row"><button className="btn sm" onClick={() => act(r.id, 'complete')}>Done</button><button className="btn sm ghost" onClick={() => act(r.id, 'cancel')}>Cancel</button></td>
                    </> : <>
                      <td><Badge>{r.response_status}</Badge></td><td>{fmtDate(r.last_email_date)}</td><td>{fmtDate(r.last_reply_date)}</td><td>{r.assigned_employee ?? '—'}</td>
                    </>}
                  </tr>))}</tbody>
              </table>
              {!rows.length && <div className="empty">Nothing here.</div>}
            </div>
          </div>)}
      </div>
      {open && <ConsultantDrawer agentId={open} onClose={() => { setOpen(null); reload(); }} />}
    </>
  );
}
