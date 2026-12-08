import { useState } from 'react';
import { api } from '../lib/api';
import { qs, rangeBounds, type DateRange } from '../lib/format';
import { DataTable, type Column } from '../components/DataTable';
import { DateFilter, ErrorBox, Loading, PageHeader, useLoad } from '../components/ui';

export const TEAM_COLS: Column<any>[] = [
  { key: 'name', label: 'Employee Name', render: (e) => <><b>{e.name}</b> <span className="muted small">{e.role}{e.active ? '' : ' · inactive'}</span></> },
  { key: 'assigned', label: 'Consultants Assigned' },
  { key: 'drafted', label: 'Emails Drafted' },
  { key: 'saved_to_gmail', label: 'Saved to Gmail Drafts' },
  { key: 'emails_sent', label: 'Emails Sent' },
  { key: 'email_replies', label: 'Email Replies' },
  { key: 'whatsapp_sent', label: 'WhatsApp Sent' },
  { key: 'whatsapp_replies', label: 'WhatsApp Replies' },
  { key: 'followups_completed', label: 'Follow-ups Completed' },
  { key: 'followups_pending', label: 'Pending Follow-ups' },
];

export function Team() {
  const [range, setRange] = useState<DateRange>({ preset: 'month' });
  const b = rangeBounds(range);
  const { data, error } = useLoad<any[]>(() => api.get(`/reports/team${qs(b)}`), [JSON.stringify(b)]);
  return (
    <>
      <PageHeader title="Team Performance" sub="Activity per employee for the selected period. Assigned consultants and pending follow-ups are current totals." />
      <div className="content">
        <div className="card card-b"><DateFilter value={range} onChange={setRange} /></div>
        {error && <ErrorBox error={error} />}
        {!data ? <Loading /> : <DataTable rows={data} columns={TEAM_COLS} rowKey={(e) => e.id} exportName="Prosper_Team_Performance" />}
      </div>
    </>
  );
}
