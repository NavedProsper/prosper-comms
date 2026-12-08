import { Fragment, useEffect, useState } from 'react';
import { api } from '../lib/api';
import { fmtDate, fmtDateTime, parseJson } from '../lib/format';
import { useUser } from '../App';
import { Alert, Badge, Drawer, ErrorBox, Field, Loading, Modal, useLoad, useToast } from './ui';

const KIND_LABEL: Record<string, string> = { email_sent: 'Email sent', email_reply: 'Email reply', whatsapp_sent: 'WhatsApp sent', whatsapp_reply: 'WhatsApp reply' };

export function Timeline({ items }: { items: any[] }) {
  if (!items.length) return <div className="empty">No communication recorded yet.</div>;
  return (
    <div className="timeline">
      {[...items].reverse().map((t) => (
        <div key={`${t.kind}-${t.id}`} className={`tl-item ${t.kind.endsWith('reply') ? 'in' : 'out'}`}>
          <div className="tl-head">
            <Badge tone={t.kind.endsWith('reply') ? 'green' : 'blue'}>{KIND_LABEL[t.kind]}</Badge>
            <b>{t.title}</b>
            {t.classification && <Badge>{t.classification}</Badge>}
            {t.status && <Badge>{t.status}</Badge>}
            <div className="spacer" /><span className="muted">{t.by} · {fmtDateTime(t.at)}</span>
          </div>
          <div className="tl-body">{t.body || <span className="muted">(no text)</span>}</div>
        </div>
      ))}
    </div>
  );
}

