import { Router } from 'express';
import { timingSafeEqual } from 'node:crypto';
import { MessageLog } from '../models/MessageLog.js';

const router = Router();

function tokenMatches(provided: string, expected: string) {
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && a.length > 0 && timingSafeEqual(a, b);
}

function statusFor(event: string): 'SUBMITTED' | 'SENT' | 'DELIVERED' | 'READ' | 'FAILED' | null {
  const status = event.toLowerCase().replaceAll('_', '-');
  if (status.includes('fail') || status.includes('error')) return 'FAILED';
  if (status.includes('read')) return 'READ';
  if (status.includes('deliver')) return 'DELIVERED';
  if (status === 'sent' || status.endsWith('-sent')) return 'SENT';
  if (status.includes('enqueued') || status.includes('submitted')) return 'SUBMITTED';
  return null;
}

router.post('/gupshup', async (req, res) => {
  const expected = process.env.GUPSHUP_WEBHOOK_TOKEN?.trim() ?? '';
  const supplied = String(req.query.token ?? '');
  if (expected.length < 32 || !tokenMatches(supplied, expected)) return res.sendStatus(401);

  const body = req.body as Record<string, any>;
  // V2 platform callbacks are connectivity checks; V3 unknown events must also be acknowledged.
  if (body?.type === 'platform-event' || body?.entry?.some((entry: any) => entry?.changes?.some((change: any) => change?.field === 'platform-event'))) return res.sendStatus(200);

  const payload = body?.payload ?? body?.entry?.[0]?.changes?.[0]?.value ?? {};
  const providerIds = [payload.id, payload.gsId, payload.whatsappMessageId].filter((value): value is string => typeof value === 'string' && value.length > 0);
  const status = statusFor(String(payload.type ?? payload.status ?? body?.type ?? ''));
  if (providerIds.length && status) {
    const update: Record<string, unknown> = { status, deliveryStatusAt: new Date() };
    if (status === 'FAILED') update.providerError = String(payload.reason ?? payload.error ?? payload.payload?.reason ?? 'Delivery failed.').slice(0, 500);
    await MessageLog.updateMany({ providerMessageId: { $in: providerIds } }, { $set: update });
  }
  return res.sendStatus(200);
});

export default router;
