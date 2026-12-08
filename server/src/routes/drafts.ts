import { Router } from 'express';
import { z } from 'zod';
import { all, get, run, nowIso, tx } from '../db/db.js';
import { ah, audit, assertCanAccessAgent, consultantScope, HttpError, type Employee } from '../lib/http.js';
import { aiDraft } from '../services/claude.js';
import { adviseNextEmail, consultant, duplicateWarnings, sharedAddressNote } from '../services/history.js';
import { EMAIL_PURPOSES } from '../services/templates.js';
import * as gmail from '../services/gmail.js';
import { general } from '../services/seed.js';

export const draftsRouter = Router();

const FOLLOW_UP_PURPOSES = new Set<string>([
  'Follow-up on Initial Introduction', 'Follow-up After No Response', 'Follow-up on Pending Documents or Information',
  'New B2B Partnership Introduction', 'Education Consultant Partnership Proposal', 'Request for Partnership Discussion',
]);

function loadDraft(user: Employee, id: number) {
  const d = get(`SELECT d.*, c.company_name, c.contact_person, e.name AS created_by_name, a.name AS approved_by_name, s.name AS sent_by_name
                   FROM email_drafts d JOIN consultants c ON c.agent_id = d.agent_id
                   JOIN employees e ON e.id = d.created_by LEFT JOIN employees a ON a.id = d.approved_by
                   LEFT JOIN employees s ON s.id = d.sent_by WHERE d.id = ?`, id);
  if (!d) throw new HttpError(404, `Draft ${id} not found.`);
  assertCanAccessAgent(user, d.agent_id);
  return d;
}

draftsRouter.get('/', (req, res) => {
  const s = consultantScope(req.user!);
  res.json(all(`SELECT d.id, d.agent_id, c.company_name, c.contact_person, d.recipient_email, d.purpose, d.subject,
                       d.created_at, e.name AS created_by_name, d.ai_model, d.approval_status, d.gmail_draft_id,
                       d.gmail_synced_version, d.version, d.gmail_sync_error, d.sent_status, d.gmail_message_id, d.gmail_thread_id, d.sent_at
                  FROM email_drafts d JOIN consultants c ON c.agent_id = d.agent_id JOIN employees e ON e.id = d.created_by
                 WHERE ${s.sql} ORDER BY d.created_at DESC`, ...s.params));
});

draftsRouter.get('/purposes', (_req, res) => res.json(EMAIL_PURPOSES));

/** Everything the employee should see before generating: history, advice, warnings. */
draftsRouter.get('/prepare/:agentId', ah(async (req, res) => {
  const agentId = String(req.params.agentId);
  assertCanAccessAgent(req.user!, agentId);
  const c = consultant(agentId)!;
  const recipient = c.primary_email;
  res.json({
    advice: adviseNextEmail(agentId),
    recipient,
    warnings: recipient ? duplicateWarnings(agentId, recipient) : ['This consultant has no email address. Add one in the consultant profile first.'],
    note: recipient ? sharedAddressNote(agentId, recipient) : null,
  });
}));

draftsRouter.get('/:id', ah(async (req, res) => {
  const d = loadDraft(req.user!, Number(req.params.id));
  res.json({ ...d, auditTrail: all(`SELECT a.*, e.name AS employee_name FROM audit_logs a LEFT JOIN employees e ON e.id = a.employee_id
                                   WHERE entity = 'email_draft' AND entity_id = ? ORDER BY a.created_at`, String(d.id)) });
}));

const GenerateIn = z.object({
  agentId: z.string(), purpose: z.enum(EMAIL_PURPOSES), instructions: z.string().max(2000).optional(),
  overrideBlocked: z.boolean().optional(),
});

