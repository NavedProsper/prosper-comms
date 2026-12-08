import { all, get } from '../db/db.js';
import { general } from './seed.js';
import type { EmailPurpose } from './templates.js';

export const RESPONSE_STATUSES = [
  'Not contacted', 'Initial email sent', 'No response', 'Replied', 'Positive response',
  'Information requested', 'Meeting requested', 'Partnership discussion', 'Partner', 'Not interested',
] as const;

export function consultant(agentId: string) {
  return get(`SELECT c.*, e.name AS assigned_employee_name FROM consultants c
              LEFT JOIN employees e ON e.id = c.assigned_employee_id WHERE c.agent_id = ?`, agentId);
}

/** Every recorded communication for one consultant, oldest first. */
export function history(agentId: string) {
  const emails = all(`SELECT l.*, e.name AS employee_name FROM email_log l LEFT JOIN employees e ON e.id = l.employee_id
                      WHERE l.agent_id = ? ORDER BY l.sent_at`, agentId);
  const replies = all('SELECT * FROM email_replies WHERE agent_id = ? ORDER BY received_at', agentId);
  const whatsapp = all(`SELECT w.*, e.name AS employee_name FROM whatsapp_log w LEFT JOIN employees e ON e.id = w.employee_id
                        WHERE w.agent_id = ? ORDER BY w.sent_at`, agentId);
  const waReplies = all('SELECT * FROM whatsapp_replies WHERE agent_id = ? ORDER BY received_at', agentId);
  const drafts = all(`SELECT d.id, d.purpose, d.subject, d.approval_status, d.sent_status, d.created_at, e.name AS created_by_name
                      FROM email_drafts d JOIN employees e ON e.id = d.created_by WHERE d.agent_id = ? ORDER BY d.created_at DESC`, agentId);
  const followUps = all(`SELECT f.*, e.name AS assigned_to_name FROM follow_ups f LEFT JOIN employees e ON e.id = f.assigned_to
                         WHERE f.agent_id = ? ORDER BY f.due_date DESC`, agentId);

  const timeline = [
    ...emails.map((m) => ({ kind: 'email_sent', at: m.sent_at, id: m.id, title: m.subject, by: m.employee_name ?? m.sender_email, body: m.body, threadId: m.gmail_thread_id })),
    ...replies.map((m) => ({ kind: 'email_reply', at: m.received_at, id: m.id, title: m.subject, by: m.from_email, body: m.body, threadId: m.gmail_thread_id, classification: m.classification })),
    ...whatsapp.map((m) => ({ kind: 'whatsapp_sent', at: m.sent_at, id: m.id, title: m.template_name ?? 'WhatsApp message', by: m.employee_name, body: m.content, status: m.delivery_status })),
    ...waReplies.map((m) => ({ kind: 'whatsapp_reply', at: m.received_at, id: m.id, title: 'WhatsApp reply', by: m.from_number, body: m.content })),
  ].sort((a, b) => String(a.at).localeCompare(String(b.at)));

  return { emails, replies, whatsapp, waReplies, drafts, followUps, timeline };
}

export interface StageAdvice {
  stage: string;
  suggestedPurpose: EmailPurpose | null;
  blocked: boolean;
  messages: string[];
  lastSent: { subject: string; sent_at: string; thread_id: string | null } | null;
  noResponseFollowUps: number;
}