// ---------------- Consultant profile ----------------
export function ConsultantDrawer({ agentId, onClose, onChanged }: { agentId: string; onClose: () => void; onChanged?: () => void }) {
  const user = useUser();
  const toast = useToast();
  const { data, error, reload } = useLoad(() => api.get(`/consultants/${agentId}`), [agentId]);
  const meta = useLoad(() => api.get('/consultants/meta'), []);
  const emps = useLoad(() => (user.role === 'Employee' ? Promise.resolve([]) : api.get('/auth/employees')), []);
  const [tab, setTab] = useState<'history' | 'profile' | 'drafts' | 'sheet'>('history');
  const [form, setForm] = useState<Record<string, any>>({});
  const [compose, setCompose] = useState(false);
  const [wa, setWa] = useState(false);
  const [draftId, setDraftId] = useState<number | null>(null);

  useEffect(() => { if (data) setForm({ ...data.consultant }); }, [data]);
  if (error) return <Drawer title={agentId} onClose={onClose}><ErrorBox error={error} /></Drawer>;
  if (!data) return <Drawer title={agentId} onClose={onClose}><Loading /></Drawer>;
  const c = data.consultant;
  const emails = parseJson<string[]>(c.emails_json, []);
  const phones = parseJson<{ e164: string; kind: string; original: string }[]>(c.phones_json, []);
  const issues = parseJson<string[]>(c.data_issues_json, []);

  const save = async () => {
    const fields = ['contact_person', 'state', 'primary_email', 'whatsapp_number', 'response_status', 'partnership_interest', 'partnership_status', 'follow_up_date', 'remarks',
      ...(user.role !== 'Employee' ? ['assigned_employee_id'] : [])];
    const body: Record<string, any> = {};
    for (const f of fields) if ((form[f] ?? null) !== (c[f] ?? null)) body[f] = form[f] === '' ? null : form[f];
    if (!Object.keys(body).length) return toast('No changes to save.');
    try { await api.patch(`/consultants/${agentId}`, body); toast('Consultant updated.'); reload(); onChanged?.(); } catch (e: any) { toast(e.message, true); }
  };
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setForm((f) => ({ ...f, [k]: k === 'assigned_employee_id' ? (e.target.value ? Number(e.target.value) : null) : e.target.value }));

  return (
    <Drawer title={`${c.company_name}`} sub={<>{c.agent_id} · {[c.address, c.city, c.country].filter(Boolean).join(', ')}</>} onClose={onClose}
      actions={<>
        <button className="btn" onClick={() => setWa(true)}>WhatsApp</button>
        <button className="btn primary" onClick={() => setCompose(true)}>Generate email draft</button>
      </>}>
      <div className="grid3">
        <div className="card card-b"><div className="muted small">Status</div><div style={{ marginTop: 4 }}><Badge>{c.response_status}</Badge></div></div>
        <div className="card card-b"><div className="muted small">Emails / replies</div><b>{data.emails.length} sent · {data.replies.length} replies</b></div>
        <div className="card card-b"><div className="muted small">WhatsApp / replies</div><b>{data.whatsapp.length} sent · {data.waReplies.length} replies</b></div>
      </div>
      <Alert tone={data.advice.blocked ? 'warn' : 'info'}><b>Next step: </b>{data.advice.suggestedPurpose ?? 'No email suggested'} — {data.advice.messages.join(' ')}</Alert>
      {issues.length > 0 && <Alert tone="warn"><b>Data to check</b><ul>{issues.map((i) => <li key={i}>{i}</li>)}</ul></Alert>}
      {data.branches.length > 0 && <div className="muted small">Other records for this company: {data.branches.map((b: any) => `${b.agent_id} (${b.address ?? ''})`).join(' · ')}</div>}

      <div className="tabs">
        {(['history', 'profile', 'drafts', 'sheet'] as const).map((t) => <button key={t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>
          {{ history: 'Communication history', profile: 'Profile & status', drafts: `Drafts (${data.drafts.length})`, sheet: 'Original sheet row' }[t]}</button>)}
      </div>

      {tab === 'history' && <Timeline items={data.timeline} />}

      {tab === 'profile' && (
        <div className="card card-b stack">
          <div className="grid2">
            <Field label="Contact person (leave blank if unknown)"><input className="input" value={form.contact_person ?? ''} onChange={set('contact_person')} /></Field>
            <Field label="State"><input className="input" value={form.state ?? ''} onChange={set('state')} /></Field>
            <Field label="Primary email (used for drafts)">
              <input className="input" list="emails" value={form.primary_email ?? ''} onChange={set('primary_email')} />
              <datalist id="emails">{emails.map((e) => <option key={e} value={e} />)}</datalist>
            </Field>
            <Field label="WhatsApp number (confirmed only)">
              <input className="input" list="phones" placeholder="+91…" value={form.whatsapp_number ?? ''} onChange={set('whatsapp_number')} />
              <datalist id="phones">{phones.filter((p) => p.kind === 'mobile').map((p) => <option key={p.e164} value={p.e164} />)}</datalist>
            </Field>
            <Field label="Response status">
              <select className="input" value={form.response_status} onChange={set('response_status')}>{(meta.data?.statuses ?? []).map((s: string) => <option key={s}>{s}</option>)}</select>
            </Field>
            <Field label="Partnership interest"><input className="input" value={form.partnership_interest ?? ''} onChange={set('partnership_interest')} /></Field>
            <Field label="Partnership status"><input className="input" value={form.partnership_status ?? ''} onChange={set('partnership_status')} /></Field>
            <Field label="Follow-up date"><input className="input" type="date" value={form.follow_up_date ?? ''} onChange={set('follow_up_date')} /></Field>
            {user.role !== 'Employee' && <Field label="Assigned employee">
              <select className="input" value={form.assigned_employee_id ?? ''} onChange={set('assigned_employee_id')}>
                <option value="">Unassigned</option>{(emps.data ?? []).filter((e: any) => e.active).map((e: any) => <option key={e.id} value={e.id}>{e.name}</option>)}
              </select></Field>}
          </div>
          <Field label="Remarks"><textarea className="input" rows={3} value={form.remarks ?? ''} onChange={set('remarks')} /></Field>
          <dl className="kv">
            <dt>All email addresses</dt><dd>{emails.join(', ') || '—'}</dd>
            <dt>All phone numbers</dt><dd>{phones.map((p) => `${p.e164} (${p.kind})`).join(', ') || '—'}</dd>
            <dt>Website</dt><dd>{c.website_url ? <a href={c.website_url} target="_blank" rel="noreferrer">{c.website_url}</a> : '—'}</dd>
            <dt>Source</dt><dd>{c.source_type ?? '—'}</dd>
          </dl>
          <div className="row"><div className="spacer" /><button className="btn primary" onClick={save}>Save changes</button></div>
        </div>
      )}

      {tab === 'drafts' && (
        <div className="card">
          <table className="dt"><thead><tr><th>Draft</th><th>Purpose</th><th>Subject</th><th>Approval</th><th>Sent</th><th>Created</th></tr></thead>
            <tbody>{data.drafts.map((d: any) => <tr key={d.id} className="click" onClick={() => setDraftId(d.id)}>
              <td className="mono">D{d.id}</td><td>{d.purpose}</td><td className="clip">{d.subject}</td><td><Badge>{d.approval_status}</Badge></td><td><Badge>{d.sent_status}</Badge></td><td>{fmtDate(d.created_at)} · {d.created_by_name}</td></tr>)}</tbody>
          </table>{!data.drafts.length && <div className="empty">No drafts yet.</div>}
        </div>
      )}

      {tab === 'sheet' && (
        <div className="card card-b"><dl className="kv">{Object.entries(parseJson<Record<string, string>>(c.raw_row_json, {})).map(([k, v]) => <Fragment key={k}><dt>{k}</dt><dd>{v || '—'}</dd></Fragment>)}</dl>
          <div className="muted small" style={{ marginTop: 8 }}>Exactly as imported from row {c.sheet_row} of the Agents sheet. These values are never changed by the dashboard.</div></div>
      )}

      {compose && <ComposeEmail agentId={agentId} onClose={() => setCompose(false)} onCreated={(id) => { setCompose(false); setDraftId(id); reload(); }} />}
      {draftId && <DraftEditor draftId={draftId} onClose={() => { setDraftId(null); reload(); onChanged?.(); }} />}
      {wa && <WhatsAppCompose agentId={agentId} onClose={() => { setWa(false); reload(); }} />}
    </Drawer>
  );
}

// ---------------- Compose (generate) ----------------
export function ComposeEmail({ agentId: initial, onClose, onCreated }: { agentId?: string; onClose: () => void; onCreated: (draftId: number) => void }) {
  const user = useUser();
  const toast = useToast();
  const [agentId, setAgentId] = useState(initial ?? '');
  const list = useLoad(() => (initial ? Promise.resolve([]) : api.get('/consultants')), []);
  const purposes = useLoad<string[]>(() => api.get('/drafts/purposes'), []);
  const prep = useLoad(() => (agentId ? api.get(`/drafts/prepare/${agentId}`) : Promise.resolve(null)), [agentId]);
  const profile = useLoad(() => (agentId ? api.get(`/consultants/${agentId}`) : Promise.resolve(null)), [agentId]);
  const [purpose, setPurpose] = useState('');
  const [instructions, setInstructions] = useState('');
  const [busy, setBusy] = useState(false);
  const [override, setOverride] = useState(false);

  useEffect(() => { if (prep.data?.advice?.suggestedPurpose) setPurpose(prep.data.advice.suggestedPurpose); }, [prep.data]);

  const generate = async () => {
    setBusy(true);
    try {
      const d = await api.post('/drafts/generate', { agentId, purpose, instructions: instructions || undefined, overrideBlocked: override || undefined });
      toast(d.ai_model === 'Template (no AI)' ? 'Draft created from template (Claude API key not set).' : 'Draft generated by Claude.');
      onCreated(d.id);
    } catch (e: any) { toast(e.message, true); } finally { setBusy(false); }
  };

  const p = prep.data;
  const recent = (profile.data?.timeline ?? []).slice(-4);
  return (
    <Modal wide title="Generate personalised email draft" onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn primary" disabled={!agentId || !purpose || busy || !p?.recipient || (p?.advice.blocked && !override && purpose !== 'General Business Communication')} onClick={generate}>
          {busy ? 'Generating…' : 'Generate draft'}</button></>}>
      {!initial && <Field label="Consultant">
        <select className="input" value={agentId} onChange={(e) => setAgentId(e.target.value)}>
          <option value="">Select a consultant…</option>
          {(list.data ?? []).map((c: any) => <option key={c.agent_id} value={c.agent_id}>{c.agent_id} – {c.company_name} ({c.address ?? c.city})</option>)}
        </select></Field>}
      {agentId && profile.data && (
        <div className="card card-b">
          <dl className="kv">
            <dt>Company</dt><dd>{profile.data.consultant.company_name} ({profile.data.consultant.address ?? ''})</dd>
            <dt>Contact person</dt><dd>{profile.data.consultant.contact_person ?? <span className="muted">Not known – email will greet the team</span>}</dd>
            <dt>Send to</dt><dd>{p?.recipient ?? <span style={{ color: 'var(--red)' }}>No email address</span>}</dd>
            <dt>City / Country</dt><dd>{profile.data.consultant.city}, {profile.data.consultant.country}</dd>
            <dt>Website</dt><dd>{profile.data.consultant.website_url ?? '—'}</dd>
            <dt>Status</dt><dd><Badge>{profile.data.consultant.response_status}</Badge></dd>
            <dt>Last follow-up date</dt><dd>{fmtDate(profile.data.consultant.follow_up_date)}</dd>
          </dl>
        </div>)}
      {p && <Alert tone={p.advice.blocked ? 'warn' : 'info'}>{p.advice.messages.join(' ')}</Alert>}
      {p?.warnings?.length > 0 && <Alert tone="warn"><b>Check before continuing</b><ul>{p.warnings.map((w: string) => <li key={w}>{w}</li>)}</ul></Alert>}
      {p?.note && <Alert tone="info">{p.note}</Alert>}
      {recent.length > 0 && <div><div className="field"><label>Previous communication (latest {recent.length})</label></div><Timeline items={recent} /></div>}
      <Field label="Email purpose">
        <select className="input" value={purpose} onChange={(e) => setPurpose(e.target.value)}>
          <option value="">Select…</option>{(purposes.data ?? []).map((x) => <option key={x} value={x}>{x}{x === p?.advice.suggestedPurpose ? '  (suggested)' : ''}</option>)}
        </select></Field>
      <Field label="Extra instructions for Claude (optional)">
        <textarea className="input" rows={3} placeholder="e.g. Mention that we met at the Hyderabad education fair last week." value={instructions} onChange={(e) => setInstructions(e.target.value)} /></Field>
      {p?.advice.blocked && user.role !== 'Employee' && <label className="row small"><input type="checkbox" checked={override} onChange={(e) => setOverride(e.target.checked)} /> Override the block (Manager/Admin – logged in the audit trail)</label>}
    </Modal>
  );
}

