import { Router } from 'express';
import { all, get } from '../db/db.js';
import { consultantScope, type Employee } from '../lib/http.js';

export const reportsRouter = Router();

interface Filters { from?: string; to?: string; employeeId?: number; channel?: string; agentId?: string; q?: string; country?: string; status?: string }

function readFilters(q: Record<string, unknown>): Filters {
  const s = (k: string) => (typeof q[k] === 'string' && q[k] ? String(q[k]) : undefined);
  return { from: s('from'), to: s('to'), employeeId: s('employeeId') ? Number(s('employeeId')) : undefined,
    channel: s('channel'), agentId: s('agentId'), q: s('q'), country: s('country'), status: s('status') };
}

/** WHERE clause on the consultants table (alias c) for the consultant-level filters. */
function consultantWhere(user: Employee, f: Filters) {
  const scope = consultantScope(user);
  const parts = [scope.sql];
  const params: (string | number)[] = [...scope.params];
  if (f.agentId) { parts.push('c.agent_id = ?'); params.push(f.agentId); }
  if (f.q) { parts.push('(c.company_name LIKE ? OR c.agent_id LIKE ?)'); params.push(`%${f.q}%`, `%${f.q}%`); }
  if (f.country) { parts.push('c.country = ?'); params.push(f.country); }
  if (f.status) { parts.push('c.response_status = ?'); params.push(f.status); }
  return { sql: parts.join(' AND '), params };
}

function range(col: string, f: Filters) {
  const parts: string[] = []; const params: string[] = [];
  if (f.from) { parts.push(`${col} >= ?`); params.push(f.from); }
  if (f.to) { parts.push(`${col} < ?`); params.push(f.to); }
  return { sql: parts.length ? parts.join(' AND ') : '1=1', params };
}

const n = (r: Record<string, any> | undefined) => Number(r?.n ?? 0);

reportsRouter.get('/kpis', (req, res) => {
  const f = readFilters(req.query);
  const cw = consultantWhere(req.user!, f);
  const email = f.channel !== 'WhatsApp', whats = f.channel !== 'Email';
  const emp = (col: string) => (f.employeeId ? { sql: `${col} = ?`, params: [f.employeeId] } : { sql: '1=1', params: [] as number[] });

  const sentR = range('l.sent_at', f), repR = range('r.received_at', f), waR = range('w.sent_at', f);
  const kpis = {
    totalConsultants: n(get(`SELECT count(*) n FROM consultants c WHERE ${cw.sql} AND ${emp('c.assigned_employee_id').sql}`, ...cw.params, ...emp('').params)),
    emailsSent: email ? n(get(`SELECT count(*) n FROM email_log l JOIN consultants c ON c.agent_id = l.agent_id
                               WHERE ${cw.sql} AND ${sentR.sql} AND ${emp('l.employee_id').sql}`, ...cw.params, ...sentR.params, ...emp('').params)) : 0,
    whatsappSent: whats ? n(get(`SELECT count(*) n FROM whatsapp_log w JOIN consultants c ON c.agent_id = w.agent_id
                                 WHERE ${cw.sql} AND ${waR.sql} AND w.delivery_status != 'Failed' AND ${emp('w.employee_id').sql}`, ...cw.params, ...waR.params, ...emp('').params)) : 0,
    emailReplies: email ? n(get(`SELECT count(*) n FROM email_replies r JOIN consultants c ON c.agent_id = r.agent_id
                                 WHERE ${cw.sql} AND ${repR.sql} AND ${emp('c.assigned_employee_id').sql}`, ...cw.params, ...repR.params, ...emp('').params)) : 0,
    whatsappReplies: whats ? n(get(`SELECT count(*) n FROM whatsapp_replies r JOIN consultants c ON c.agent_id = r.agent_id
                                    WHERE ${cw.sql} AND ${repR.sql} AND ${emp('c.assigned_employee_id').sql}`, ...cw.params, ...repR.params, ...emp('').params)) : 0,
    emailFollowUpsPending: email ? n(get(`SELECT count(*) n FROM follow_ups fu JOIN consultants c ON c.agent_id = fu.agent_id
                                          WHERE ${cw.sql} AND fu.status = 'Pending' AND fu.channel = 'Email' AND ${emp('fu.assigned_to').sql}`, ...cw.params, ...emp('').params)) : 0,
    whatsappFollowUpsPending: whats ? n(get(`SELECT count(*) n FROM follow_ups fu JOIN consultants c ON c.agent_id = fu.agent_id
                                             WHERE ${cw.sql} AND fu.status = 'Pending' AND fu.channel = 'WhatsApp' AND ${emp('fu.assigned_to').sql}`, ...cw.params, ...emp('').params)) : 0,
    failedMessages:
      (whats ? n(get(`SELECT count(*) n FROM whatsapp_log w JOIN consultants c ON c.agent_id = w.agent_id
                      WHERE ${cw.sql} AND ${waR.sql} AND w.delivery_status = 'Failed' AND ${emp('w.employee_id').sql}`, ...cw.params, ...waR.params, ...emp('').params)) : 0) +
      (email ? n(get(`SELECT count(*) n FROM email_drafts d JOIN consultants c ON c.agent_id = d.agent_id
                      WHERE ${cw.sql} AND d.sent_status = 'Failed' AND ${range('d.updated_at', f).sql} AND ${emp('d.created_by').sql}`,
                      ...cw.params, ...range('d.updated_at', f).params, ...emp('').params)) : 0),
  };
  const statusBreakdown = all(`SELECT c.response_status AS status, count(*) AS count FROM consultants c
                               WHERE ${cw.sql} AND ${emp('c.assigned_employee_id').sql} GROUP BY c.response_status ORDER BY count DESC`, ...cw.params, ...emp('').params);
  const recent = all(`SELECT * FROM (
        SELECT 'Email sent' AS kind, l.sent_at AS at, l.agent_id, c.company_name, l.subject AS title FROM email_log l JOIN consultants c ON c.agent_id = l.agent_id WHERE ${cw.sql}
        UNION ALL SELECT 'Email reply', r.received_at, r.agent_id, c.company_name, r.subject FROM email_replies r JOIN consultants c ON c.agent_id = r.agent_id WHERE ${cw.sql}
        UNION ALL SELECT 'WhatsApp sent', w.sent_at, w.agent_id, c.company_name, coalesce(w.template_name, substr(w.content,1,60)) FROM whatsapp_log w JOIN consultants c ON c.agent_id = w.agent_id WHERE ${cw.sql}
        UNION ALL SELECT 'WhatsApp reply', r.received_at, r.agent_id, c.company_name, substr(r.content,1,60) FROM whatsapp_replies r JOIN consultants c ON c.agent_id = r.agent_id WHERE ${cw.sql}
      ) ORDER BY at DESC LIMIT 12`, ...cw.params, ...cw.params, ...cw.params, ...cw.params);
  res.json({ kpis, statusBreakdown, recent });
});

