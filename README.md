# Prosper Overseas – AI Mailing & WhatsApp Communication Dashboard

One dashboard where management and the B2B team can select a consultant, see every past email and WhatsApp message, have Claude draft a personalised email, save it to Gmail Drafts, approve it, send it, and track the replies.

```
prosper-comms/
├─ server/    Node 22 + Express 5 + TypeScript, SQLite (built-in node:sqlite)
│  └─ src/
│     ├─ db/         schema.ts (all tables), db.ts
│     ├─ services/   importer, claude, gmail, whatsapp, history (stage logic & duplicate checks), followups, templates
│     ├─ routes/     auth, consultants, drafts, communications (email log, replies, WhatsApp, webhook), followups, reports, settings
│     └─ scripts/    importSheet.ts, createUser.ts
├─ web/       Vite + React 19 + TypeScript (routes generated from the flat NAV map in App.tsx)
├─ docs/      OUTREACH_TEMPLATES.md – the reference email templates
└─ data/      put Agents_Data.xlsx here; the database file is created here
```

## 1. First run (local)

```bash
npm install
cp .env.example .env              # then set ENCRYPTION_KEY (command is in the file)
npm run import:sheet -- data/Agents_Data.xlsx
npm run create:user -- you@prosperoverseas.com "Your Name" Admin "a-long-password"
npm run dev                       # API on :8080, dashboard on http://localhost:5173
```

Production: `npm run build && npm start` – the API also serves the built dashboard on one port. Put it behind HTTPS (Nginx/Caddy or a managed host) and set `COOKIE_SECURE=true`, `APP_URL` and `GOOGLE_REDIRECT_URI` to the real domain. Back up `data/prosper-comms.db` daily.

Add the rest of the team in **Settings → Employees**, then assign consultants from **Consultant Database** (tick rows → *Assign*). Employees only see consultants assigned to them.

## 2. What the import does with your sheet

* Reads the **Agents** tab and maps columns by name (`AgentID.`, `Email ID`, `Contact Number`, `Website / Source URL`…). The empty duplicate `Source Type` column is ignored.
* Stores every original cell **unchanged** (`email_raw`, `phone_raw`, full `raw_row_json` – visible in each profile under *Original sheet row*).
* Adds parsed fields next to them: all email addresses, the primary email (first one – change it in the profile), phone numbers in +91 format marked mobile/landline, and a WhatsApp number **only** where the sheet says WhatsApp (AG001). Nothing is guessed.
* Records data issues per consultant (no email, several emails, shared address, number range, landline-only, no contact name, no state).
* Re-importing an updated sheet (**Settings → Import sheet**) adds new AgentIDs and refreshes sheet columns, but keeps everything the team entered in the dashboard. Nothing is ever deleted.

## 3. Before the first real email – management checklist

1. **Settings → Company profile.** Fill in services, study destinations, partner support, partnership/commission wording (exact text), signature phone/email/website. Tick *approved*. Until then those lines are simply left out of every email.
2. **Settings → Email templates.** Review the 10 templates (also in `docs/OUTREACH_TEMPLATES.md`) and approve them.
3. **Settings → Rules.** Duplicate window (7 days), follow-up interval (5 days), maximum unanswered follow-ups (2), approval required (on).
4. Add contact person names and confirm primary emails/WhatsApp numbers for the records flagged in the consultant table.

## 4. Claude (AI drafts)

* Create an API key at console.anthropic.com (billed separately from claude.ai), set `ANTHROPIC_API_KEY`, restart, then **Settings → Integrations → Claude → Test connection**.
* Each draft is generated on the server. Claude receives: the approved company profile (the only facts it may state), the reference template for the chosen purpose, the consultant's record, the last 12 messages of history and the stage analysis. It must return a subject and body as structured JSON. The prompt forbids inventing terms, numbers, names or prior contact.
* Without a key the dashboard still works: drafts are filled from the templates and labelled **Template (no AI)**.
* The original AI version and the final sent version are kept separately; every edit, regeneration, approval and send is in the audit trail.