// ---------------- Draft editor ----------------
export function DraftEditor({ draftId, onClose }: { draftId: number; onClose: () => void }) {
  const user = useUser();
  const toast = useToast();
  const { data: d, error, reload, setData } = useLoad(() => api.get(`/drafts/${draftId}`), [draftId]);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [view, setView] = useState<'edit' | 'original' | 'final' | 'audit'>('edit');
  const [busy, setBusy] = useState('');
  const [sendOpen, setSendOpen] = useState(false);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [regenOpen, setRegenOpen] = useState(false);
  useEffect(() => { if (d) { setSubject(d.subject); setBody(d.body); } }, [d]);
  if (error) return <Drawer title={`Draft ${draftId}`} onClose={onClose}><ErrorBox error={error} /></Drawer>;
  if (!d) return <Drawer title={`Draft ${draftId}`} onClose={onClose}><Loading /></Drawer>;

  const sent = d.sent_status === 'Sent';
  const dirty = subject !== d.subject || body !== d.body;
  const act = async (label: string, fn: () => Promise<any>, ok: string) => {
    setBusy(label);
    try { const r = await fn(); if (r && r.id) setData({ ...d, ...r }); else reload(); toast(ok); reload(); } catch (e: any) { toast(e.message, true); } finally { setBusy(''); }
  };
  const save = () => act('save', () => api.put(`/drafts/${d.id}`, { subject, body }), d.gmail_draft_id ? 'Saved and updated in Gmail Drafts.' : 'Draft saved.');

  return (
    <Drawer title={`Draft D${d.id} · ${d.company_name}`} sub={<>{d.agent_id} · {d.purpose} · to {d.recipient_email}</>} onClose={onClose}>
      <div className="row wrap">
        <Badge>{d.approval_status}</Badge><Badge>{d.sent_status}</Badge>
        <span className="badge">{d.ai_model}</span><span className="badge">v{d.version}</span>
        {d.gmail_draft_id ? <Badge tone={d.gmail_synced_version === d.version ? 'green' : 'amber'}>{d.gmail_synced_version === d.version ? 'In Gmail Drafts (synced)' : 'Gmail draft out of date'}</Badge> : <span className="badge">Not in Gmail</span>}
        <div className="spacer" /><span className="muted small">Created {fmtDateTime(d.created_at)} by {d.created_by_name}</span>
      </div>
      {d.generation_notes && <Alert tone="info"><b>Notes: </b>{d.generation_notes}</Alert>}
      {d.rejection_reason && d.approval_status === 'Rejected' && <Alert tone="error"><b>Rejected: </b>{d.rejection_reason}</Alert>}
      {d.gmail_sync_error && <Alert tone="warn"><b>Gmail sync problem: </b>{d.gmail_sync_error}</Alert>}
      {d.send_error && d.sent_status === 'Failed' && <Alert tone="error"><b>Send failed: </b>{d.send_error}</Alert>}
      {sent && <Alert tone="ok">Sent {fmtDateTime(d.sent_at)} by {d.sent_by_name}. Gmail message ID <span className="mono">{d.gmail_message_id}</span>, thread <span className="mono">{d.gmail_thread_id}</span>.</Alert>}

      <div className="tabs">
        <button className={view === 'edit' ? 'on' : ''} onClick={() => setView('edit')}>{sent ? 'Sent version' : 'Current draft'}</button>
        <button className={view === 'original' ? 'on' : ''} onClick={() => setView('original')}>Original AI version</button>
        <button className={view === 'audit' ? 'on' : ''} onClick={() => setView('audit')}>History ({d.auditTrail.length})</button>
      </div>

      {view === 'edit' && (sent ? (
        <div className="stack"><div><b>Subject:</b> {d.final_subject}</div><div className="email-preview">{d.final_body}</div></div>
      ) : (
        <div className="stack">
          <Field label="Subject"><input className="input" value={subject} onChange={(e) => setSubject(e.target.value)} /></Field>
          <Field label="Email body"><textarea className="input" rows={20} value={body} onChange={(e) => setBody(e.target.value)} /></Field>
          {d.approval_status === 'Approved' && <div className="muted small">Editing an approved draft sends it back for approval.</div>}
        </div>))}
      {view === 'original' && <div className="stack"><div><b>Subject:</b> {d.original_subject}</div><div className="email-preview">{d.original_body}</div></div>}
      {view === 'audit' && (
        <div className="card"><table className="dt"><thead><tr><th>When</th><th>Who</th><th>Action</th><th>Details</th></tr></thead>
          <tbody>{d.auditTrail.map((a: any) => <tr key={a.id}><td>{fmtDateTime(a.created_at)}</td><td>{a.employee_name}</td><td>{a.action}</td>
            <td className="small" style={{ maxWidth: 420, whiteSpace: 'pre-wrap' }}>{a.details && a.action !== 'edit' && a.action !== 'regenerate' ? a.details : a.details ? '(previous text stored)' : ''}</td></tr>)}</tbody></table></div>)}

      {!sent && (
        <div className="row wrap" style={{ position: 'sticky', bottom: 0, background: 'var(--bg)', padding: '10px 0' }}>
          <button className="btn primary" disabled={!dirty || !!busy} onClick={save}>{busy === 'save' ? 'Saving…' : 'Save draft'}</button>
          <button className="btn" disabled={!!busy} onClick={() => setRegenOpen(true)}>Regenerate</button>
          <button className="btn" disabled={!!busy || dirty} title={dirty ? 'Save first' : ''} onClick={() => act('gmail', () => api.post(`/drafts/${d.id}/gmail`), 'Saved to Gmail Drafts.')}>
            {busy === 'gmail' ? 'Saving…' : d.gmail_draft_id ? 'Update Gmail draft' : 'Save to Gmail Drafts'}</button>
          {['Draft', 'Rejected'].includes(d.approval_status) && <button className="btn" disabled={!!busy || dirty} onClick={() => act('submit', () => api.post(`/drafts/${d.id}/submit`), 'Sent for approval.')}>Send for approval</button>}
          {user.role !== 'Employee' && d.approval_status !== 'Approved' && <button className="btn success" disabled={!!busy || dirty} onClick={() => act('approve', () => api.post(`/drafts/${d.id}/approve`), 'Draft approved.')}>Approve</button>}
          {user.role !== 'Employee' && d.approval_status !== 'Rejected' && <button className="btn danger" disabled={!!busy} onClick={() => setRejectOpen(true)}>Reject</button>}
          <div className="spacer" />
          <button className="btn danger" disabled={!!busy} onClick={() => { if (confirm('Delete this draft? It will also be removed from Gmail Drafts.')) act('del', () => api.del(`/drafts/${d.id}`), 'Draft deleted.').then(onClose); }}>Delete</button>
          <button className="btn primary" disabled={!!busy || dirty} onClick={() => setSendOpen(true)}>Send email…</button>
        </div>)}

      {sendOpen && <SendConfirm draft={d} onClose={() => setSendOpen(false)} onSent={() => { setSendOpen(false); reload(); }} />}
      {rejectOpen && <PromptModal title="Reject draft" label="Reason (shown to the employee)" onClose={() => setRejectOpen(false)}
        onSubmit={(reason) => act('reject', () => api.post(`/drafts/${d.id}/reject`, { reason }), 'Draft rejected.').then(() => setRejectOpen(false))} />}
      {regenOpen && <PromptModal title="Regenerate draft" label="What should change? (optional)" optional onClose={() => setRegenOpen(false)}
        onSubmit={(instructions) => act('regen', () => api.post(`/drafts/${d.id}/regenerate`, { instructions: instructions || undefined }), 'New version generated.').then(() => setRegenOpen(false))} />}
    </Drawer>
  );
}

