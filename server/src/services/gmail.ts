import { google, type gmail_v1 } from 'googleapis';
import { config, GMAIL_SCOPES } from '../config.js';
import { all, get, run, nowIso, tx } from '../db/db.js';
import { encrypt, decrypt } from '../lib/security.js';
import { general } from './seed.js';
import { HttpError } from '../lib/http.js';

export const gmailConfigured = () => Boolean(config.google.clientId && config.google.clientSecret);

function oauthClient() {
  return new google.auth.OAuth2(config.google.clientId, config.google.clientSecret, config.google.redirectUri);
}

export function authUrl(state: string): string {
  return oauthClient().generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent',
    scope: GMAIL_SCOPES,
    state,
    include_granted_scopes: true,
    ...(config.google.allowedDomain ? { hd: config.google.allowedDomain } : {}),
  });
}

export async function handleCallback(code: string, employeeId: number): Promise<string> {
  const o = oauthClient();
  const { tokens } = await o.getToken(code);
  if (!tokens.refresh_token) throw new Error('Google did not return a refresh token. Remove the app from your Google account permissions and connect again.');
  o.setCredentials(tokens);
  const profile = await google.gmail({ version: 'v1', auth: o }).users.getProfile({ userId: 'me' });
  const email = profile.data.emailAddress ?? '';
  if (config.google.allowedDomain && !email.toLowerCase().endsWith(`@${config.google.allowedDomain.toLowerCase()}`)) {
    throw new Error(`${email} is not a ${config.google.allowedDomain} account. Connect the official Prosper Overseas mailbox.`);
  }
  tx(() => {
    run('UPDATE gmail_accounts SET active = 0');
    run(`INSERT INTO gmail_accounts (email, refresh_token_enc, scopes, connected_by, connected_at, active) VALUES (?,?,?,?,?,1)
         ON CONFLICT(email) DO UPDATE SET refresh_token_enc=excluded.refresh_token_enc, scopes=excluded.scopes,
           connected_by=excluded.connected_by, connected_at=excluded.connected_at, active=1`,
      email, encrypt(tokens.refresh_token!), tokens.scope ?? GMAIL_SCOPES.join(' '), employeeId, nowIso());
  });
  return email;
}

export function activeAccount() {
  return get<{ id: number; email: string; refresh_token_enc: string; last_sync_at: string | null; last_sync_result: string | null; connected_at: string }>(
    'SELECT * FROM gmail_accounts WHERE active = 1 ORDER BY id DESC LIMIT 1');
}

function gmail(): { api: gmail_v1.Gmail; email: string } {
  const acc = activeAccount();
  if (!gmailConfigured()) throw new HttpError(400, 'Gmail is not configured on the server (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET).');
  if (!acc) throw new HttpError(400, 'No Gmail account is connected. Connect it in Settings → Integrations.');
  const o = oauthClient();
  o.setCredentials({ refresh_token: decrypt(acc.refresh_token_enc) });
  return { api: google.gmail({ version: 'v1', auth: o }), email: acc.email };
}

export function disconnect() { run('UPDATE gmail_accounts SET active = 0'); }

