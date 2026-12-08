import { get, run } from '../db/db.js';
import { getSetting, setSetting } from '../lib/http.js';
import { DEFAULT_PROFILE, TEMPLATE_SEEDS } from './templates.js';

export interface GeneralSettings {
  duplicate_window_days: number;       // block re-emailing the same address within N days
  followup_interval_days: number;      // first follow-up due N days after an unanswered email
  max_no_response_followups: number;   // stop suggesting follow-ups after this many
  require_approval: boolean;           // drafts must be approved before sending
  initial_sync_days: number;           // how far back the first Gmail sync looks
}

export const DEFAULT_GENERAL: GeneralSettings = {
  duplicate_window_days: 7,
  followup_interval_days: 5,
  max_no_response_followups: 2,
  require_approval: true,
  initial_sync_days: 90,
};

export const general = (): GeneralSettings => ({ ...DEFAULT_GENERAL, ...getSetting<Partial<GeneralSettings>>('general', {}) });

export function seedDefaults() {
  if (!get("SELECT 1 FROM communication_settings WHERE key = 'company_profile'")) setSetting('company_profile', DEFAULT_PROFILE, null);
  if (!get("SELECT 1 FROM communication_settings WHERE key = 'general'")) setSetting('general', DEFAULT_GENERAL, null);
  for (const t of TEMPLATE_SEEDS) {
    run('INSERT OR IGNORE INTO email_templates (purpose, subject, body, approved) VALUES (?,?,?,0)', t.purpose, t.subject, t.body);
  }
}