function PromptModal({ title, label, onClose, onSubmit, optional }: { title: string; label: string; onClose: () => void; onSubmit: (v: string) => void; optional?: boolean }) {
  const [v, setV] = useState('');
  return <Modal title={title} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!optional && v.trim().length < 3} onClick={() => onSubmit(v.trim())}>Continue</button></>}>
    <Field label={label}><textarea className="input" rows={4} value={v} onChange={(e) => setV(e.target.value)} autoFocus /></Field></Modal>;
}

function SendConfirm({ draft, onClose, onSent }: { draft: any; onClose: () => void; onSent: () => void }) {
  const user = useUser();
  const toast = useToast();
  const check = useLoad(() => api.get(`/drafts/${draft.id}/send-check`), []);
  const [ack, setAck] = useState(false);
  const [override, setOverride] = useState(false);
  const [busy, setBusy] = useState(false);
  const warnings: string[] = check.data?.warnings ?? [];
  const needsApproval = check.data?.requireApproval && draft.approval_status !== 'Approved';
  const send = async () => {
    setBusy(true);
    try { await api.post(`/drafts/${draft.id}/send`, { confirm: true, confirmRecipient: draft.recipient_email, overrideWarnings: override || undefined }); toast('Email sent from Gmail.'); onSent(); }
    catch (e: any) { toast(e.message, true); } finally { setBusy(false); }
  };
  return (
    <Modal title="Confirm sending" onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn primary" disabled={!ack || busy || needsApproval || (warnings.length > 0 && !override)} onClick={send}>{busy ? 'Sending…' : 'Send now'}</button></>}>
      <dl className="kv"><dt>To</dt><dd><b>{draft.recipient_email}</b></dd><dt>Consultant</dt><dd>{draft.agent_id} – {draft.company_name}</dd><dt>Subject</dt><dd>{draft.subject}</dd></dl>
      {needsApproval && <Alert tone="error">This draft has not been approved yet. A Manager or Admin must approve it first.</Alert>}
      {warnings.length > 0 && <Alert tone="warn"><b>Possible duplicate</b><ul>{warnings.map((w) => <li key={w}>{w}</li>)}</ul></Alert>}
      {check.data?.note && <Alert tone="info">{check.data.note}</Alert>}
      {warnings.length > 0 && (user.role === 'Employee'
        ? <div className="muted small">Ask a Manager or Admin if this email should still be sent.</div>
        : <label className="row small"><input type="checkbox" checked={override} onChange={(e) => setOverride(e.target.checked)} /> Send anyway (logged in the audit trail)</label>)}
      <label className="row"><input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} /> I have reviewed this email and want to send it now from the connected Gmail account.</label>
    </Modal>
  );
}