// ---------- MIME ----------
const encodeHeader = (s: string) => (/^[\x20-\x7E]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, 'utf8').toString('base64')}?=`);

export interface OutgoingMail {
  to: string; toName?: string; cc?: string; bcc?: string; subject: string; body: string;
  inReplyTo?: string; references?: string;
}

function buildRaw(from: string, m: OutgoingMail): string {
  const headers = [
    `From: ${from}`,
    `To: ${m.toName ? `${encodeHeader(m.toName)} <${m.to}>` : m.to}`,
    m.cc ? `Cc: ${m.cc}` : '',
    m.bcc ? `Bcc: ${m.bcc}` : '',
    `Subject: ${encodeHeader(m.subject)}`,
    m.inReplyTo ? `In-Reply-To: ${m.inReplyTo}` : '',
    m.references ? `References: ${m.references}` : '',
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
  ].filter(Boolean);
  const body = Buffer.from(m.body.replace(/\r?\n/g, '\r\n'), 'utf8').toString('base64').replace(/.{76}/g, '$&\r\n');
  return Buffer.from(`${headers.join('\r\n')}\r\n\r\n${body}`).toString('base64url');
}

/** Message-ID header of the last message in a thread, for proper reply threading. */
async function threadReplyHeaders(api: gmail_v1.Gmail, threadId: string) {
  const t = await api.users.threads.get({ userId: 'me', id: threadId, format: 'metadata', metadataHeaders: ['Message-ID', 'References'] });
  const last = t.data.messages?.at(-1);
  const h = (n: string) => last?.payload?.headers?.find((x) => x.name?.toLowerCase() === n.toLowerCase())?.value ?? '';
  const mid = h('Message-ID');
  return mid ? { inReplyTo: mid, references: [h('References'), mid].filter(Boolean).join(' ') } : {};
}

export async function upsertDraft(existingDraftId: string | null, mail: OutgoingMail, threadId?: string | null): Promise<string> {
  const { api, email } = gmail();
  const extra = threadId ? await threadReplyHeaders(api, threadId) : {};
  const message = { raw: buildRaw(email, { ...mail, ...extra }), ...(threadId ? { threadId } : {}) };
  if (existingDraftId) {
    try {
      const r = await api.users.drafts.update({ userId: 'me', id: existingDraftId, requestBody: { id: existingDraftId, message } });
      return r.data.id!;
    } catch (e: any) {
      if (e?.code !== 404) throw e; // draft deleted in Gmail – create a fresh one
    }
  }
  const r = await api.users.drafts.create({ userId: 'me', requestBody: { message } });
  return r.data.id!;
}

export async function deleteDraft(draftId: string) {
  const { api } = gmail();
  try { await api.users.drafts.delete({ userId: 'me', id: draftId }); } catch (e: any) { if (e?.code !== 404) throw e; }
}

/** Sends via the Gmail draft when one exists (so it disappears from Drafts), otherwise directly. */
export async function send(mail: OutgoingMail, gmailDraftId: string | null, threadId?: string | null) {
  const { api, email } = gmail();
  let res;
  if (gmailDraftId) {
    const id = await upsertDraft(gmailDraftId, mail, threadId);
    res = await api.users.drafts.send({ userId: 'me', requestBody: { id } });
  } else {
    const extra = threadId ? await threadReplyHeaders(api, threadId) : {};
    res = await api.users.messages.send({ userId: 'me', requestBody: { raw: buildRaw(email, { ...mail, ...extra }), ...(threadId ? { threadId } : {}) } });
  }
  return { messageId: res.data.id!, threadId: res.data.threadId!, sender: email };
}

// ---------- Sync ----------
const hdr = (m: gmail_v1.Schema$Message, n: string) =>
  m.payload?.headers?.find((h) => h.name?.toLowerCase() === n.toLowerCase())?.value ?? '';

function textBody(part: gmail_v1.Schema$MessagePart | undefined): string {
  if (!part) return '';
  const dec = (d?: string | null) => (d ? Buffer.from(d, 'base64url').toString('utf8') : '');
  if (part.mimeType === 'text/plain' && part.body?.data) return dec(part.body.data);
  for (const p of part.parts ?? []) { const t = textBody(p); if (t) return t; }
  if (part.mimeType === 'text/html' && part.body?.data) {
    return dec(part.body.data).replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>/gi, '\n\n').replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();
  }
  return '';
}
const attachments = (part: gmail_v1.Schema$MessagePart | undefined): string[] =>
  !part ? [] : [...(part.filename ? [part.filename] : []), ...(part.parts ?? []).flatMap(attachments)];
const addrs = (s: string) => (s.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) ?? []).map((x) => x.toLowerCase());
const nameOf = (s: string) => s.replace(/<.*>/, '').replace(/"/g, '').trim();

export async function sync(): Promise<{ sent: number; replies: number; scanned: number }> {
  const { api, email: me } = gmail();
  const acc = activeAccount()!;
  const startedAt = nowIso();
  const since = acc.last_sync_at
    ? Math.floor(new Date(acc.last_sync_at).getTime() / 1000) - 3600
    : Math.floor((Date.now() - general().initial_sync_days * 86400000) / 1000);

  // Address → AgentIDs (an address can belong to several branch records)
  const addrMap = new Map<string, string[]>();
  for (const c of all<{ agent_id: string; emails_json: string; primary_email: string | null }>('SELECT agent_id, emails_json, primary_email FROM consultants')) {
    for (const e of new Set([...(JSON.parse(c.emails_json) as string[]), ...(c.primary_email ? [c.primary_email.toLowerCase()] : [])])) {
      addrMap.set(e, [...(addrMap.get(e) ?? []), c.agent_id]);
    }
  }
  const threadAgent = new Map(all<{ gmail_thread_id: string; agent_id: string }>(
    'SELECT gmail_thread_id, agent_id FROM email_log WHERE gmail_thread_id IS NOT NULL').map((r) => [r.gmail_thread_id, r.agent_id]));

  const ids: string[] = [];
  let pageToken: string | undefined;
  do {
    const r = await api.users.messages.list({ userId: 'me', q: `after:${since} -in:drafts -in:chats`, maxResults: 100, pageToken });
    ids.push(...(r.data.messages ?? []).map((m) => m.id!));
    pageToken = r.data.nextPageToken ?? undefined;
  } while (pageToken && ids.length < 1000);

  let sent = 0, replies = 0;
  for (const id of ids) {
    if (get('SELECT 1 FROM email_log WHERE gmail_message_id = ?', id) || get('SELECT 1 FROM email_replies WHERE gmail_message_id = ?', id)) continue;
    const m = (await api.users.messages.get({ userId: 'me', id, format: 'full' })).data;
    const from = hdr(m, 'From');
    const fromAddr = addrs(from)[0] ?? '';
    const at = new Date(Number(m.internalDate ?? Date.now())).toISOString();
    const isSent = (m.labelIds ?? []).includes('SENT') || fromAddr === me.toLowerCase();

    if (isSent) {
      const to = addrs(`${hdr(m, 'To')},${hdr(m, 'Cc')}`);
      const match = to.find((a) => addrMap.has(a));
      if (!match) continue;
      const agentId = (m.threadId && threadAgent.get(m.threadId)) || addrMap.get(match)![0];
      run(`INSERT OR IGNORE INTO email_log (agent_id, sender_email, recipient_name, recipient_email, cc, bcc, subject, body,
             attachment_names, sent_at, gmail_message_id, gmail_thread_id, delivery_status, source)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?, 'Sent', 'Gmail sync')`,
        agentId, me, nameOf(hdr(m, 'To')), match, hdr(m, 'Cc') || null, hdr(m, 'Bcc') || null, hdr(m, 'Subject'),
        textBody(m.payload), attachments(m.payload).join(', ') || null, at, id, m.threadId ?? null);
      if (m.threadId) threadAgent.set(m.threadId, agentId);
      run(`UPDATE consultants SET response_status = 'Initial email sent', updated_at = ? WHERE agent_id = ? AND response_status = 'Not contacted'`, nowIso(), agentId);
      sent++;
    } else {
      const agentId = (m.threadId && threadAgent.get(m.threadId)) || addrMap.get(fromAddr)?.[0];
      if (!agentId) continue;
      run(`INSERT OR IGNORE INTO email_replies (agent_id, gmail_message_id, gmail_thread_id, from_email, from_name, to_email, cc, subject, body, received_at)
           VALUES (?,?,?,?,?,?,?,?,?,?)`,
        agentId, id, m.threadId ?? null, fromAddr, nameOf(from), hdr(m, 'To'), hdr(m, 'Cc') || null, hdr(m, 'Subject'), textBody(m.payload), at);
      run(`UPDATE consultants SET response_status = 'Replied', updated_at = ?
           WHERE agent_id = ? AND response_status IN ('Not contacted','Initial email sent','No response')`, nowIso(), agentId);
      run(`UPDATE follow_ups SET status = 'Completed', completed_at = ?, remarks = coalesce(remarks || ' | ', '') || 'Closed automatically: consultant replied'
           WHERE agent_id = ? AND status = 'Pending' AND channel = 'Email'`, nowIso(), agentId);
      replies++;
    }
  }
  const result = `Scanned ${ids.length} messages: ${sent} sent emails and ${replies} replies linked to consultants.`;
  run('UPDATE gmail_accounts SET last_sync_at = ?, last_sync_result = ? WHERE id = ?', startedAt, result, acc.id);
  return { sent, replies, scanned: ids.length };
}
