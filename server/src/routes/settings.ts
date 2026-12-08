import { Router, raw } from 'express';
import { z } from 'zod';
import ExcelJS from 'exceljs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { all, get, run, nowIso } from '../db/db.js';
import { config } from '../config.js';
import { ah, audit, getSetting, HttpError, requireAuth, requireRole, setSetting } from '../lib/http.js';
import { randomToken } from '../lib/security.js';
import { claudeConfigured, profile, testClaude } from '../services/claude.js';
import * as gmail from '../services/gmail.js';
import { whatsappConfigured, testWhatsApp } from '../services/whatsapp.js';
import { general, DEFAULT_GENERAL } from '../services/seed.js';
import { importWorkbook } from '../services/importer.js';
import { WA_PARAM_FIELDS } from './communications.js';

export const settingsRouter = Router();
export const gmailCallbackRouter = Router();

settingsRouter.get('/profile', (_req, res) => res.json(profile()));
settingsRouter.put('/profile', requireRole('Admin'), ah(async (req, res) => {
  const b = z.record(z.string(), z.union([z.string().max(3000), z.boolean()])).parse(req.body);
  const next = { ...profile(), ...b };
  setSetting('company_profile', next, req.user!.id);
  audit(req.user, 'update', 'company_profile', null, b);
  res.json(next);
}));

settingsRouter.get('/general', (_req, res) => res.json(general()));
settingsRouter.put('/general', requireRole('Admin'), ah(async (req, res) => {
  const b = z.object({
    duplicate_window_days: z.number().int().min(0).max(365), followup_interval_days: z.number().int().min(1).max(90),
    max_no_response_followups: z.number().int().min(0).max(10), require_approval: z.boolean(), initial_sync_days: z.number().int().min(1).max(365),
  }).partial().parse(req.body);
  const next = { ...DEFAULT_GENERAL, ...getSetting('general', {}), ...b };
  setSetting('general', next, req.user!.id);
  audit(req.user, 'update', 'general_settings', null, b);
  res.json(next);
}));

settingsRouter.get('/templates', (_req, res) => res.json(all('SELECT * FROM email_templates ORDER BY id')));
settingsRouter.put('/templates/:id', requireRole('Admin'), ah(async (req, res) => {
  const b = z.object({ subject: z.string().min(1), body: z.string().min(1), approved: z.boolean() }).parse(req.body);
  const before = get('SELECT * FROM email_templates WHERE id = ?', Number(req.params.id));
  if (!before) throw new HttpError(404, 'Template not found.');
  run('UPDATE email_templates SET subject = ?, body = ?, approved = ?, updated_by = ?, updated_at = ? WHERE id = ?',
    b.subject, b.body, Number(b.approved), req.user!.id, nowIso(), before.id);
  audit(req.user, 'update', 'email_template', before.id, { purpose: before.purpose, approved: b.approved });
  res.json({ ok: true });
}));

settingsRouter.get('/whatsapp-param-fields', (_req, res) => res.json(WA_PARAM_FIELDS));

// ---------- Integrations ----------
settingsRouter.get('/integrations', (_req, res) => {
  const acc = gmail.activeAccount();
  res.json({
    claude: { configured: claudeConfigured(), model: config.anthropic.model },
    gmail: { configured: gmail.gmailConfigured(), connected: Boolean(acc), email: acc?.email ?? null, connectedAt: acc?.connected_at ?? null,
      lastSyncAt: acc?.last_sync_at ?? null, lastSyncResult: acc?.last_sync_result ?? null, allowedDomain: config.google.allowedDomain || null,
      redirectUri: config.google.redirectUri },
    whatsapp: { configured: whatsappConfigured(), businessNumber: config.whatsapp.businessNumber || null,
      webhookReady: Boolean(config.whatsapp.appSecret && config.whatsapp.verifyToken), graphVersion: config.whatsapp.graphVersion },
    security: { encryptionKeySet: /^[0-9a-fA-F]{64}$/.test(config.encryptionKey), secureCookies: config.cookieSecure },
    templatesApproved: Number(get('SELECT count(*) n FROM email_templates WHERE approved = 1')?.n ?? 0),
    templatesTotal: Number(get('SELECT count(*) n FROM email_templates')?.n ?? 0),
    profileApproved: profile().approved,
  });
});

settingsRouter.post('/integrations/test/:which', requireRole('Admin', 'Manager'), ah(async (req, res) => {
  const which = String(req.params.which);
  let result: string;
  if (which === 'claude') result = await testClaude();
  else if (which === 'whatsapp') result = await testWhatsApp();
  else if (which === 'gmail') { const r = await gmail.sync(); result = `Sync OK – ${r.scanned} messages scanned.`; }
  else throw new HttpError(404, 'Unknown integration.');
  audit(req.user, 'test', 'integration', which, { result });
  res.json({ ok: true, result });
}));

