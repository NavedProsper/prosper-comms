import { Router, raw } from 'express';
import { z } from 'zod';
import { all, get, run, nowIso } from '../db/db.js';
import { config } from '../config.js';
import { ah, audit, assertCanAccessAgent, consultantScope, HttpError, requireRole } from '../lib/http.js';
import { verifyMetaSignature } from '../lib/security.js';
import { consultant, RESPONSE_STATUSES } from '../services/history.js';
import * as gmail from '../services/gmail.js';
import * as wa from '../services/whatsapp.js';

export const emailsRouter = Router();
export const whatsappRouter = Router();
export const whatsappWebhookRouter = Router();

// ---------------- Email log ----------------
emailsRouter.get('/sent', (req, res) => {
  const s = consultantScope(req.user!);
  res.json(all(`SELECT l.id, l.agent_id, c.company_name, l.employee_id, e.name AS employee_name, l.sender_email, l.recipient_name,
                       l.recipient_email, l.cc, l.bcc, l.subject, l.body, l.attachment_names, l.sent_at,
                       l.gmail_message_id, l.gmail_thread_id, l.delivery_status, l.source, l.remarks,
                       (SELECT count(*) FROM email_replies r WHERE r.gmail_thread_id = l.gmail_thread_id) AS reply_count,
                       (SELECT max(received_at) FROM email_replies r WHERE r.gmail_thread_id = l.gmail_thread_id) AS reply_date
                  FROM email_log l LEFT JOIN consultants c ON c.agent_id = l.agent_id LEFT JOIN employees e ON e.id = l.employee_id
                 WHERE ${s.sql} ORDER BY l.sent_at DESC`, ...s.params));
});

emailsRouter.get('/replies', (req, res) => {
  const s = consultantScope(req.user!);
  res.json(all(`SELECT r.id, r.agent_id, c.company_name, r.from_email, r.from_name, r.subject, substr(r.body, 1, 300) AS preview,
                       r.received_at, r.gmail_message_id, r.gmail_thread_id, r.classification, r.handled, e.name AS assigned_employee
                  FROM email_replies r LEFT JOIN consultants c ON c.agent_id = r.agent_id LEFT JOIN employees e ON e.id = c.assigned_employee_id
                 WHERE ${s.sql} ORDER BY r.received_at DESC`, ...s.params));
});

/** One conversation: our sent emails and the consultant's replies in time order. */
emailsRouter.get('/thread/:threadId', ah(async (req, res) => {
  const t = String(req.params.threadId);
  const sent = all(`SELECT l.*, e.name AS employee_name, 'sent' AS direction, l.sent_at AS at FROM email_log l LEFT JOIN employees e ON e.id = l.employee_id WHERE gmail_thread_id = ?`, t);
  const replies = all(`SELECT *, 'reply' AS direction, received_at AS at FROM email_replies WHERE gmail_thread_id = ?`, t);
  const agentId = sent[0]?.agent_id ?? replies[0]?.agent_id;
  if (!agentId) throw new HttpError(404, 'Conversation not found.');
  assertCanAccessAgent(req.user!, agentId);
  res.json({ agentId, messages: [...sent, ...replies].sort((a, b) => String(a.at).localeCompare(String(b.at))) });
}));

emailsRouter.get('/sent/:id', ah(async (req, res) => {
  const m = get('SELECT * FROM email_log WHERE id = ?', Number(req.params.id));
  if (!m) throw new HttpError(404, 'Email not found.');
  if (m.agent_id) assertCanAccessAgent(req.user!, m.agent_id);
  res.json(m);
}));

emailsRouter.get('/replies/:id', ah(async (req, res) => {
  const m = get('SELECT * FROM email_replies WHERE id = ?', Number(req.params.id));
  if (!m) throw new HttpError(404, 'Reply not found.');
  if (m.agent_id) assertCanAccessAgent(req.user!, m.agent_id);
  res.json(m);
}));

