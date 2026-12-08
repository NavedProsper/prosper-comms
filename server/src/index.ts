import express, { type NextFunction, type Request, type Response } from 'express';
import cookieParser from 'cookie-parser';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ZodError } from 'zod';
import { config } from './config.js';
import { authenticate, requireAuth, HttpError } from './lib/http.js';
import { seedDefaults } from './services/seed.js';
import { runFollowUpEngine } from './services/followups.js';
import * as gmail from './services/gmail.js';
import { authRouter } from './routes/auth.js';
import { consultantsRouter } from './routes/consultants.js';
import { draftsRouter } from './routes/drafts.js';
import { emailsRouter, whatsappRouter, whatsappWebhookRouter } from './routes/communications.js';
import { followupsRouter } from './routes/followups.js';
import { reportsRouter } from './routes/reports.js';
import { settingsRouter, gmailCallbackRouter, exportRouter } from './routes/settings.js';

seedDefaults();
const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  next();
});

// Webhook needs the raw body for signature checks, so it is mounted before express.json().
app.use('/api/webhooks/whatsapp', whatsappWebhookRouter);

app.use(cookieParser());
app.use('/api/settings/import', express.raw({ type: '*/*', limit: '20mb' }));
app.use(express.json({ limit: '10mb' }));
app.use(authenticate);

// Simple CSRF guard: state-changing API calls must come from our own pages.
app.use('/api', (req, _res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (req.header('x-requested-with') !== 'prosper-comms') return next(new HttpError(403, 'Invalid request origin.'));
  next();
});

app.get('/api/health', (_req, res) => { res.json({ ok: true, time: new Date().toISOString() }); });
app.use('/api/auth', authRouter);
app.use('/api/integrations/gmail/callback', gmailCallbackRouter);
app.use('/api/consultants', requireAuth, consultantsRouter);
app.use('/api/drafts', requireAuth, draftsRouter);
app.use('/api/emails', requireAuth, emailsRouter);
app.use('/api/whatsapp', requireAuth, whatsappRouter);
app.use('/api/followups', requireAuth, followupsRouter);
app.use('/api/reports', requireAuth, reportsRouter);
app.use('/api/settings', requireAuth, settingsRouter);
app.use('/api/export', exportRouter);
app.use('/api', (_req, _res, next) => next(new HttpError(404, 'Not found.')));

// Serve the built frontend in production.
const webDist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../web/dist');
if (fs.existsSync(webDist)) {
  app.use(express.static(webDist, { index: false, maxAge: '1h' }));
  app.get(/^(?!\/api\/).*/, (_req, res) => res.sendFile(path.join(webDist, 'index.html')));
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof ZodError) return res.status(400).json({ error: err.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; ') });
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message, details: err.details });
  console.error(err);
  const msg = err instanceof Error ? err.message : 'Unexpected error';
  res.status(500).json({ error: msg });
});

app.listen(config.port, () => console.log(`Prosper Comms API on http://localhost:${config.port}`));

// Background jobs: reminders every hour; Gmail sync every 15 minutes when connected.
setInterval(() => { try { runFollowUpEngine(); } catch (e) { console.error('Follow-up engine', e); } }, 3600_000);
setInterval(() => {
  if (gmail.gmailConfigured() && gmail.activeAccount()) gmail.sync().catch((e) => console.error('Gmail sync', e?.message ?? e));
}, 15 * 60_000);
runFollowUpEngine();
