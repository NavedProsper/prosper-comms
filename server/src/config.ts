// All secrets come from environment variables (.env on the server). None of
// them are ever sent to the browser.
function env(name: string, fallback = ''): string {
  return process.env[name]?.trim() || fallback;
}

export const config = {
  port: Number(env('PORT', '8080')),
  appUrl: env('APP_URL', 'http://localhost:5173'),
  dbPath: env('DATABASE_PATH', './data/prosper-comms.db'),
  encryptionKey: env('ENCRYPTION_KEY'), // 64 hex chars (32 bytes)
  cookieSecure: env('COOKIE_SECURE', 'false') === 'true',
  timezone: env('APP_TIMEZONE', 'Asia/Kolkata'),

  anthropic: {
    apiKey: env('ANTHROPIC_API_KEY'),
    model: env('ANTHROPIC_MODEL', 'claude-sonnet-5-5'),
  },

  google: {
    clientId: env('GOOGLE_CLIENT_ID'),
    clientSecret: env('GOOGLE_CLIENT_SECRET'),
    redirectUri: env('GOOGLE_REDIRECT_URI', 'http://localhost:8080/api/integrations/gmail/callback'),
    allowedDomain: env('GOOGLE_ALLOWED_DOMAIN'), // e.g. prosperoverseas.com – rejects other accounts
  },

  whatsapp: {
    accessToken: env('WHATSAPP_ACCESS_TOKEN'),
    phoneNumberId: env('WHATSAPP_PHONE_NUMBER_ID'),
    businessNumber: env('WHATSAPP_BUSINESS_NUMBER'),
    appSecret: env('WHATSAPP_APP_SECRET'),
    verifyToken: env('WHATSAPP_VERIFY_TOKEN'),
    graphVersion: env('WHATSAPP_GRAPH_VERSION', 'v21.0'),
  },
};

export const GMAIL_SCOPES = [
  'https://www.googleapis.com/auth/gmail.compose', // create/update drafts, send
  'https://www.googleapis.com/auth/gmail.readonly', // read sent mail and replies
  'openid',
  'email',
];
