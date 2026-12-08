import { all, get, run, nowIso } from '../db/db.js';
import { general } from './seed.js';

const TERMINAL = ['Not interested', 'Partner'];

/**
 * Creates follow-up reminders (never sends anything). For each consultant whose
 * last email has no reply, a reminder is due `followup_interval_days` later,
 * until `max_no_response_followups` follow-ups have gone unanswered.
 */
export function runFollowUpEngine(): { created: number; markedNoResponse: number } {
  const g = general();
  let created = 0, markedNoResponse = 0;
  const rows = all<{ agent_id: string; assigned_employee_id: number | null; response_status: string; last_sent: string; last_reply: string | null; sent_since_reply: number }>(
    `SELECT c.agent_id, c.assigned_employee_id, c.response_status,
            (SELECT max(sent_at) FROM email_log l WHERE l.agent_id = c.agent_id) AS last_sent,
            (SELECT max(received_at) FROM email_replies r WHERE r.agent_id = c.agent_id) AS last_reply,
            (SELECT count(*) FROM email_log l WHERE l.agent_id = c.agent_id
               AND l.sent_at > coalesce((SELECT max(received_at) FROM email_replies r WHERE r.agent_id = c.agent_id), '')) AS sent_since_reply
       FROM consultants c
      WHERE EXISTS (SELECT 1 FROM email_log l WHERE l.agent_id = c.agent_id)`);

  for (const r of rows) {
    if (TERMINAL.includes(r.response_status)) continue;
    if (r.last_reply && r.last_reply > r.last_sent) continue;          // they replied – the team handles it
    const followUpsDone = Math.max(0, r.sent_since_reply - (r.last_reply ? 0 : 1));
    const due = new Date(new Date(r.last_sent).getTime() + g.followup_interval_days * 86400000);

    if (due.getTime() <= Date.now() && ['Initial email sent', 'Not contacted'].includes(r.response_status)) {
      run(`UPDATE consultants SET response_status = 'No response', updated_at = ? WHERE agent_id = ?`, nowIso(), r.agent_id);
      markedNoResponse++;
    }
    if (followUpsDone >= g.max_no_response_followups) continue;
    if (get(`SELECT 1 FROM follow_ups WHERE agent_id = ? AND status = 'Pending'`, r.agent_id)) continue;
    if (get(`SELECT 1 FROM follow_ups WHERE agent_id = ? AND created_at >= ?`, r.agent_id, r.last_sent)) continue;
    run(`INSERT INTO follow_ups (agent_id, assigned_to, channel, due_date, reason) VALUES (?,?, 'Email', ?, ?)`,
      r.agent_id, r.assigned_employee_id, due.toISOString().slice(0, 10),
      followUpsDone === 0 ? 'No reply to initial email' : `No reply after ${followUpsDone} follow-up(s)`);
    created++;
  }
  return { created, markedNoResponse };
}
