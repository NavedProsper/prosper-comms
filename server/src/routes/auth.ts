import { Router } from 'express';
import { z } from 'zod';
import { all, get, run, nowIso } from '../db/db.js';
import { config } from '../config.js';
import { hashPassword, verifyPassword, randomToken, sha256 } from '../lib/security.js';
import { ah, audit, HttpError, requireAuth, requireRole, SESSION_COOKIE, type Employee } from '../lib/http.js';

export const authRouter = Router();
const attempts = new Map<string, { n: number; until: number }>();

authRouter.post('/login', ah(async (req, res) => {
  const { email, password } = z.object({ email: z.string().email(), password: z.string().min(1) }).parse(req.body);
  const key = `${email.toLowerCase()}|${req.ip}`;
  const a = attempts.get(key);
  if (a && a.n >= 5 && a.until > Date.now()) throw new HttpError(429, 'Too many attempts. Try again in 15 minutes.');
  const u = get<Employee & { password_hash: string }>('SELECT * FROM employees WHERE email = ?', email);
  if (!u || !u.active || !verifyPassword(password, u.password_hash)) {
    attempts.set(key, { n: (a?.n ?? 0) + 1, until: Date.now() + 15 * 60000 });
    throw new HttpError(401, 'Incorrect email or password.');
  }
  attempts.delete(key);
  const token = randomToken();
  const expires = new Date(Date.now() + 12 * 3600 * 1000);
  run('DELETE FROM sessions WHERE expires_at < ?', nowIso());
  run('INSERT INTO sessions (token_hash, employee_id, expires_at) VALUES (?,?,?)', sha256(token), u.id, expires.toISOString());
  res.cookie(SESSION_COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: config.cookieSecure, expires, path: '/' });
  audit(u, 'login', 'employee', u.id);
  res.json({ id: u.id, email: u.email, name: u.name, role: u.role });
}));

authRouter.post('/logout', ah(async (req, res) => {
  const t = req.cookies?.[SESSION_COOKIE];
  if (t) run('DELETE FROM sessions WHERE token_hash = ?', sha256(t));
  res.clearCookie(SESSION_COOKIE, { path: '/' });
  res.json({ ok: true });
}));

authRouter.get('/me', requireAuth, (req, res) => { res.json(req.user); });

// ---- Employees (Admin manages; Managers can list) ----
authRouter.get('/employees', requireAuth, (req, res) => {
  res.json(all(`SELECT id, email, name, role, active, created_at,
                  (SELECT count(*) FROM consultants c WHERE c.assigned_employee_id = e.id) AS assigned_count
                FROM employees e ORDER BY active DESC, name`));
});

const EmployeeIn = z.object({
  email: z.string().email(), name: z.string().min(2), role: z.enum(['Admin', 'Manager', 'Employee']),
  password: z.string().min(10).optional(), active: z.boolean().optional(),
});

authRouter.post('/employees', requireRole('Admin'), ah(async (req, res) => {
  const b = EmployeeIn.parse(req.body);
  if (!b.password) throw new HttpError(400, 'A password of at least 10 characters is required.');
  if (get('SELECT 1 FROM employees WHERE email = ?', b.email)) throw new HttpError(409, 'An employee with this email already exists.');
  const r = run('INSERT INTO employees (email, name, role, password_hash) VALUES (?,?,?,?)', b.email, b.name, b.role, hashPassword(b.password));
  audit(req.user, 'create', 'employee', Number(r.lastInsertRowid), { email: b.email, role: b.role });
  res.json({ id: Number(r.lastInsertRowid) });
}));

authRouter.put('/employees/:id', requireRole('Admin'), ah(async (req, res) => {
  const id = Number(req.params.id);
  const b = EmployeeIn.partial().parse(req.body);
  if (id === req.user!.id && (b.active === false || (b.role && b.role !== 'Admin'))) throw new HttpError(400, 'You cannot deactivate or demote your own account.');
  run(`UPDATE employees SET name = coalesce(?, name), role = coalesce(?, role), active = coalesce(?, active) WHERE id = ?`,
    b.name ?? null, b.role ?? null, b.active == null ? null : Number(b.active), id);
  if (b.password) {
    run('UPDATE employees SET password_hash = ? WHERE id = ?', hashPassword(b.password), id);
    run('DELETE FROM sessions WHERE employee_id = ?', id);
  }
  if (b.active === false) run('DELETE FROM sessions WHERE employee_id = ?', id);
  audit(req.user, 'update', 'employee', id, { ...b, password: b.password ? '(changed)' : undefined });
  res.json({ ok: true });
}));
