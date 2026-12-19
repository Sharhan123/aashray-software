import { Router } from 'express';
import { timingSafeEqual } from 'node:crypto';
import { MessageLog } from '../models/MessageLog.js';
import { Resident } from '../models/Resident.js';
import { WhatsAppReply } from '../models/WhatsAppReply.js';
import { asyncHandler } from '../middleware/asyncHandler.js';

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

router.post('/gupshup', asyncHandler(async (req, res) => {
  const expected = process.env.GUPSHUP_WEBHOOK_TOKEN?.trim() ?? '';
  const supplied = String(req.query.token ?? '');
  if (expected.length < 32 || !tokenMatches(supplied, expected)) return res.sendStatus(401);

  const body = req.body as Record<string, any>;
  // V2 platform callbacks are connectivity checks; V3 unknown events must also be acknowledged.
  if (body?.type === 'platform-event' || body?.entry?.some((entry: any) => entry?.changes?.some((change: any) => change?.field === 'platform-event'))) return res.sendStatus(200);

  const payload = body?.payload ?? body?.entry?.[0]?.changes?.[0]?.value ?? {};
  if (body?.type === 'message') {
    const sender = String(payload.source ?? payload.sender?.phone ?? '').replace(/\D/g, '');
    const providerMessageId = typeof payload.id === 'string' ? payload.id : '';
    if (!/^\d{10,15}$/.test(sender) || !providerMessageId || providerMessageId.length > 250) return res.sendStatus(200);
    const kind = typeof payload.type === 'string' ? payload.type.slice(0, 40) : 'message';
    const content = payload.payload;
    const text = kind === 'text' ? content?.text : content?.title ?? content?.caption;
    const message = typeof text === 'string' && text.trim() ? text.trim().slice(0, 8000) : `[${kind || 'message'} received]`;
    const local = sender.startsWith('91') && sender.length === 12 ? sender.slice(2) : sender;
    const digits = (phone: string) => phone.split('').join('[ .()-]*');
    const mobile = new RegExp('^\\s*(?:\\+?' + digits(sender) + '|0?' + digits(local) + ')\\s*$');
    const matches = await Resident.find({ mobile }).select('_id').limit(2).lean();
    await WhatsAppReply.updateOne({ _id: providerMessageId }, { $setOnInsert: {
      residentId: matches.length === 1 ? matches[0]!._id : null,
      sender,
      senderName: typeof payload.sender?.name === 'string' ? payload.sender.name.slice(0, 120) : '',
      kind,
      message,
      receivedAt: typeof body.timestamp === 'number' && Number.isFinite(body.timestamp) && Math.abs(body.timestamp) <= 8.64e15 ? new Date(body.timestamp) : new Date(),
    } }, { upsert: true });
    return res.sendStatus(200);
  }
  const providerIds = [payload.id, payload.gsId, payload.whatsappMessageId].filter((value): value is string => typeof value === 'string' && value.length > 0);
  const status = statusFor(String(payload.type ?? payload.status ?? body?.type ?? ''));
  if (providerIds.length && status) {
    const update: Record<string, unknown> = { status, deliveryStatusAt: new Date() };
    if (status === 'FAILED') update.providerError = String(payload.reason ?? payload.error ?? payload.payload?.reason ?? 'Delivery failed.').slice(0, 500);
    else update.providerError = '';
    const previousStatuses = {
      SUBMITTED: ['SENDING', 'SUBMITTED'],
      SENT: ['SENDING', 'SUBMITTED', 'SENT'],
      DELIVERED: ['SENDING', 'SUBMITTED', 'SENT', 'DELIVERED', 'FAILED'],
      READ: ['SENDING', 'SUBMITTED', 'SENT', 'DELIVERED', 'READ', 'FAILED'],
      FAILED: ['SENDING', 'SUBMITTED', 'SENT', 'FAILED'],
    };
    await MessageLog.updateMany({ providerMessageId: { $in: providerIds }, status: { $in: previousStatuses[status] } }, { $set: update });
  }
  return res.sendStatus(200);
}));

export default router;