draftsRouter.post('/generate', ah(async (req, res) => {
  const b = GenerateIn.parse(req.body);
  assertCanAccessAgent(req.user!, b.agentId);
  const c = consultant(b.agentId)!;
  if (!c.primary_email) throw new HttpError(400, `${b.agentId} has no email address. Add one in the consultant profile first.`);
  const advice = adviseNextEmail(b.agentId);
  if (advice.blocked && FOLLOW_UP_PURPOSES.has(b.purpose)) {
    if (!b.overrideBlocked) throw new HttpError(409, advice.messages.join(' '), { blocked: true });
    if (req.user!.role === 'Employee') throw new HttpError(403, 'Only a Manager or Admin can override this block.');
  }
  const result = await aiDraft({ agentId: b.agentId, purpose: b.purpose, employeeName: req.user!.name, instructions: b.instructions });
  const r = run(`INSERT INTO email_drafts (agent_id, recipient_email, purpose, subject, body, original_subject, original_body, ai_model,
                   generation_notes, created_by, reply_to_thread_id)
                 VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    b.agentId, c.primary_email, b.purpose, result.subject, result.body, result.subject, result.body, result.model,
    result.notes || null, req.user!.id, b.purpose.startsWith('Follow-up') || b.purpose.startsWith('Request') ? advice.lastSent?.thread_id ?? null : null);
  const id = Number(r.lastInsertRowid);
  audit(req.user, 'generate', 'email_draft', id, { purpose: b.purpose, model: result.model, override: b.overrideBlocked ?? false });
  res.json(loadDraft(req.user!, id));
}));

draftsRouter.post('/:id/regenerate', ah(async (req, res) => {
  const d = loadDraft(req.user!, Number(req.params.id));
  if (['Sent', 'Sending'].includes(d.sent_status)) throw new HttpError(400, 'This draft has already been sent.');
  const { instructions } = z.object({ instructions: z.string().max(2000).optional() }).parse(req.body ?? {});
  const result = await aiDraft({ agentId: d.agent_id, purpose: d.purpose, employeeName: req.user!.name, instructions });
  run(`UPDATE email_drafts SET subject = ?, body = ?, original_subject = ?, original_body = ?, ai_model = ?, generation_notes = ?,
         version = version + 1, approval_status = 'Draft', approved_by = NULL, approved_at = NULL, updated_at = ? WHERE id = ?`,
    result.subject, result.body, result.subject, result.body, result.model, result.notes || null, nowIso(), d.id);
  audit(req.user, 'regenerate', 'email_draft', d.id, { previousSubject: d.subject, previousBody: d.body });
  await syncGmailIfLinked(d.id);
  res.json(loadDraft(req.user!, d.id));
}));

async function syncGmailIfLinked(id: number) {
  const d = get('SELECT * FROM email_drafts WHERE id = ?', id)!;
  if (!d.gmail_draft_id) return;
  try {
    const c = consultant(d.agent_id)!;
    const gid = await gmail.upsertDraft(d.gmail_draft_id, { to: d.recipient_email, toName: c.contact_person ?? undefined, subject: d.subject, body: d.body }, d.reply_to_thread_id);
    run('UPDATE email_drafts SET gmail_draft_id = ?, gmail_synced_version = version, gmail_sync_error = NULL WHERE id = ?', gid, id);
  } catch (e: any) {
    run('UPDATE email_drafts SET gmail_sync_error = ? WHERE id = ?', String(e?.message ?? e), id);
  }
}

draftsRouter.put('/:id', ah(async (req, res) => {
  const d = loadDraft(req.user!, Number(req.params.id));
  if (['Sent', 'Sending'].includes(d.sent_status)) throw new HttpError(400, 'A sent email cannot be edited.');
  const b = z.object({ subject: z.string().min(1).max(300), body: z.string().min(1).max(20000), recipient_email: z.string().email().optional() }).parse(req.body);
  if (b.subject === d.subject && b.body === d.body && (!b.recipient_email || b.recipient_email === d.recipient_email)) return res.json(d);
  // Any change after approval sends it back for approval.
  run(`UPDATE email_drafts SET subject = ?, body = ?, recipient_email = coalesce(?, recipient_email), version = version + 1,
         approval_status = CASE WHEN approval_status = 'Approved' THEN 'Draft' ELSE approval_status END,
         approved_by = CASE WHEN approval_status = 'Approved' THEN NULL ELSE approved_by END,
         updated_at = ? WHERE id = ?`, b.subject, b.body, b.recipient_email ?? null, nowIso(), d.id);
  audit(req.user, 'edit', 'email_draft', d.id, { from: { subject: d.subject, body: d.body }, to: { subject: b.subject, body: b.body },
    approvalReset: d.approval_status === 'Approved' });
  await syncGmailIfLinked(d.id);
  res.json(loadDraft(req.user!, d.id));
}));

draftsRouter.post('/:id/gmail', ah(async (req, res) => {
  const d = loadDraft(req.user!, Number(req.params.id));
  if (['Sent', 'Sending'].includes(d.sent_status)) throw new HttpError(400, 'This draft has already been sent.');
  const c = consultant(d.agent_id)!;
  const gid = await gmail.upsertDraft(d.gmail_draft_id, { to: d.recipient_email, toName: c.contact_person ?? undefined, subject: d.subject, body: d.body }, d.reply_to_thread_id);
  run('UPDATE email_drafts SET gmail_draft_id = ?, gmail_synced_version = version, gmail_sync_error = NULL WHERE id = ?', gid, d.id);
  audit(req.user, 'save_to_gmail', 'email_draft', d.id, { gmailDraftId: gid });
  res.json(loadDraft(req.user!, d.id));
}));

draftsRouter.post('/:id/submit', ah(async (req, res) => {
  const d = loadDraft(req.user!, Number(req.params.id));
  if (['Sent', 'Sending'].includes(d.sent_status) || d.approval_status === 'Approved') throw new HttpError(400, 'Nothing to submit.');
  run(`UPDATE email_drafts SET approval_status = 'Pending approval', rejection_reason = NULL, updated_at = ? WHERE id = ?`, nowIso(), d.id);
  audit(req.user, 'submit', 'email_draft', d.id);
  res.json(loadDraft(req.user!, d.id));
}));

draftsRouter.post('/:id/approve', ah(async (req, res) => {
  if (req.user!.role === 'Employee') throw new HttpError(403, 'Only Managers and Admins can approve drafts.');
  const d = loadDraft(req.user!, Number(req.params.id));
  if (['Sent', 'Sending'].includes(d.sent_status)) throw new HttpError(400, 'This draft has already been sent.');
  run(`UPDATE email_drafts SET approval_status = 'Approved', approved_by = ?, approved_at = ?, rejection_reason = NULL WHERE id = ?`, req.user!.id, nowIso(), d.id);
  audit(req.user, 'approve', 'email_draft', d.id, { version: d.version });
  res.json(loadDraft(req.user!, d.id));
}));

draftsRouter.post('/:id/reject', ah(async (req, res) => {
  if (req.user!.role === 'Employee') throw new HttpError(403, 'Only Managers and Admins can reject drafts.');
  const d = loadDraft(req.user!, Number(req.params.id));
  const { reason } = z.object({ reason: z.string().min(3).max(1000) }).parse(req.body);
  run(`UPDATE email_drafts SET approval_status = 'Rejected', rejection_reason = ?, approved_by = NULL, approved_at = NULL WHERE id = ?`, reason, d.id);
  audit(req.user, 'reject', 'email_draft', d.id, { reason });
  res.json(loadDraft(req.user!, d.id));
}));

draftsRouter.get('/:id/send-check', ah(async (req, res) => {
  const d = loadDraft(req.user!, Number(req.params.id));
  res.json({ warnings: duplicateWarnings(d.agent_id, d.recipient_email, d.id), note: sharedAddressNote(d.agent_id, d.recipient_email),
    requireApproval: general().require_approval });
}));

/** Sends ONLY with an explicit confirmation from the signed-in employee. */
draftsRouter.post('/:id/send', ah(async (req, res) => {
  const b = z.object({ confirm: z.literal(true), confirmRecipient: z.string().email(), overrideWarnings: z.boolean().optional() }).parse(req.body);
  const d = loadDraft(req.user!, Number(req.params.id));
  if (b.confirmRecipient.toLowerCase() !== String(d.recipient_email).toLowerCase()) throw new HttpError(400, 'The confirmed recipient does not match the draft.');
  if (general().require_approval && d.approval_status !== 'Approved') throw new HttpError(400, 'This draft must be approved by a Manager or Admin before sending.');
  const warnings = duplicateWarnings(d.agent_id, d.recipient_email, d.id);
  if (warnings.length) {
    if (!b.overrideWarnings) throw new HttpError(409, 'Possible duplicate email.', { warnings });
    if (req.user!.role === 'Employee') throw new HttpError(403, 'Only a Manager or Admin can send despite duplicate warnings.');
  }
  // Lock: only one request can move a draft from "Not sent" to "Sending".
  const locked = run(`UPDATE email_drafts SET sent_status = 'Sending', send_error = NULL WHERE id = ? AND sent_status IN ('Not sent','Failed')`, d.id).changes;
  if (!locked) throw new HttpError(409, 'This draft is already being sent or has been sent.');
  const c = consultant(d.agent_id)!;
  try {
    const r = await gmail.send({ to: d.recipient_email, toName: c.contact_person ?? undefined, subject: d.subject, body: d.body }, d.gmail_draft_id, d.reply_to_thread_id);
    const at = nowIso();
    tx(() => {
      run(`UPDATE email_drafts SET sent_status = 'Sent', gmail_message_id = ?, gmail_thread_id = ?, sent_at = ?, sent_by = ?,
             final_subject = subject, final_body = body, gmail_draft_id = NULL WHERE id = ?`, r.messageId, r.threadId, at, req.user!.id, d.id);
      run(`INSERT OR IGNORE INTO email_log (agent_id, draft_id, employee_id, sender_email, recipient_name, recipient_email, subject, body,
             sent_at, gmail_message_id, gmail_thread_id, delivery_status, source)
           VALUES (?,?,?,?,?,?,?,?,?,?,?, 'Sent', 'Dashboard')`,
        d.agent_id, d.id, req.user!.id, r.sender, c.contact_person ?? c.company_name, d.recipient_email, d.subject, d.body, at, r.messageId, r.threadId);
      run(`UPDATE consultants SET response_status = CASE WHEN response_status = 'Not contacted' THEN 'Initial email sent' ELSE response_status END,
             updated_at = ? WHERE agent_id = ?`, at, d.agent_id);
      // A sent follow-up completes the pending reminder.
      run(`UPDATE follow_ups SET status = 'Completed', completed_at = ?, completed_by = ? WHERE agent_id = ? AND status = 'Pending' AND channel = 'Email'`, at, req.user!.id, d.agent_id);
    });
    audit(req.user, 'send', 'email_draft', d.id, { gmailMessageId: r.messageId, override: Boolean(b.overrideWarnings), warnings });
    res.json(loadDraft(req.user!, d.id));
  } catch (e: any) {
    run(`UPDATE email_drafts SET sent_status = 'Failed', send_error = ? WHERE id = ?`, String(e?.message ?? e), d.id);
    audit(req.user, 'send_failed', 'email_draft', d.id, { error: String(e?.message ?? e) });
    throw new HttpError(502, `Gmail could not send the email: ${e?.message ?? e}`);
  }
}));

draftsRouter.delete('/:id', ah(async (req, res) => {
  const d = loadDraft(req.user!, Number(req.params.id));
  if (d.sent_status === 'Sent' || d.sent_status === 'Sending') throw new HttpError(400, 'Sent emails are kept permanently.');
  if (req.user!.role === 'Employee' && d.created_by !== req.user!.id) throw new HttpError(403, 'You can only delete your own drafts.');
  if (d.gmail_draft_id) { try { await gmail.deleteDraft(d.gmail_draft_id); } catch { /* keep going; draft may already be gone */ } }
  run('DELETE FROM email_drafts WHERE id = ?', d.id);
  audit(req.user, 'delete', 'email_draft', d.id, { subject: d.subject, agentId: d.agent_id });
  res.json({ ok: true });
}));
