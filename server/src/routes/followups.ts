import { Router } from 'express';
import { z } from 'zod';
import { all, get, run, nowIso } from '../db/db.js';
import { ah, audit, assertCanAccessAgent, consultantScope, HttpError } from '../lib/http.js';
import { runFollowUpEngine } from '../services/followups.js';

export const followupsRouter = Router();

followupsRouter.get('/', ah(async (req, res) => {
  runFollowUpEngine();
  const s = consultantScope(req.user!);
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const consultants = all(`SELECT c.agent_id, c.company_name, c.city, c.primary_email, c.whatsapp_number, c.response_status,
                                  e.name AS assigned_employee, c.assigned_employee_id,
                                  (SELECT max(sent_at) FROM email_log l WHERE l.agent_id = c.agent_id) AS last_email_date,
                                  (SELECT max(received_at) FROM email_replies r WHERE r.agent_id = c.agent_id) AS last_reply_date
                             FROM consultants c LEFT JOIN employees e ON e.id = c.assigned_employee_id WHERE ${s.sql} ORDER BY c.agent_id`, ...s.params);
  const reminders = all(`SELECT f.*, c.company_name, c.response_status, e.name AS assigned_to_name
                           FROM follow_ups f JOIN consultants c ON c.agent_id = f.agent_id LEFT JOIN employees e ON e.id = f.assigned_to
                          WHERE ${s.sql} ORDER BY f.due_date`, ...s.params);
  const pending = reminders.filter((r) => r.status === 'Pending');
  const by = (st: string) => consultants.filter((c) => c.response_status === st);
  res.json({
    today,
    buckets: {
      notContacted: by('Not contacted'),
      initialSent: by('Initial email sent'),
      noResponse: by('No response'),
      dueToday: pending.filter((r) => r.due_date === today),
      overdue: pending.filter((r) => r.due_date < today),
      upcoming: pending.filter((r) => r.due_date > today),
      replied: by('Replied'),
      positive: by('Positive response'),
      infoRequested: by('Information requested'),
      meetingRequested: by('Meeting requested'),
      inDiscussion: by('Partnership discussion'),
      partners: by('Partner'),
      notInterested: by('Not interested'),
    },
    completed: reminders.filter((r) => r.status === 'Completed').slice(-200),
  });
}));

followupsRouter.post('/', ah(async (req, res) => {
  const b = z.object({ agentId: z.string(), dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), channel: z.enum(['Email', 'WhatsApp', 'Call']), reason: z.string().max(300).optional() }).parse(req.body);
  assertCanAccessAgent(req.user!, b.agentId);
  const c = get('SELECT assigned_employee_id FROM consultants WHERE agent_id = ?', b.agentId)!;
  const r = run('INSERT INTO follow_ups (agent_id, assigned_to, channel, due_date, reason) VALUES (?,?,?,?,?)',
    b.agentId, c.assigned_employee_id ?? req.user!.id, b.channel, b.dueDate, b.reason ?? 'Manual reminder');
  audit(req.user, 'create', 'follow_up', Number(r.lastInsertRowid), b);
  res.json({ id: Number(r.lastInsertRowid) });
}));

followupsRouter.post('/:id/:action', ah(async (req, res) => {
  const action = String(req.params.action);
  if (!['complete', 'cancel'].includes(action)) throw new HttpError(404, 'Unknown action.');
  const f = get('SELECT * FROM follow_ups WHERE id = ?', Number(req.params.id));
  if (!f) throw new HttpError(404, 'Follow-up not found.');
  assertCanAccessAgent(req.user!, f.agent_id);
  const { remarks } = z.object({ remarks: z.string().max(1000).optional() }).parse(req.body ?? {});
  run(`UPDATE follow_ups SET status = ?, completed_at = ?, completed_by = ?, remarks = coalesce(?, remarks) WHERE id = ?`,
    action === 'complete' ? 'Completed' : 'Cancelled', nowIso(), req.user!.id, remarks ?? null, f.id);
  audit(req.user, action, 'follow_up', f.id, { remarks });
  res.json({ ok: true });
}));