/** Decides what kind of email makes sense next, based on what has already happened. */
export function adviseNextEmail(agentId: string): StageAdvice {
  const c = consultant(agentId);
  const g = general();
  const msgs: string[] = [];
  const sent = all<{ subject: string; sent_at: string; gmail_thread_id: string | null }>(
    'SELECT subject, sent_at, gmail_thread_id FROM email_log WHERE agent_id = ? ORDER BY sent_at', agentId);
  const lastReply = get<{ received_at: string; classification: string | null }>(
    'SELECT received_at, classification FROM email_replies WHERE agent_id = ? ORDER BY received_at DESC LIMIT 1', agentId);
  const lastSentRow = sent.at(-1) ?? null;
  const lastSent = lastSentRow ? { subject: lastSentRow.subject, sent_at: lastSentRow.sent_at, thread_id: lastSentRow.gmail_thread_id } : null;
  const sinceReply = lastReply ? sent.filter((s) => s.sent_at > lastReply.received_at) : sent;
  const noResponseFollowUps = Math.max(0, sinceReply.length - (lastReply ? 0 : 1));
  const status = c?.response_status ?? 'Not contacted';

  if (status === 'Not interested') {
    return { stage: 'Not interested', suggestedPurpose: null, blocked: true, lastSent, noResponseFollowUps,
      messages: ['This consultant said they are not interested. Follow-up emails are blocked. Use "General Business Communication" only if they contacted you.'] };
  }
  if (!sent.length) {
    return { stage: 'Not contacted', suggestedPurpose: 'New B2B Partnership Introduction', blocked: false, lastSent, noResponseFollowUps, messages: ['No previous email found. An introduction email is suggested.'] };
  }
  if (lastReply && lastReply.received_at > (lastSentRow?.sent_at ?? '')) {
    const cls = lastReply.classification ?? status;
    if (cls === 'Positive response' || cls === 'Partnership discussion') return { stage: cls, suggestedPurpose: 'Follow-up After Positive Response', blocked: false, lastSent, noResponseFollowUps, messages: ['The consultant replied positively. Suggest a clear next step.'] };
    if (cls === 'Meeting requested') return { stage: cls, suggestedPurpose: 'Request for Meeting / Appointment', blocked: false, lastSent, noResponseFollowUps, messages: ['The consultant asked for a meeting.'] };
    if (cls === 'Information requested') return { stage: cls, suggestedPurpose: 'Education Consultant Partnership Proposal', blocked: false, lastSent, noResponseFollowUps, messages: ['The consultant asked for more information. Only approved company information will be used.'] };
    if (cls === 'Not interested') return { stage: cls, suggestedPurpose: null, blocked: true, lastSent, noResponseFollowUps, messages: ['The latest reply says not interested. Follow-ups are blocked.'] };
    msgs.push('There is a reply that has not been classified yet. Read it and set its classification first so the right email is suggested.');
    return { stage: 'Replied', suggestedPurpose: 'Follow-up After Positive Response', blocked: false, lastSent, noResponseFollowUps, messages: msgs };
  }
  if (noResponseFollowUps >= g.max_no_response_followups) {
    return { stage: 'No response', suggestedPurpose: null, blocked: true, lastSent, noResponseFollowUps,
      messages: [`${noResponseFollowUps} follow-ups have already gone unanswered. Further follow-ups are blocked to avoid over-contacting. A Manager can override.`] };
  }
  return { stage: sent.length === 1 ? 'Initial email sent' : 'No response',
    suggestedPurpose: noResponseFollowUps === 0 ? 'Follow-up on Initial Introduction' : 'Follow-up After No Response',
    blocked: false, lastSent, noResponseFollowUps,
    messages: [`Last email "${lastSent!.subject}" was sent on ${lastSent!.sent_at.slice(0, 10)} with no reply yet.`] };
}

/** Warnings that must be acknowledged before sending to this address. */
export function duplicateWarnings(agentId: string, recipient: string, excludeDraftId?: number): string[] {
  const g = general();
  const since = new Date(Date.now() - g.duplicate_window_days * 86400000).toISOString();
  const w: string[] = [];
  const recent = all<{ agent_id: string; subject: string; sent_at: string }>(
    `SELECT agent_id, subject, sent_at FROM email_log WHERE recipient_email = ? COLLATE NOCASE AND sent_at >= ? ORDER BY sent_at DESC`,
    recipient, since);
  for (const r of recent) {
    w.push(`${recipient} was already emailed on ${r.sent_at.slice(0, 10)} ("${r.subject}")${r.agent_id !== agentId ? ` under ${r.agent_id}` : ''}.`);
  }
  const pending = all<{ id: number; purpose: string }>(
    `SELECT id, purpose FROM email_drafts WHERE agent_id = ? AND sent_status IN ('Not sent','Sending') AND id != ?`,
    agentId, excludeDraftId ?? -1);
  if (pending.length) w.push(`There ${pending.length === 1 ? 'is another unsent draft' : `are ${pending.length} other unsent drafts`} for ${agentId} (Draft ${pending.map((p) => p.id).join(', ')}).`);
  return w;
}

/** Information only: other consultant records that use the same address (e.g. branches). */
export function sharedAddressNote(agentId: string, recipient: string): string | null {
  const sharers = all<{ agent_id: string }>(
    `SELECT agent_id FROM consultants WHERE agent_id != ? AND EXISTS (SELECT 1 FROM json_each(emails_json) WHERE lower(value) = lower(?))`, agentId, recipient);
  return sharers.length ? `${recipient} is also used by ${sharers.map((s) => s.agent_id).join(', ')}. One email to this address reaches all of them.` : null;
}