/** The team reads the reply and records what it means; the consultant's status follows. */
emailsRouter.post('/replies/:id/classify', ah(async (req, res) => {
  const { classification } = z.object({ classification: z.enum(RESPONSE_STATUSES) }).parse(req.body);
  const r = get('SELECT * FROM email_replies WHERE id = ?', Number(req.params.id));
  if (!r) throw new HttpError(404, 'Reply not found.');
  assertCanAccessAgent(req.user!, r.agent_id);
  run('UPDATE email_replies SET classification = ?, handled = 1 WHERE id = ?', classification, r.id);
  run('UPDATE consultants SET response_status = ?, updated_at = ? WHERE agent_id = ?', classification, nowIso(), r.agent_id);
  audit(req.user, 'classify_reply', 'email_reply', r.id, { classification, agentId: r.agent_id });
  res.json({ ok: true });
}));

emailsRouter.post('/sync', ah(async (req, res) => {
  const result = await gmail.sync();
  audit(req.user, 'gmail_sync', 'gmail', null, result);
  res.json({ ...result, account: gmail.activeAccount()?.email, lastSyncAt: gmail.activeAccount()?.last_sync_at });
}));

// ---------------- WhatsApp ----------------
whatsappRouter.get('/messages', (req, res) => {
  const s = consultantScope(req.user!);
  res.json(all(`SELECT w.*, c.company_name, e.name AS employee_name,
                       (SELECT count(*) FROM whatsapp_replies r WHERE r.from_number = replace(w.recipient_number, '+', '') AND r.received_at > w.sent_at) AS replies_after
                  FROM whatsapp_log w LEFT JOIN consultants c ON c.agent_id = w.agent_id LEFT JOIN employees e ON e.id = w.employee_id
                 WHERE ${s.sql} ORDER BY w.sent_at DESC`, ...s.params));
});

whatsappRouter.get('/replies', (req, res) => {
  const s = consultantScope(req.user!);
  res.json(all(`SELECT r.*, c.company_name FROM whatsapp_replies r LEFT JOIN consultants c ON c.agent_id = r.agent_id
                 WHERE ${s.sql} ORDER BY r.received_at DESC`, ...s.params));
});

whatsappRouter.get('/templates', (_req, res) => res.json(wa.listTemplates()));

whatsappRouter.post('/templates', requireRole('Admin'), ah(async (req, res) => {
  const b = z.object({ name: z.string().regex(/^[a-z0-9_]+$/, 'Use the exact template name from WhatsApp Manager (lowercase, underscores)'),
    language: z.string().min(2), body_preview: z.string().min(1), param_fields: z.array(z.string()), active: z.boolean().default(true) }).parse(req.body);
  run(`INSERT INTO whatsapp_templates (name, language, body_preview, param_fields, active) VALUES (?,?,?,?,?)
       ON CONFLICT(name) DO UPDATE SET language=excluded.language, body_preview=excluded.body_preview, param_fields=excluded.param_fields, active=excluded.active`,
    b.name, b.language, b.body_preview, JSON.stringify(b.param_fields), Number(b.active));
  audit(req.user, 'upsert', 'whatsapp_template', b.name, b);
  res.json({ ok: true });
}));

const PARAM_SOURCES: Record<string, (c: Record<string, any>, employee: string) => string> = {
  contact_or_team: (c) => c.contact_person || `${c.company_name} Team`,
  company_name: (c) => c.company_name,
  city: (c) => c.city ?? '',
  employee_name: (_c, e) => e,
};
export const WA_PARAM_FIELDS = Object.keys(PARAM_SOURCES);

whatsappRouter.post('/preview', ah(async (req, res) => {
  const b = z.object({ agentId: z.string(), template: z.string().optional() }).parse(req.body);
  assertCanAccessAgent(req.user!, b.agentId);
  const c = consultant(b.agentId)!;
  const number = c.whatsapp_number ?? null;
  const out: Record<string, unknown> = { number, windowOpen: number ? wa.serviceWindowOpen(number) : false,
    mobiles: (JSON.parse(c.phones_json) as { e164: string; kind: string }[]).filter((p) => p.kind === 'mobile').map((p) => p.e164) };
  if (b.template) {
    const t = get('SELECT * FROM whatsapp_templates WHERE name = ?', b.template);
    if (!t) throw new HttpError(404, 'Template not found.');
    const params = (JSON.parse(t.param_fields) as string[]).map((f) => PARAM_SOURCES[f]?.(c, req.user!.name) ?? '');
    out.params = params;
    out.text = String(t.body_preview).replace(/\{\{(\d+)\}\}/g, (_m, n) => params[Number(n) - 1] ?? '');
  }
  res.json(out);
}));