const oauthStates = new Map<string, { employeeId: number; expires: number }>();

settingsRouter.get('/integrations/gmail/connect', requireRole('Admin'), (req, res) => {
  if (!gmail.gmailConfigured()) throw new HttpError(400, 'Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET on the server first.');
  if (!/^[0-9a-fA-F]{64}$/.test(config.encryptionKey)) throw new HttpError(400, 'Set ENCRYPTION_KEY on the server first.');
  const state = randomToken(24);
  oauthStates.set(state, { employeeId: req.user!.id, expires: Date.now() + 10 * 60000 });
  res.json({ url: gmail.authUrl(state) });
});

settingsRouter.post('/integrations/gmail/disconnect', requireRole('Admin'), (req, res) => {
  gmail.disconnect();
  audit(req.user, 'disconnect', 'gmail', null);
  res.json({ ok: true });
});

gmailCallbackRouter.get('/', ah(async (req, res) => {
  const state = String(req.query.state ?? '');
  const s = oauthStates.get(state);
  oauthStates.delete(state);
  const back = (q: string) => res.redirect(`${config.appUrl}/settings?${q}`);
  if (!s || s.expires < Date.now()) return back('gmail=error&message=' + encodeURIComponent('The connection request expired. Please try again.'));
  if (req.query.error) return back('gmail=error&message=' + encodeURIComponent(String(req.query.error)));
  try {
    const email = await gmail.handleCallback(String(req.query.code ?? ''), s.employeeId);
    audit({ id: s.employeeId } as any, 'connect', 'gmail', null, { email });
    back('gmail=connected&email=' + encodeURIComponent(email));
  } catch (e: any) {
    back('gmail=error&message=' + encodeURIComponent(String(e?.message ?? e)));
  }
}));

// ---------- Audit ----------
settingsRouter.get('/audit', requireRole('Admin', 'Manager'), (req, res) => {
  res.json(all(`SELECT a.*, e.name AS employee_name FROM audit_logs a LEFT JOIN employees e ON e.id = a.employee_id
                ORDER BY a.id DESC LIMIT ?`, Math.min(Number(req.query.limit ?? 500), 5000)));
});

// ---------- Import (upload the sheet again; existing edits are kept) ----------
settingsRouter.post('/import', requireRole('Admin'), raw({ type: '*/*', limit: '20mb' }), ah(async (req, res) => {
  const buf = req.body as Buffer;
  if (!buf?.length) throw new HttpError(400, 'Upload an .xlsx file.');
  const tmp = path.join(os.tmpdir(), `import-${Date.now()}.xlsx`);
  fs.writeFileSync(tmp, buf);
  try {
    const report = await importWorkbook(tmp, String(req.query.sheet ?? 'Agents'));
    audit(req.user, 'import', 'consultants', null, { inserted: report.inserted, updated: report.updated, skipped: report.skipped.length });
    res.json(report);
  } finally { fs.rmSync(tmp, { force: true }); }
}));

// ---------- Export (CSV / Excel) of whatever table the user is looking at ----------
export const exportRouter = Router();
exportRouter.post('/', requireAuth, ah(async (req, res) => {
  const b = z.object({ filename: z.string().regex(/^[\w .-]+$/).max(80), format: z.enum(['csv', 'xlsx']),
    columns: z.array(z.object({ key: z.string(), label: z.string() })).min(1),
    rows: z.array(z.record(z.string(), z.unknown())).max(50000) }).parse(req.body);
  const cell = (v: unknown) => (v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));
  audit(req.user, 'export', 'table', b.filename, { rows: b.rows.length, format: b.format });
  if (b.format === 'csv') {
    const esc = (s: string) => (/[",\n\r]/.test(s) || /^[=+\-@]/.test(s) ? `"${(/^[=+\-@]/.test(s) ? "'" : '') + s.replace(/"/g, '""')}"` : s);
    const csv = [b.columns.map((c) => esc(c.label)).join(','), ...b.rows.map((r) => b.columns.map((c) => esc(cell(r[c.key]))).join(','))].join('\r\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${b.filename}.csv"`);
    return res.send('﻿' + csv);
  }
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Export');
  ws.columns = b.columns.map((c) => ({ header: c.label, key: c.key, width: Math.min(60, Math.max(12, c.label.length + 4)) }));
  for (const r of b.rows) ws.addRow(Object.fromEntries(b.columns.map((c) => [c.key, cell(r[c.key])])));
  ws.getRow(1).font = { bold: true };
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${b.filename}.xlsx"`);
  res.send(Buffer.from(await wb.xlsx.writeBuffer()));
}));
