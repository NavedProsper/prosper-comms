import ExcelJS from 'exceljs';
import { all, get, run, tx, nowIso } from '../db/db.js';

/**
 * Imports the consultant sheet (Agents tab). Original cell values are stored
 * verbatim (email_raw, phone_raw, raw_row_json). Parsed/normalised values are
 * stored next to them. Nothing is invented: if an email or number is not in
 * the sheet, the field stays empty and a data issue is recorded.
 *
 * Re-importing is safe: existing consultants keep every field the team has
 * edited in the dashboard (contact person, assignment, status, primary email,
 * WhatsApp number, remarks). Only the sheet-sourced columns are refreshed.
 */

const HEADER_MAP: Record<string, string[]> = {
  agent_id: ['agentid', 'agent id', 'id'],
  agent_name: ['agent name', 'agentname'],
  company_name: ['company name', 'company'],
  contact_person: ['contact person'],
  city: ['city'],
  state: ['state'],
  country: ['country'],
  email: ['email id', 'email', 'email address'],
  phone: ['contact number', 'phone', 'mobile', 'contact no'],
  website: ['website / source url', 'website url', 'website'],
  source_type: ['source type', 'source of information', 'source'],
  address: ['address', 'branch'],
  follow_up_date: ['follow-up date', 'followup date', 'follow up date'],
  partnership_status: ['partnership status', 'status'],
  remarks: ['remarks', 'notes'],
};

const norm = (s: string) => s.toLowerCase().replace(/\./g, '').replace(/\s+/g, ' ').trim();

function cellText(v: ExcelJS.CellValue): string {
  if (v == null) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') {
    if ('text' in v && typeof v.text === 'string') return v.text.trim();       // hyperlink
    if ('richText' in v) return v.richText.map((r) => r.text).join('').trim();
    if ('result' in v) return String(v.result ?? '').trim();                    // formula
    if ('hyperlink' in v) return String((v as { hyperlink: string }).hyperlink);
  }
  return String(v).trim();
}

export function parseEmails(raw: string): string[] {
  const found = raw.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) ?? [];
  return [...new Set(found.map((e) => e.toLowerCase()))];
}

export interface ParsedPhone { e164: string; kind: 'mobile' | 'landline' | 'unknown'; whatsappMarked: boolean; original: string }

export function parsePhones(raw: string): { phones: ParsedPhone[]; issues: string[] } {
  const issues: string[] = [];
  const phones: ParsedPhone[] = [];
  for (const partRaw of raw.split(/[;,/\n]/)) {
    const part = partRaw.trim();
    if (!part) continue;
    const whatsappMarked = /whats\s*app/i.test(part);
    let digitsPart = part;
    const range = part.match(/(\d)\s*-\s*(\d{1,3})\s*$/);
    if (range) {
      issues.push(`Number range "${part}" – confirm the individual numbers`);
      digitsPart = part.replace(/\s*-\s*\d{1,3}\s*$/, '');
    }
    let d = digitsPart.replace(/\D/g, '');
    if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
    else if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
    if (d.length !== 10) {
      issues.push(`Could not read phone number "${part}"`);
      continue;
    }
    const kind: ParsedPhone['kind'] = /^[6-9]/.test(d) ? 'mobile' : /^[1-5]/.test(d) ? 'landline' : 'unknown';
    phones.push({ e164: `+91${d}`, kind, whatsappMarked, original: part });
  }
  return { phones, issues };
}

export const companyGroupKey = (name: string) =>
  name.toLowerCase().split('/')[0].replace(/\b(pvt|private|ltd|limited|llp)\b/g, '').replace(/[^a-z0-9]/g, '');

export interface ImportReport {
  sheet: string;
  rowsRead: number;
  inserted: number;
  updated: number;
  skipped: { row: number; reason: string }[];
  columnMapping: Record<string, string | null>;
  unmappedColumns: string[];
  issues: { agentId: string; issues: string[] }[];
  otherTabs: { name: string; dataRows: number }[];
}