whatsappRouter.post('/send', ah(async (req, res) => {
  const b = z.object({ agentId: z.string(), template: z.string().optional(), text: z.string().max(4096).optional(),
    confirm: z.literal(true), confirmNumber: z.string() }).parse(req.body);
  assertCanAccessAgent(req.user!, b.agentId);
  const c = consultant(b.agentId)!;
  const to = c.whatsapp_number;
  if (!to) throw new HttpError(400, 'No confirmed WhatsApp number for this consultant. Set it in the consultant profile first.');
  if (b.confirmNumber !== to) throw new HttpError(400, 'The confirmed number does not match.');
  let id: string, content: string, type: string, templateName: string | null = null;
  if (b.template) {
    const t = get('SELECT * FROM whatsapp_templates WHERE name = ? AND active = 1', b.template);
    if (!t) throw new HttpError(404, 'Template not found or inactive.');
    const params = (JSON.parse(t.param_fields) as string[]).map((f) => PARAM_SOURCES[f]?.(c, req.user!.name) ?? '');
    content = String(t.body_preview).replace(/\{\{(\d+)\}\}/g, (_m, n) => params[Number(n) - 1] ?? '');
    try { id = await wa.sendTemplate(to, t.name, t.language, params); } catch (e: any) { return failed(e, 'template', content, t.name); }
    type = 'template'; templateName = t.name;
  } else {
    if (!b.text?.trim()) throw new HttpError(400, 'Choose a template or type a message.');
    if (!wa.serviceWindowOpen(to)) throw new HttpError(400, 'Free-text messages are only allowed within 24 hours of the consultant\'s last WhatsApp message. Use an approved template.');
    content = b.text.trim();
    try { id = await wa.sendText(to, content); } catch (e: any) { return failed(e, 'text', content, null); }
    type = 'text';
  }
  const r = run(`INSERT INTO whatsapp_log (agent_id, employee_id, business_number, recipient_number, message_type, template_name, content, sent_at, wa_message_id, delivery_status)
                 VALUES (?,?,?,?,?,?,?,?,?, 'Sent')`, b.agentId, req.user!.id, config.whatsapp.businessNumber || null, to, type, templateName, content, nowIso(), id);
  audit(req.user, 'send', 'whatsapp', Number(r.lastInsertRowid), { agentId: b.agentId, waMessageId: id });
  res.json({ ok: true, id: Number(r.lastInsertRowid), waMessageId: id });

  function failed(e: any, kind: string, text: string, tpl: string | null) {
    const msg = String(e?.message ?? e);
    run(`INSERT INTO whatsapp_log (agent_id, employee_id, business_number, recipient_number, message_type, template_name, content, sent_at, delivery_status, failure_reason)
         VALUES (?,?,?,?,?,?,?,?, 'Failed', ?)`, b.agentId, req.user!.id, config.whatsapp.businessNumber || null, to!, kind, tpl, text, nowIso(), msg);
    audit(req.user, 'send_failed', 'whatsapp', b.agentId, { error: msg });
    res.status(502).json({ error: `WhatsApp could not send the message: ${msg}` });
  }
}));

// Public webhook (Meta calls this). Signature checked against the raw body.
whatsappWebhookRouter.get('/', (req, res) => {
  if (req.query['hub.mode'] === 'subscribe' && config.whatsapp.verifyToken && req.query['hub.verify_token'] === config.whatsapp.verifyToken) {
    res.status(200).send(String(req.query['hub.challenge'] ?? ''));
  } else res.sendStatus(403);
});

whatsappWebhookRouter.post('/', raw({ type: '*/*', limit: '2mb' }), (req, res) => {
  const body = req.body as Buffer;
  if (!verifyMetaSignature(body, req.header('x-hub-signature-256'), config.whatsapp.appSecret)) return res.sendStatus(401);
  try {
    const result = wa.handleWebhook(JSON.parse(body.toString('utf8')));
    res.json(result);
  } catch (e) {
    console.error('WhatsApp webhook error', e);
    res.sendStatus(500);
  }
});