// ---------------- WhatsApp ----------------
export function WhatsAppCompose({ agentId, onClose }: { agentId: string; onClose: () => void }) {
  const toast = useToast();
  const templates = useLoad(() => api.get('/whatsapp/templates'), []);
  const [template, setTemplate] = useState('');
  const [text, setText] = useState('');
  const [ack, setAck] = useState(false);
  const pv = useLoad(() => api.post('/whatsapp/preview', { agentId, template: template || undefined }), [template]);
  const active = (templates.data ?? []).filter((t: any) => t.active);
  const send = async () => {
    try { await api.post('/whatsapp/send', { agentId, template: template || undefined, text: template ? undefined : text, confirm: true, confirmNumber: pv.data.number }); toast('WhatsApp message sent.'); onClose(); }
    catch (e: any) { toast(e.message, true); }
  };
  const p = pv.data;
  return (
    <Modal title="Send WhatsApp message" onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!ack || !p?.number || (!template && (!text.trim() || !p.windowOpen))} onClick={send}>Send</button></>}>
      {p && !p.number && <Alert tone="warn">No confirmed WhatsApp number for this consultant. {p.mobiles?.length ? `Mobile numbers on record: ${p.mobiles.join(', ')}. Confirm one in the consultant profile first.` : 'No mobile numbers on record.'}</Alert>}
      {p?.number && <dl className="kv"><dt>To</dt><dd><b>{p.number}</b></dd><dt>24-hour window</dt><dd>{p.windowOpen ? <Badge tone="green">Open – free text allowed</Badge> : <Badge tone="amber">Closed – approved template required</Badge>}</dd></dl>}
      <Field label="Approved template">
        <select className="input" value={template} onChange={(e) => setTemplate(e.target.value)}>
          <option value="">{p?.windowOpen ? 'Free-text message (window open)' : 'Select a template…'}</option>
          {active.map((t: any) => <option key={t.name} value={t.name}>{t.name} ({t.language})</option>)}
        </select></Field>
      {!active.length && <div className="muted small">No WhatsApp templates are set up. Add your Meta-approved templates in Settings → WhatsApp templates.</div>}
      {template && p?.text && <div className="email-preview">{p.text}</div>}
      {!template && p?.windowOpen && <Field label="Message"><textarea className="input" rows={5} value={text} onChange={(e) => setText(e.target.value)} /></Field>}
      <label className="row"><input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} /> I confirm this message should be sent now.</label>
    </Modal>
  );
}

export function ThreadModal({ threadId, onClose }: { threadId: string; onClose: () => void }) {
  const { data, error } = useLoad(() => api.get(`/emails/thread/${threadId}`), [threadId]);
  return (
    <Modal wide title="Email conversation" onClose={onClose}>
      {error && <ErrorBox error={error} />}
      {!data && !error && <Loading />}
      {data && <Timeline items={data.messages.map((m: any) => ({
        kind: m.direction === 'sent' ? 'email_sent' : 'email_reply', id: m.id, at: m.at, title: m.subject,
        by: m.direction === 'sent' ? `${m.employee_name ?? m.sender_email} → ${m.recipient_email}` : m.from_email, body: m.body, classification: m.classification,
      }))} />}
    </Modal>
  );
}
