import type { Request, Response, NextFunction, RequestHandler } from 'express';
import { all, get, run, nowIso } from '../db/db.js';
import { sha256 } from './security.js';

export type Role = 'Admin' | 'Manager' | 'Employee';
export interface Employee { id: number; email: string; name: string; role: Role; active: number }

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express { interface Request { user?: Employee } }
}

export class HttpError extends Error {
  constructor(public status: number, message: string, public details?: unknown) { super(message); }
}

export const SESSION_COOKIE = 'pc_session';

/** Wrap async handlers so thrown errors reach the error middleware. */
export const ah = (fn: (req: Request, res: Response) => Promise<unknown> | unknown): RequestHandler =>
  (req, res, next) => { Promise.resolve(fn(req, res)).catch(next); };

export function authenticate(req: Request, _res: Response, next: NextFunction) {
  const token = req.cookies?.[SESSION_COOKIE];
  if (token) {
    const row = get<Employee & { expires_at: string }>(
      `SELECT e.id, e.email, e.name, e.role, e.active, s.expires_at
         FROM sessions s JOIN employees e ON e.id = s.employee_id
        WHERE s.token_hash = ?`, sha256(token));
    if (row && row.active && row.expires_at > nowIso()) req.user = row;
  }
  next();
}

export function requireAuth(req: Request, _res: Response, next: NextFunction) {
  if (!req.user) return next(new HttpError(401, 'Please sign in.'));
  next();
}

export const requireRole = (...roles: Role[]): RequestHandler => (req, _res, next) => {
  if (!req.user) return next(new HttpError(401, 'Please sign in.'));
  if (!roles.includes(req.user.role)) return next(new HttpError(403, 'You do not have permission for this action.'));
  next();
};

/** Employees only see consultants assigned to them; Managers and Admins see all. */
export function consultantScope(user: Employee, alias = 'c'): { sql: string; params: number[] } {
  if (user.role === 'Employee') return { sql: `${alias}.assigned_employee_id = ?`, params: [user.id] };
  return { sql: '1=1', params: [] };
}

export function assertCanAccessAgent(user: Employee, agentId: string) {
  const c = get<{ assigned_employee_id: number | null }>('SELECT assigned_employee_id FROM consultants WHERE agent_id = ?', agentId);
  if (!c) throw new HttpError(404, `Consultant ${agentId} not found.`);
  if (user.role === 'Employee' && c.assigned_employee_id !== user.id) {
    throw new HttpError(403, `${agentId} is not assigned to you.`);
  }
}

export function audit(user: Employee | undefined | null, action: string, entity: string, entityId: string | number | null, details?: unknown) {
  run(`INSERT INTO audit_logs (employee_id, action, entity, entity_id, details) VALUES (?,?,?,?,?)`,
    user?.id ?? null, action, entity, entityId == null ? null : String(entityId),
    details == null ? null : JSON.stringify(details));
}

export function getSetting<T = string>(key: string, fallback: T): T {
  const r = get<{ value: string }>('SELECT value FROM communication_settings WHERE key = ?', key);
  if (!r) return fallback;
  try { return JSON.parse(r.value) as T; } catch { return r.value as unknown as T; }
}
export function setSetting(key: string, value: unknown, userId: number | null) {
  run(`INSERT INTO communication_settings (key, value, updated_by, updated_at) VALUES (?,?,?,?)
       ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_by=excluded.updated_by, updated_at=excluded.updated_at`,
    key, JSON.stringify(value), userId, nowIso());
}

export const str = (v: unknown) => (typeof v === 'string' ? v : v == null ? '' : String(v));
export { all, get, run };