export async function importWorkbook(filePath: string, sheetName = 'Agents'): Promise<ImportReport> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(filePath);
  const ws = wb.worksheets.find((w) => w.name.trim().toLowerCase() === sheetName.toLowerCase()) ?? wb.worksheets[0];
  if (!ws) throw new Error('Workbook has no sheets.');

  // Map headers by name (first match wins, so a duplicated "Source Type" column is ignored).
  const headerRow = ws.getRow(1);
  const colFor: Record<string, number> = {};
  const unmapped: string[] = [];
  headerRow.eachCell((cell, col) => {
    const h = norm(cellText(cell.value));
    if (!h) return;
    const field = Object.entries(HEADER_MAP).find(([, aliases]) => aliases.includes(h))?.[0];
    if (field && !(field in colFor)) colFor[field] = col;
    else unmapped.push(cellText(cell.value));
  });
  if (!colFor.agent_id || !colFor.company_name) {
    throw new Error('Could not find AgentID and Company Name columns in the sheet.');
  }
  const headers: string[] = [];
  headerRow.eachCell({ includeEmpty: true }, (c, i) => { headers[i] = cellText(c.value) || `Column ${i}`; });

  const report: ImportReport = {
    sheet: ws.name, rowsRead: 0, inserted: 0, updated: 0, skipped: [],
    columnMapping: Object.fromEntries(Object.keys(HEADER_MAP).map((f) => [f, colFor[f] ? headers[colFor[f]] : null])),
    unmappedColumns: unmapped, issues: [],
    otherTabs: wb.worksheets.filter((w) => w !== ws).map((w) => ({ name: w.name.trim(), dataRows: Math.max(0, w.actualRowCount - 1) })),
  };

  const rows: { rowNo: number; v: Record<string, string>; raw: Record<string, string> }[] = [];
  ws.eachRow((row, rowNo) => {
    if (rowNo === 1) return;
    const v: Record<string, string> = {};
    for (const [f, col] of Object.entries(colFor)) v[f] = cellText(row.getCell(col).value);
    const raw: Record<string, string> = {};
    row.eachCell({ includeEmpty: true }, (c, i) => { raw[headers[i] ?? `Column ${i}`] = cellText(c.value); });
    if (Object.values(v).every((x) => !x)) return;
    rows.push({ rowNo, v, raw });
  });
  report.rowsRead = rows.length;

  // Shared addresses across records (e.g. one email for several branches)
  const emailOwners = new Map<string, string[]>();
  for (const r of rows) for (const e of parseEmails(r.v.email ?? '')) {
    emailOwners.set(e, [...(emailOwners.get(e) ?? []), r.v.agent_id]);
  }
  const seenIds = new Set<string>();

  tx(() => {
    for (const { rowNo, v, raw } of rows) {
      const agentId = v.agent_id;
      if (!agentId) { report.skipped.push({ row: rowNo, reason: 'No AgentID' }); continue; }
      if (seenIds.has(agentId)) { report.skipped.push({ row: rowNo, reason: `Duplicate AgentID ${agentId} in sheet` }); continue; }
      seenIds.add(agentId);

      const issues: string[] = [];
      const emails = parseEmails(v.email ?? '');
      if (!emails.length) issues.push(v.email ? `No email address ("${v.email}")` : 'No email address');
      if (emails.length > 1) issues.push(`${emails.length} email addresses – confirm the primary one`);
      for (const e of emails) {
        const owners = emailOwners.get(e) ?? [];
        if (owners.length > 1) issues.push(`Email ${e} is shared with ${owners.filter((o) => o !== agentId).join(', ')}`);
      }
      const { phones, issues: phoneIssues } = parsePhones(v.phone ?? '');
      issues.push(...phoneIssues);
      if (!phones.length) issues.push('No contact number');
      else if (!phones.some((p) => p.kind === 'mobile')) issues.push('Landline number(s) only – WhatsApp unlikely');
      if (!v.website) issues.push('No website');
      if (!v.agent_name && !v.contact_person) issues.push('No contact person name');
      if (!v.state) issues.push('No state');

      const confirmedWa = phones.find((p) => p.whatsappMarked)?.e164 ?? null;
      const existing = get<{ agent_id: string }>('SELECT agent_id FROM consultants WHERE agent_id = ?', agentId);

      if (!existing) {
        run(`INSERT INTO consultants (agent_id, agent_name, company_name, contact_person, city, state, country,
               email_raw, emails_json, primary_email, phone_raw, phones_json, whatsapp_number, website_url,
               source_type, address, company_group, follow_up_date, partnership_status, remarks,
               data_issues_json, sheet_row, raw_row_json, response_status)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?, 'Not contacted')`,
          agentId, v.agent_name || null, v.company_name, v.contact_person || null, v.city || null, v.state || null,
          v.country || null, v.email || null, JSON.stringify(emails), emails[0] ?? null, v.phone || null,
          JSON.stringify(phones), confirmedWa, v.website || null, v.source_type || null, v.address || null,
          companyGroupKey(v.company_name), v.follow_up_date || null, v.partnership_status || null, v.remarks || null,
          JSON.stringify(issues), rowNo, JSON.stringify(raw));
        report.inserted++;
      } else {
        // Refresh only sheet-sourced fields. Dashboard edits are kept.
        run(`UPDATE consultants SET agent_name = COALESCE(?, agent_name), company_name = ?, city = ?, country = ?,
               state = COALESCE(state, ?), email_raw = ?, emails_json = ?, phone_raw = ?, phones_json = ?,
               website_url = ?, source_type = ?, address = ?, data_issues_json = ?, sheet_row = ?, raw_row_json = ?,
               primary_email = CASE WHEN primary_email IS NULL THEN ? ELSE primary_email END,
               whatsapp_number = COALESCE(whatsapp_number, ?), updated_at = ?
             WHERE agent_id = ?`,
          v.agent_name || null, v.company_name, v.city || null, v.country || null, v.state || null,
          v.email || null, JSON.stringify(emails), v.phone || null, JSON.stringify(phones),
          v.website || null, v.source_type || null, v.address || null, JSON.stringify(issues), rowNo,
          JSON.stringify(raw), emails[0] ?? null, confirmedWa, nowIso(), agentId);
        report.updated++;
      }
      if (issues.length) report.issues.push({ agentId, issues });
    }
  });
  return report;
}

export function duplicateGroups() {
  const byGroup = all<{ company_group: string; ids: string; n: number }>(
    `SELECT company_group, group_concat(agent_id, ', ') AS ids, count(*) AS n
       FROM consultants GROUP BY company_group HAVING n > 1 ORDER BY company_group`);
  return byGroup;
}
