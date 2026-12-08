import { Router } from 'express';
import { z } from 'zod';
import { all, get, run, nowIso } from '../db/db.js';
import { ah, audit, assertCanAccessAgent, consultantScope, HttpError, requireRole } from '../lib/http.js';
import { history, consultant, adviseNextEmail, RESPONSE_STATUSES } from '../services/history.js';

export const consultantsRouter = Router();

/** Consultant list with communication counts (computed from real log tables). */
export function consultantRows(where: string, params: (string | number)[]) {
  return all(`
    SELECT c.agent_id, c.agent_name, c.company_name, c.contact_person, c.city, c.state, c.country,
           c.email_raw, c.primary_email, c.emails_json, c.phone_raw, c.phones_json, c.whatsapp_number,
           c.website_url, c.source_type, c.address, c.company_group, c.assigned_employee_id, e.name AS assigned_employee,
           c.follow_up_date, c.response_status, c.partnership_interest, c.partnership_status, c.remarks, c.data_issues_json,
           (SELECT min(sent_at) FROM email_log l WHERE l.agent_id = c.agent_id) AS first_email_date,
           (SELECT max(sent_at) FROM email_log l WHERE l.agent_id = c.agent_id) AS last_email_date,
           (SELECT count(*) FROM email_log l WHERE l.agent_id = c.agent_id) AS emails_sent,
           (SELECT count(*) FROM email_replies r WHERE r.agent_id = c.agent_id) AS email_replies,
           (SELECT count(*) FROM whatsapp_log w WHERE w.agent_id = c.agent_id) AS whatsapp_sent,
           (SELECT count(*) FROM whatsapp_replies w WHERE w.agent_id = c.agent_id) AS whatsapp_replies,
           (SELECT min(due_date) FROM follow_ups f WHERE f.agent_id = c.agent_id AND f.status = 'Pending') AS next_follow_up
      FROM consultants c LEFT JOIN employees e ON e.id = c.assigned_employee_id
     WHERE ${where}
     ORDER BY c.agent_id`, ...params);
}

consultantsRouter.get('/', (req, res) => {
  const s = consultantScope(req.user!);
  res.json(consultantRows(s.sql, s.params));
});

consultantsRouter.get('/meta', (_req, res) => {
  res.json({
    statuses: RESPONSE_STATUSES,
    cities: all('SELECT DISTINCT city FROM consultants WHERE city IS NOT NULL ORDER BY city').map((r) => r.city),
    countries: all('SELECT DISTINCT country FROM consultants WHERE country IS NOT NULL ORDER BY country').map((r) => r.country),
    states: all('SELECT DISTINCT state FROM consultants WHERE state IS NOT NULL ORDER BY state').map((r) => r.state),
    duplicateGroups: all(`SELECT company_group, group_concat(agent_id, ', ') AS agent_ids, count(*) AS n
                          FROM consultants GROUP BY company_group HAVING n > 1`),
  });
});

consultantsRouter.get('/:id', ah(async (req, res) => {
  const id = String(req.params.id);
  assertCanAccessAgent(req.user!, id);
  const c = consultant(id)!;
  res.json({ consultant: c, ...history(id), advice: adviseNextEmail(id),
    branches: all('SELECT agent_id, address, primary_email FROM consultants WHERE company_group = ? AND agent_id != ?', c.company_group, id) });
}));

const Patch = z.object({
  contact_person: z.string().max(120).nullable().optional(),
  state: z.string().max(80).nullable().optional(),
  primary_email: z.string().email().nullable().optional(),
  whatsapp_number: z.string().regex(/^\+\d{8,15}$/, 'Use international format, e.g. +919876543210').nullable().optional(),
  response_status: z.enum(RESPONSE_STATUSES).optional(),
  partnership_interest: z.string().max(200).nullable().optional(),
  partnership_status: z.string().max(200).nullable().optional(),
  follow_up_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  remarks: z.string().max(4000).nullable().optional(),
  assigned_employee_id: z.number().int().nullable().optional(),
});

consultantsRouter.patch('/:id', ah(async (req, res) => {
  const id = String(req.params.id);
  assertCanAccessAgent(req.user!, id);
  const b = Patch.parse(req.body);
  if ('assigned_employee_id' in b && req.user!.role === 'Employee') throw new HttpError(403, 'Only Managers and Admins can assign consultants.');
  const before = consultant(id)!;
  if (b.primary_email) {
    const known = (JSON.parse(before.emails_json) as string[]).includes(b.primary_email.toLowerCase());
    if (!known) {
      // A new address typed in by the team – keep it, and record where it came from.
      const list = [...JSON.parse(before.emails_json), b.primary_email.toLowerCase()];
      run('UPDATE consultants SET emails_json = ? WHERE agent_id = ?', JSON.stringify(list), id);
    }
  }
  const keys = Object.keys(b) as (keyof typeof b)[];
  if (!keys.length) return res.json(consultant(id));
  run(`UPDATE consultants SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE agent_id = ?`,
    ...keys.map((k) => (b[k] === undefined ? null : (b[k] as string | number | null))), nowIso(), id);
  const changes = Object.fromEntries(keys.map((k) => [k, { from: before[k], to: b[k] }]));
  audit(req.user, 'update', 'consultant', id, changes);
  res.json(consultant(id));
}));

consultantsRouter.post('/assign', requireRole('Admin', 'Manager'), ah(async (req, res) => {
  const b = z.object({ agentIds: z.array(z.string()).min(1), employeeId: z.number().int().nullable() }).parse(req.body);
  if (b.employeeId != null && !get('SELECT 1 FROM employees WHERE id = ? AND active = 1', b.employeeId)) throw new HttpError(400, 'Employee not found.');
  for (const a of b.agentIds) run('UPDATE consultants SET assigned_employee_id = ?, updated_at = ? WHERE agent_id = ?', b.employeeId, nowIso(), a);
  run(`UPDATE follow_ups SET assigned_to = ? WHERE status = 'Pending' AND agent_id IN (${b.agentIds.map(() => '?').join(',')})`, b.employeeId, ...b.agentIds);
  audit(req.user, 'assign', 'consultant', b.agentIds.join(','), { employeeId: b.employeeId });
  res.json({ ok: true, count: b.agentIds.length });
}));
