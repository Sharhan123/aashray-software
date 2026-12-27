import { invalidateToken, sharedToken, TokenLimitError } from './sharedToken.js';

const GUPSHUP_API = 'https://api.gupshup.io';
const DEFAULT_APP_ID = 'b974405f-ca60-4ced-9d52-3e0dbe2cfba8';
const DEFAULT_APP_NAME = 'aashray777';
const DEFAULT_SOURCE_NUMBER = '919737326777';
const DEFAULT_TEMPLATE_ID = '1d799a14-8fa3-4acf-9f19-6ff37078b816';

function gupshupConfig() {
  const customerSecret = process.env.GUPSHUP_CUSTOMER_SECRET?.trim();
  if (!customerSecret) throw new Error('Gupshup Customer Secret is not configured on the backend.');
  return {
    customerSecret,
    appId: process.env.GUPSHUP_APP_ID?.trim() || DEFAULT_APP_ID,
    appName: process.env.GUPSHUP_APP_NAME?.trim() || DEFAULT_APP_NAME,
    source: (process.env.GUPSHUP_SOURCE_NUMBER?.trim() || DEFAULT_SOURCE_NUMBER).replace(/\D/g, ''),
    templateId: process.env.GUPSHUP_RENT_TEMPLATE_ID?.trim() || DEFAULT_TEMPLATE_ID,
  };
}

async function issueToken(config: ReturnType<typeof gupshupConfig>) {
  const response = await fetch(`${GUPSHUP_API}/wa/app/${encodeURIComponent(config.appId)}/auth/app-token`, {
    method: 'POST',
    headers: { 'X-Customer-Secret': config.customerSecret },
    signal: AbortSignal.timeout(12_000),
  });
  if (response.status === 409) throw new TokenLimitError();
  const responseText = await response.text();
  let payload: { token?: string; expiresAt?: string; message?: string; error?: string; details?: string } = {};
  try { payload = JSON.parse(responseText) as typeof payload; } catch { /* Keep non-JSON provider errors readable below. */ }
  if (!response.ok || !payload.token) {
    const providerReason = [payload.message, payload.error, payload.details, responseText]
      .find((value) => typeof value === 'string' && value.trim())
      ?.trim()
      .slice(0, 300);
    const safeReason = providerReason?.split(config.customerSecret).join('[redacted]');
    throw new Error(`Gupshup token request failed (${response.status})${safeReason ? `: ${safeReason}` : '.'}`);
  }
  const expiration = Date.parse(payload.expiresAt ?? '');
  let jwtExpiration = NaN;
  try {
    const claims = JSON.parse(Buffer.from(payload.token.split('.')[1] ?? '', 'base64url').toString());
    jwtExpiration = Number(claims.exp) * 1000;
  } catch { /* Opaque tokens use the expiry supplied by the provider. */ }
  const known = [expiration, jwtExpiration].filter(Number.isFinite);
  return { token: payload.token, expiresAt: known.length ? Math.min(...known) : Date.now() + 23 * 60 * 60_000 };
}

export function normalizeWhatsAppRecipient(mobile: string): string {
  const digits = mobile.replace(/\D/g, '').replace(/^0+/, '');
  const e164Digits = digits.length === 10 ? `91${digits}` : digits;
  if (e164Digits.length < 11 || e164Digits.length > 15) throw new Error('Resident mobile number must include a valid country code or be a valid 10-digit Indian number.');
  return e164Digits;
}

export async function sendGupshupRentTemplate(destination: string, params: string[]) {
  const config = gupshupConfig();
  const body = new URLSearchParams({
    channel: 'whatsapp',
    source: config.source,
    destination: normalizeWhatsAppRecipient(destination),
    'src.name': config.appName,
    template: JSON.stringify({ id: config.templateId, params }),
  });
  const send = (token: string) => fetch(`${GUPSHUP_API}/wa/api/v1/template/msg`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
    signal: AbortSignal.timeout(15_000),
  });
  const acquire = () => sharedToken(config.appId, () => issueToken(config));
  let credential = await acquire();
  let response = await send(credential.token);
  if (response.status === 401) {
    await invalidateToken(config.appId, credential.generation);
    credential = await acquire();
    response = await send(credential.token);
    if (response.status === 401) await invalidateToken(config.appId, credential.generation);
  }
  const payload = await response.json().catch(() => ({})) as { status?: string; messageId?: string; message?: string };
  if (!response.ok || payload.status === 'error' || !payload.messageId) {
    throw new Error(`Gupshup rejected the reminder (${response.status})${payload.message ? `: ${payload.message.slice(0, 240)}` : '.'}`);
  }
  return { providerMessageId: payload.messageId, submittedAt: new Date() };
}