## 5. Gmail (Google Workspace)

1. Google Cloud Console → new project → enable **Gmail API**.
2. OAuth consent screen → User type **Internal** (only your Workspace users; avoids Google's external app verification for restricted Gmail scopes).
3. Credentials → OAuth client ID → *Web application* → Authorised redirect URI = `GOOGLE_REDIRECT_URI` (shown in Settings → Integrations).
4. Put the client ID/secret in `.env`, set `GOOGLE_ALLOWED_DOMAIN`, restart.
5. An Admin clicks **Connect Gmail** and signs in with the official B2B mailbox. Scopes requested: `gmail.compose` (drafts and send) and `gmail.readonly` (sent mail and replies).
6. Click **Test (sync)**. The refresh token is stored AES-256-GCM encrypted in the database and never reaches the browser.

Sync runs every 15 minutes and on *Sync now*. It links messages to consultants by any of their addresses or by Gmail thread, and stores message and thread IDs so nothing is recorded twice. The first sync looks back 90 days, so emails sent before the dashboard existed appear in history too.

## 6. WhatsApp Business Platform (Cloud API)

A normal WhatsApp or WhatsApp Business **app** number cannot be used. You need:

1. A Meta Business account (business verification recommended for higher limits).
2. A Meta developer app with the WhatsApp product, and a phone number registered to the Cloud API (a number already active in the WhatsApp app must be deleted from the app first).
3. A System User with a **permanent access token** (`whatsapp_business_messaging`, `whatsapp_business_management`), plus the **phone number ID** and the **app secret**.
4. Webhook: callback `https://<your-domain>/api/webhooks/whatsapp`, verify token = `WHATSAPP_VERIFY_TOKEN`, subscribe to `messages`. The server checks the `X-Hub-Signature-256` signature and stores each event once, so Meta's retries are ignored.
5. Message templates for outreach must be approved in WhatsApp Manager first, then registered in **Settings → WhatsApp templates** with the field for each `{{n}}`. Free-text messages are only allowed within 24 hours of the consultant's last message; the dashboard enforces this.

## 7. Safety rules built in

* No email or WhatsApp message is ever sent automatically. Sending needs: an approved draft (when approval is on), a ticked confirmation, and the recipient address re-confirmed by the server.
* Editing an approved draft sends it back for approval. Editing a draft that is in Gmail updates the Gmail draft as well.
* Duplicate protection: warns if the address was emailed within the window, if another unsent draft exists, and notes when several branch records share one address (IAEC AG033–AG036). Only Managers/Admins can override, and the override is logged.
* Follow-ups stop after the configured number of unanswered emails, and are blocked for consultants marked *Not interested*.
* A send is locked so double-clicks cannot send twice. Gmail and WhatsApp message IDs are unique in the database.
* Roles: **Admin** (everything, settings, users, import), **Manager** (all consultants, approve/reject, team reports, audit log), **Employee** (assigned consultants only, draft, submit, send approved drafts).
* Sessions are httpOnly cookies, passwords are scrypt-hashed, login attempts are rate-limited, and state-changing requests need a custom header (CSRF guard).

## 8. Status of each integration

| Part | Status |
|---|---|
| Sheet import, database, roles, drafts workflow, follow-ups, reports, exports | Built and tested against Agents_Data.xlsx |
| Claude drafting | Code complete; **not yet tested with a real API key** |
| Gmail drafts/send/sync | Code complete; **not yet tested with a real Workspace account** |
| WhatsApp send/webhook | Webhook signature + idempotency tested with simulated events; **not yet tested with a real Cloud API number** |

Use the **Test** buttons in Settings → Integrations once credentials are added; treat an integration as live only after its test passes and one real draft/send has been checked.

## Notes

* `npm audit` reports moderate advisories in `glob` used internally by `exceljs`'s zip tooling. They only affect ignore-patterns on paths the library builds itself, not user input. `uuid` is pinned to a fixed version via `overrides`.
* Typecheck: `npm run typecheck`. Build: `npm run build`.
