import Anthropic from '@anthropic-ai/sdk';
import { config } from '../config.js';
import { get, getSetting } from '../lib/http.js';
import { consultant, history, adviseNextEmail } from './history.js';
import { DEFAULT_PROFILE, renderTemplate, type CompanyProfile, type EmailPurpose } from './templates.js';

export interface DraftResult {
  subject: string;
  body: string;
  model: string;
  notes: string;
  usedAi: boolean;
}

export const claudeConfigured = () => Boolean(config.anthropic.apiKey);
const client = () => new Anthropic({ apiKey: config.anthropic.apiKey });

export function profile(): CompanyProfile {
  return { ...DEFAULT_PROFILE, ...getSetting<Partial<CompanyProfile>>('company_profile', {}) };
}

function greetingName(c: Record<string, any>): string {
  if (c.contact_person) return String(c.contact_person).trim();
  return `${c.company_name} Team`;
}

function branchPhrase(c: Record<string, any>): string {
  const a = String(c.address ?? '');
  const m = a.match(/^([^;]+?\bbranch)\b/i) ?? a.match(/^([^;]+?\boffice)\b/i);
  return m ? ` (${m[1].trim()})` : '';
}

/** Variables available to templates – all taken from real records or the approved profile. */
export function templateVars(agentId: string, employeeName: string): Record<string, string> {
  const c = consultant(agentId)!;
  const p = profile();
  const advice = adviseNextEmail(agentId);
  const base: Record<string, string> = {
    greeting_name: greetingName(c),
    company_name_consultant: c.company_name,
    branch_phrase: branchPhrase(c),
    city: c.city ?? '',
    country: c.country ?? '',
    employee_name: employeeName,
    previous_subject: advice.lastSent?.subject.replace(/^(re:\s*)+/i, '') ?? '',
    previous_date: advice.lastSent ? new Date(advice.lastSent.sent_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) : '',
  };
  const profileVars: Record<string, string> = {};
  for (const [k, v] of Object.entries(p)) if (typeof v === 'string') profileVars[k] = renderTemplate(v, base);
  return { ...profileVars, ...base };
}

/** Plain template fill – used when no Claude API key is configured. Clearly labelled. */
export function templateDraft(agentId: string, purpose: EmailPurpose, employeeName: string): DraftResult {
  const t = get<{ subject: string; body: string }>('SELECT subject, body FROM email_templates WHERE purpose = ?', purpose);
  if (!t) throw new Error(`No template for "${purpose}".`);
  const vars = templateVars(agentId, employeeName);
  return {
    subject: renderTemplate(t.subject, vars) || `${vars.company_name} – ${vars.company_name_consultant}`,
    body: renderTemplate(t.body, vars),
    model: 'Template (no AI)',
    notes: 'Generated from the reference template because no Claude API key is configured. Lines whose details are not yet approved were left out.',
    usedAi: false,
  };
}

const SCHEMA = {
  type: 'object',
  properties: {
    subject: { type: 'string', description: 'Email subject line' },
    body: { type: 'string', description: 'Complete plain-text email body including greeting, closing and signature' },
    notes_for_employee: { type: 'string', description: 'Short notes: anything the employee should check or fill in before sending' },
  },
  required: ['subject', 'body', 'notes_for_employee'],
  additionalProperties: false,
};

function systemPrompt(p: CompanyProfile): string {
  const facts = Object.entries(p)
    .filter(([k, v]) => k !== 'approved' && typeof v === 'string' && v.trim())
    .map(([k, v]) => `- ${k}: ${v}`).join('\n');
  return `You write B2B outreach emails for ${p.company_name} (${p.legal_entity}), an international education recruitment company, to education consultants and study-abroad agents.

APPROVED COMPANY INFORMATION (the only business facts you may state):
${facts}

STRICT RULES
- Use ONLY the approved company information above and the consultant data supplied. Never invent services, destinations, universities, commission rates, partnership terms, numbers, awards, phone numbers, websites or claims.
- If a detail you would like to mention is not provided, leave it out. Do not use placeholders like [X] except "[Write your message here.]" for General Business Communication when no instructions are given.
- Never promise or change commission, payment or partnership terms. Mention terms only if they appear in partnership_offer, and copy them exactly.
- Do not claim prior contact, meetings or replies that are not in the communication history.
- If no contact person is given, greet the team (e.g. "Dear <Company> Team"). Never guess a person's name from an email address.

STYLE
- Professional, polite, warm and relationship-focused. Natural, human-written, simple clear English (Indian business context, international audience).
- Not overly promotional, not robotic, no buzzwords, no exclamation marks, no emojis. Short paragraphs. Usually 120–220 words for the body.
- Personalise using the consultant's company, branch, city and the communication history. Do not reuse identical wording for every consultant.
- Follow-ups must refer politely to the previous email and must never be pushy or guilt-inducing.
- Plain text only (no markdown). End with the signature block exactly as in the reference template, omitting lines whose details are missing.`;
}