reportsRouter.get('/team', (req, res) => {
  const f = readFilters(req.query);
  const scope = req.user!.role === 'Employee' ? 'e.id = ?' : '1=1';
  const scopeP = req.user!.role === 'Employee' ? [req.user!.id] : [];
  const R = (col: string) => range(col, f);
  const rows = all(`
    SELECT e.id, e.name, e.role, e.active,
      (SELECT count(*) FROM consultants c WHERE c.assigned_employee_id = e.id) AS assigned,
      (SELECT count(*) FROM email_drafts d WHERE d.created_by = e.id AND ${R('d.created_at').sql}) AS drafted,
      (SELECT count(DISTINCT a.entity_id) FROM audit_logs a WHERE a.employee_id = e.id AND a.action = 'save_to_gmail' AND ${R('a.created_at').sql}) AS saved_to_gmail,
      (SELECT count(*) FROM email_log l WHERE l.employee_id = e.id AND ${R('l.sent_at').sql}) AS emails_sent,
      (SELECT count(*) FROM email_replies r JOIN consultants c ON c.agent_id = r.agent_id WHERE c.assigned_employee_id = e.id AND ${R('r.received_at').sql}) AS email_replies,
      (SELECT count(*) FROM whatsapp_log w WHERE w.employee_id = e.id AND w.delivery_status != 'Failed' AND ${R('w.sent_at').sql}) AS whatsapp_sent,
      (SELECT count(*) FROM whatsapp_replies r JOIN consultants c ON c.agent_id = r.agent_id WHERE c.assigned_employee_id = e.id AND ${R('r.received_at').sql}) AS whatsapp_replies,
      (SELECT count(*) FROM follow_ups fu WHERE fu.completed_by = e.id AND fu.status = 'Completed' AND ${R('fu.completed_at').sql}) AS followups_completed,
      (SELECT count(*) FROM follow_ups fu WHERE fu.assigned_to = e.id AND fu.status = 'Pending') AS followups_pending
    FROM employees e WHERE ${scope} ORDER BY e.active DESC, e.name`,
    ...R('').params, ...R('').params, ...R('').params, ...R('').params, ...R('').params, ...R('').params, ...R('').params, ...scopeP);
  res.json(rows);
});

reportsRouter.get('/activity', (req, res) => {
  const f = readFilters(req.query);
  const period = ['daily', 'weekly', 'monthly'].includes(String(req.query.period)) ? String(req.query.period) : 'daily';
  const ist = (col: string) => `datetime(${col}, '+330 minutes')`;
  const bucket = (col: string) => period === 'monthly' ? `strftime('%Y-%m', ${ist(col)})`
    : period === 'weekly' ? `date(${ist(col)}, '-6 days', 'weekday 1')` : `date(${ist(col)})`;
  const cw = consultantWhere(req.user!, f);
  const empF = (col: string) => (f.employeeId ? ` AND ${col} = ${Number(f.employeeId)}` : '');
  const q = (table: string, alias: string, col: string, extra = '', empCol = '') => {
    const r = range(`${alias}.${col}`, f);
    return all<{ b: string; n: number }>(`SELECT ${bucket(`${alias}.${col}`)} AS b, count(*) AS n FROM ${table} ${alias}
      JOIN consultants c ON c.agent_id = ${alias}.agent_id WHERE ${cw.sql} AND ${r.sql} ${extra} ${empCol ? empF(empCol) : ''} GROUP BY b`, ...cw.params, ...r.params);
  };
  const series: Record<string, { b: string; n: number }[]> = {
    drafted: q('email_drafts', 'd', 'created_at', '', 'd.created_by'),
    emails_sent: q('email_log', 'l', 'sent_at', '', 'l.employee_id'),
    email_replies: q('email_replies', 'r', 'received_at', '', 'c.assigned_employee_id'),
    whatsapp_sent: q('whatsapp_log', 'w', 'sent_at', "AND w.delivery_status != 'Failed'", 'w.employee_id'),
    whatsapp_replies: q('whatsapp_replies', 'x', 'received_at', '', 'c.assigned_employee_id'),
    followups_completed: q('follow_ups', 'fu', 'completed_at', "AND fu.status = 'Completed'", 'fu.completed_by'),
  };
  const buckets = [...new Set(Object.values(series).flat().map((r) => r.b))].sort();
  res.json({ period, rows: buckets.map((b) => ({ period: b, ...Object.fromEntries(Object.entries(series).map(([k, v]) => [k, v.find((r) => r.b === b)?.n ?? 0])) })) });
});
