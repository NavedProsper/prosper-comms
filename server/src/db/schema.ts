// Database schema. Table names follow the tabs already in Agents_Data.xlsx
// (Agents, Email_Log, Follow_Ups, Agreements, Applications, User) plus the extra
// tables the communication workflow needs.
export const SCHEMA = `
PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;

CREATE TABLE IF NOT EXISTS employees (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name          TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('Admin','Manager','Employee')),
  active        INTEGER NOT NULL DEFAULT 1,
  password_hash TEXT NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash  TEXT PRIMARY KEY,
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  expires_at  TEXT NOT NULL
);

-- Consultants / Agents. raw_* columns hold the sheet values exactly as imported
-- and are never overwritten by the app. Normalised / added fields sit alongside.
CREATE TABLE IF NOT EXISTS consultants (
  agent_id            TEXT PRIMARY KEY,           -- e.g. AG001 (from sheet)
  agent_name          TEXT,                       -- sheet "Agent Name"
  company_name        TEXT NOT NULL,
  contact_person      TEXT,                       -- added field, never guessed
  city                TEXT,
  state               TEXT,                       -- added field
  country             TEXT,
  email_raw           TEXT,                       -- sheet "Email ID", verbatim
  emails_json         TEXT NOT NULL DEFAULT '[]', -- parsed addresses
  primary_email       TEXT,                       -- chosen send-to address
  phone_raw           TEXT,                       -- sheet "Contact Number", verbatim
  phones_json         TEXT NOT NULL DEFAULT '[]', -- normalised E.164 numbers
  whatsapp_number     TEXT,                       -- only when confirmed
  website_url         TEXT,
  source_type         TEXT,
  address             TEXT,
  company_group       TEXT,                       -- links branches of one company
  assigned_employee_id INTEGER REFERENCES employees(id),
  follow_up_date      TEXT,
  response_status     TEXT NOT NULL DEFAULT 'Not contacted',
  partnership_interest TEXT,
  partnership_status  TEXT,
  remarks             TEXT,
  data_issues_json    TEXT NOT NULL DEFAULT '[]',
  sheet_row           INTEGER,
  raw_row_json        TEXT,                       -- full original row
  imported_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS email_drafts (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,  -- DraftID
  agent_id           TEXT NOT NULL REFERENCES consultants(agent_id),
  recipient_email    TEXT NOT NULL,
  purpose            TEXT NOT NULL,
  subject            TEXT NOT NULL,
  body               TEXT NOT NULL,
  original_subject   TEXT NOT NULL,                     -- first AI/template version
  original_body      TEXT NOT NULL,
  ai_model           TEXT NOT NULL,
  generation_notes   TEXT,
  version            INTEGER NOT NULL DEFAULT 1,
  created_by         INTEGER NOT NULL REFERENCES employees(id),
  created_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  approval_status    TEXT NOT NULL DEFAULT 'Draft'
                     CHECK (approval_status IN ('Draft','Pending approval','Approved','Rejected')),
  approved_by        INTEGER REFERENCES employees(id),
  approved_at        TEXT,
  rejection_reason   TEXT,
  gmail_draft_id     TEXT,
  gmail_synced_version INTEGER,
  gmail_sync_error   TEXT,
  reply_to_thread_id TEXT,
  sent_status        TEXT NOT NULL DEFAULT 'Not sent'
                     CHECK (sent_status IN ('Not sent','Sending','Sent','Failed')),
  gmail_message_id   TEXT,
  gmail_thread_id    TEXT,
  sent_at            TEXT,
  sent_by            INTEGER REFERENCES employees(id),
  final_subject      TEXT,
  final_body         TEXT,
  send_error         TEXT
);

-- Email_Log: every email actually sent (from the dashboard or found during Gmail sync)
CREATE TABLE IF NOT EXISTS email_log (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,   -- EmailID
  agent_id         TEXT REFERENCES consultants(agent_id),
  draft_id         INTEGER REFERENCES email_drafts(id),
  employee_id      INTEGER REFERENCES employees(id),
  sender_email     TEXT,
  recipient_name   TEXT,
  recipient_email  TEXT NOT NULL,
  cc               TEXT,
  bcc              TEXT,
  subject          TEXT,
  body             TEXT,
  attachment_names TEXT,
  sent_at          TEXT NOT NULL,
  gmail_message_id TEXT UNIQUE,
  gmail_thread_id  TEXT,
  delivery_status  TEXT NOT NULL DEFAULT 'Sent',
  source           TEXT NOT NULL DEFAULT 'Dashboard',   -- Dashboard | Gmail sync
  remarks          TEXT
);

CREATE TABLE IF NOT EXISTS email_replies (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  agent_id         TEXT REFERENCES consultants(agent_id),
  gmail_message_id TEXT NOT NULL UNIQUE,
  gmail_thread_id  TEXT,
  from_email       TEXT,
  from_name        TEXT,
  to_email         TEXT,
  cc               TEXT,
  subject          TEXT,
  body             TEXT,
  received_at      TEXT NOT NULL,
  classification   TEXT,
  handled          INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS whatsapp_log (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,  -- WhatsAppID
  agent_id            TEXT REFERENCES consultants(agent_id),
  employee_id         INTEGER REFERENCES employees(id),
  business_number     TEXT,
  recipient_number    TEXT NOT NULL,
  message_type        TEXT NOT NULL,                       -- template | text
  template_name       TEXT,
  content             TEXT NOT NULL,
  attachment_name     TEXT,
  attachment_link     TEXT,
  sent_at             TEXT NOT NULL,
  wa_message_id       TEXT UNIQUE,
  delivery_status     TEXT NOT NULL DEFAULT 'Queued',      -- Queued|Sent|Delivered|Read|Failed
  status_updated_at   TEXT,
  failure_reason      TEXT,
  remarks             TEXT
);

CREATE TABLE IF NOT EXISTS whatsapp_replies (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  agent_id        TEXT REFERENCES consultants(agent_id),
  wa_message_id   TEXT NOT NULL UNIQUE,
  from_number     TEXT NOT NULL,
  profile_name    TEXT,
  message_type    TEXT,
  content         TEXT,
  received_at     TEXT NOT NULL,
  context_wa_message_id TEXT,
  handled         INTEGER NOT NULL DEFAULT 0
);

-- Every webhook event key is stored once, so retries from Meta are ignored.
CREATE TABLE IF NOT EXISTS webhook_events (
  event_key   TEXT PRIMARY KEY,
  source      TEXT NOT NULL,
  received_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS follow_ups (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,   -- FollowUpID
  agent_id      TEXT NOT NULL REFERENCES consultants(agent_id),
  assigned_to   INTEGER REFERENCES employees(id),
  channel       TEXT NOT NULL DEFAULT 'Email',
  due_date      TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending','Completed','Cancelled')),
  reason        TEXT,
  completed_at  TEXT,
  completed_by  INTEGER REFERENCES employees(id),
  remarks       TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS gmail_accounts (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  email             TEXT NOT NULL UNIQUE,
  refresh_token_enc TEXT NOT NULL,       -- AES-256-GCM, never sent to the browser
  scopes            TEXT,
  connected_by      INTEGER REFERENCES employees(id),
  connected_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  last_sync_at      TEXT,
  last_sync_result  TEXT,
  active            INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS communication_settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_by INTEGER REFERENCES employees(id),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS email_templates (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  purpose     TEXT NOT NULL UNIQUE,
  subject     TEXT NOT NULL,
  body        TEXT NOT NULL,
  approved    INTEGER NOT NULL DEFAULT 0,
  updated_by  INTEGER REFERENCES employees(id),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS whatsapp_templates (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT NOT NULL UNIQUE,   -- name as approved in Meta WhatsApp Manager
  language      TEXT NOT NULL DEFAULT 'en',
  body_preview  TEXT NOT NULL,          -- text with {{1}}, {{2}} placeholders
  param_fields  TEXT NOT NULL DEFAULT '[]', -- which consultant field fills each {{n}}
  active        INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS agreements (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  agent_id         TEXT NOT NULL REFERENCES consultants(agent_id),
  sent_date        TEXT,
  status           TEXT,
  signed_date      TEXT,
  signed_document  TEXT,
  remarks          TEXT
);

CREATE TABLE IF NOT EXISTS applications (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  agent_id            TEXT NOT NULL REFERENCES consultants(agent_id),
  destination_country TEXT,
  university          TEXT,
  course              TEXT,
  intake              TEXT,
  application_date    TEXT,
  status              TEXT
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id INTEGER REFERENCES employees(id),
  action      TEXT NOT NULL,
  entity      TEXT NOT NULL,
  entity_id   TEXT,
  details     TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX IF NOT EXISTS idx_email_log_agent ON email_log(agent_id, sent_at);
CREATE INDEX IF NOT EXISTS idx_email_log_recipient ON email_log(recipient_email COLLATE NOCASE, sent_at);
CREATE INDEX IF NOT EXISTS idx_email_replies_agent ON email_replies(agent_id, received_at);
CREATE INDEX IF NOT EXISTS idx_wa_log_agent ON whatsapp_log(agent_id, sent_at);
CREATE INDEX IF NOT EXISTS idx_wa_replies_agent ON whatsapp_replies(agent_id, received_at);
CREATE INDEX IF NOT EXISTS idx_drafts_agent ON email_drafts(agent_id, created_at);
CREATE INDEX IF NOT EXISTS idx_followups_due ON follow_ups(status, due_date);
CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_logs(entity, entity_id);
`;