export async function aiDraft(opts: {
  agentId: string; purpose: EmailPurpose; employeeName: string; instructions?: string;
}): Promise<DraftResult> {
  if (!claudeConfigured()) return templateDraft(opts.agentId, opts.purpose, opts.employeeName);

  const p = profile();
  const c = consultant(opts.agentId)!;
  const h = history(opts.agentId);
  const advice = adviseNextEmail(opts.agentId);
  const reference = templateDraft(opts.agentId, opts.purpose, opts.employeeName);

  const clip = (s: string | null | undefined, n = 1500) => (s ?? '').slice(0, n);
  const historyText = h.timeline.length
    ? h.timeline.slice(-12).map((t) => `[${String(t.at).slice(0, 16).replace('T', ' ')}] ${t.kind.toUpperCase()} — ${t.title ?? ''}\n${clip(t.body as string)}`).join('\n\n')
    : 'No previous communication.';

  const userContent = `EMAIL PURPOSE: ${opts.purpose}

CONSULTANT (from our database)
- AgentID: ${c.agent_id}
- Company: ${c.company_name}
- Contact person: ${c.contact_person ?? '(not known – greet the team)'}
- Branch / address: ${c.address ?? ''}
- City / State / Country: ${[c.city, c.state, c.country].filter(Boolean).join(', ')}
- Website: ${c.website_url ?? '(none)'}
- Current status: ${c.response_status}
- Partnership interest: ${c.partnership_interest ?? '(not recorded)'}
- Remarks: ${c.remarks ?? '(none)'}

STAGE ANALYSIS: ${advice.stage}. ${advice.messages.join(' ')}

COMMUNICATION HISTORY (oldest first, most recent 12 items)
${historyText}

REFERENCE TEMPLATE FOR THIS PURPOSE (already filled with approved details – keep its facts and structure, improve the wording and personalise it):
Subject: ${reference.subject}
${reference.body}

${opts.instructions ? `EXTRA INSTRUCTIONS FROM THE EMPLOYEE (follow them unless they break the strict rules):\n${opts.instructions}` : ''}

Write the email now.`;

  const res = await client().messages.create({
    model: config.anthropic.model,
    max_tokens: 2000,
    system: systemPrompt(p),
    messages: [{ role: 'user', content: userContent }],
    output_config: { format: { type: 'json_schema', schema: SCHEMA } },
  });
  const text = res.content.filter((b) => b.type === 'text').map((b) => (b as { text: string }).text).join('');
  let parsed: { subject: string; body: string; notes_for_employee: string };
  try { parsed = JSON.parse(text); } catch { throw new Error('Claude returned an unexpected response. Please try again.'); }
  return {
    subject: parsed.subject.trim(),
    body: parsed.body.trim(),
    model: res.model,
    notes: parsed.notes_for_employee?.trim() ?? '',
    usedAi: true,
  };
}

/** Small live call used by Settings → "Test connection". */
export async function testClaude(): Promise<string> {
  if (!claudeConfigured()) throw new Error('ANTHROPIC_API_KEY is not set on the server.');
  const r = await client().messages.create({
    model: config.anthropic.model, max_tokens: 20,
    messages: [{ role: 'user', content: 'Reply with the single word: connected' }],
  });
  return `${r.model}: ${r.content.map((b) => (b.type === 'text' ? b.text : '')).join('').trim()}`;
}
