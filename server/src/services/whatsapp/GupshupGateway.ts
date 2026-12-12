const GUPSHUP_API = 'https://api.gupshup.io';
const DEFAULT_APP_ID = 'b974405f-ca60-4ced-9d52-3e0dbe2cfba8';
const DEFAULT_APP_NAME = 'aashray777';
const DEFAULT_SOURCE_NUMBER = '919737326777';
const DEFAULT_TEMPLATE_ID = '1d799a14-8fa3-4acf-9f19-6ff37078b816';

type CatCache = { token: string; expiresAt: number };
let catCache: CatCache | null = null;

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

async function customerAppToken(): Promise<string> {
  const config = gupshupConfig();
  if (catCache && catCache.expiresAt > Date.now() + 5 * 60_000) return catCache.token;
  const response = await fetch(`${GUPSHUP_API}/wa/app/${encodeURIComponent(config.appId)}/auth/app-token`, {
    method: 'POST',
    headers: { 'X-Customer-Secret': config.customerSecret },
    signal: AbortSignal.timeout(12_000),
  });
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
  const expiresAt = payload.expiresAt ? Date.parse(payload.expiresAt) : Date.now() + 23 * 60 * 60_000;
  catCache = { token: payload.token, expiresAt: Number.isFinite(expiresAt) ? expiresAt : Date.now() + 23 * 60 * 60_000 };
  return catCache.token;
}

export function normalizeWhatsAppRecipient(mobile: string): string {
  const digits = mobile.replace(/\D/g, '').replace(/^0+/, '');
  const e164Digits = digits.length === 10 ? `91${digits}` : digits;
  if (e164Digits.length < 11 || e164Digits.length > 15) throw new Error('Resident mobile number must include a valid country code or be a valid 10-digit Indian number.');
  return e164Digits;
}

export async function sendGupshupRentTemplate(destination: string, params: string[]) {
  const config = gupshupConfig();
  const token = await customerAppToken();
  const body = new URLSearchParams({
    channel: 'whatsapp',
    source: config.source,
    destination: normalizeWhatsAppRecipient(destination),
    'src.name': config.appName,
    template: JSON.stringify({ id: config.templateId, params }),
  });
  const response = await fetch(`${GUPSHUP_API}/wa/api/v1/template/msg`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
    signal: AbortSignal.timeout(15_000),
  });
  const payload = await response.json().catch(async () => ({ message: (await response.text()).slice(0, 300) })) as { status?: string; messageId?: string; message?: string };
  if (!response.ok || payload.status === 'error' || !payload.messageId) {
    throw new Error(`Gupshup rejected the reminder (${response.status})${payload.message ? `: ${payload.message.slice(0, 240)}` : '.'}`);
  }
  return { providerMessageId: payload.messageId, submittedAt: new Date() };
}

export function resetGupshupTokenCache() { catCache = null; }
