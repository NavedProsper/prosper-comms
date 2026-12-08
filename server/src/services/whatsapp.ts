import { config } from '../config.js';
import { all, get, run, nowIso, tx } from '../db/db.js';
import { HttpError } from '../lib/http.js';

export const whatsappConfigured = () => Boolean(config.whatsapp.accessToken && config.whatsapp.phoneNumberId);

const graph = (path: string) => `https://graph.facebook.com/${config.whatsapp.graphVersion}/${path}`;

async function call(path: string, method: 'GET' | 'POST', body?: unknown) {
  if (!whatsappConfigured()) throw new HttpError(400, 'WhatsApp Cloud API is not configured on the server (WHATSAPP_ACCESS_TOKEN / WHATSAPP_PHONE_NUMBER_ID).');
  const r = await fetch(graph(path), {
    method,
    headers: { Authorization: `Bearer ${config.whatsapp.accessToken}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json: any = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(json?.error?.message ?? `WhatsApp API error ${r.status}`);
  return json;
}

export const toWaId = (e164: string) => e164.replace(/\D/g, '');

/** WhatsApp only allows free-text messages within 24 hours of the consultant's last message. */
export function serviceWindowOpen(e164: string): boolean {
  const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  return Boolean(get('SELECT 1 FROM whatsapp_replies WHERE from_number = ? AND received_at >= ?', toWaId(e164), since));
}

export async function sendTemplate(to: string, name: string, language: string, params: string[]) {
  const res = await call(`${config.whatsapp.phoneNumberId}/messages`, 'POST', {
    messaging_product: 'whatsapp', to: toWaId(to), type: 'template',
    template: { name, language: { code: language }, components: params.length ? [{ type: 'body', parameters: params.map((text) => ({ type: 'text', text })) }] : [] },
  });
  return res.messages?.[0]?.id as string;
}

export async function sendText(to: string, text: string) {
  const res = await call(`${config.whatsapp.phoneNumberId}/messages`, 'POST', {
    messaging_product: 'whatsapp', to: toWaId(to), type: 'text', text: { body: text, preview_url: false },
  });
  return res.messages?.[0]?.id as string;
}

export async function testWhatsApp(): Promise<string> {
  const r = await call(`${config.whatsapp.phoneNumberId}?fields=display_phone_number,verified_name,quality_rating`, 'GET');
  return `${r.verified_name ?? 'Business'} – ${r.display_phone_number ?? ''} (quality: ${r.quality_rating ?? 'n/a'})`;
}

const RANK: Record<string, number> = { Queued: 0, Sent: 1, Delivered: 2, Read: 3 };

function agentForNumber(waId: string): string | null {
  const e164 = `+${waId}`;
  const c = get<{ agent_id: string }>(
    `SELECT agent_id FROM consultants WHERE whatsapp_number = ?
       OR EXISTS (SELECT 1 FROM json_each(phones_json) WHERE json_extract(value,'$.e164') = ?) LIMIT 1`, e164, e164);
  return c?.agent_id ?? null;
}

/** Processes one webhook payload. Every event is stored once, so retried deliveries are ignored. */
export function handleWebhook(payload: any): { statuses: number; messages: number; duplicates: number } {
  let statuses = 0, messages = 0, duplicates = 0;
  const firstTime = (key: string) => run('INSERT OR IGNORE INTO webhook_events (event_key, source) VALUES (?, ?)', key, 'whatsapp').changes > 0;

  tx(() => {
    for (const entry of payload?.entry ?? []) for (const change of entry?.changes ?? []) {
      const v = change?.value ?? {};
      for (const s of v.statuses ?? []) {
        if (!firstTime(`status:${s.id}:${s.status}`)) { duplicates++; continue; }
        const status = String(s.status ?? '').replace(/^./, (c: string) => c.toUpperCase());
        const at = new Date(Number(s.timestamp) * 1000).toISOString();
        const row = get<{ delivery_status: string }>('SELECT delivery_status FROM whatsapp_log WHERE wa_message_id = ?', s.id);
        if (!row) continue;
        if (status === 'Failed') {
          run('UPDATE whatsapp_log SET delivery_status = ?, failure_reason = ?, status_updated_at = ? WHERE wa_message_id = ?',
            'Failed', s.errors?.map((e: any) => `${e.code}: ${e.title}${e.error_data?.details ? ` – ${e.error_data.details}` : ''}`).join('; ') ?? 'Unknown error', at, s.id);
        } else if ((RANK[status] ?? -1) > (RANK[row.delivery_status] ?? -1)) {
          run('UPDATE whatsapp_log SET delivery_status = ?, status_updated_at = ? WHERE wa_message_id = ?', status, at, s.id);
        }
        statuses++;
      }
      const names = new Map<string, string>((v.contacts ?? []).map((c: any) => [c.wa_id, c.profile?.name]));
      for (const m of v.messages ?? []) {
        if (!firstTime(`msg:${m.id}`)) { duplicates++; continue; }
        const text = m.text?.body ?? m.button?.text ?? m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title
          ?? (m.image ? '[Image]' : m.document ? `[Document] ${m.document.filename ?? ''}` : m.audio ? '[Audio]' : `[${m.type}]`);
        const agentId = agentForNumber(m.from);
        run(`INSERT OR IGNORE INTO whatsapp_replies (agent_id, wa_message_id, from_number, profile_name, message_type, content, received_at, context_wa_message_id)
             VALUES (?,?,?,?,?,?,?,?)`,
          agentId, m.id, m.from, names.get(m.from) ?? null, m.type, text, new Date(Number(m.timestamp) * 1000).toISOString(), m.context?.id ?? null);
        if (agentId) run(`UPDATE consultants SET response_status = 'Replied', updated_at = ?
                          WHERE agent_id = ? AND response_status IN ('Not contacted','Initial email sent','No response')`, nowIso(), agentId);
        messages++;
      }
    }
  });
  return { statuses, messages, duplicates };
}

export const listTemplates = () => all('SELECT * FROM whatsapp_templates ORDER BY name');
