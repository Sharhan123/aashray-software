import express from 'express';
import supertest from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MessageLog } from '../models/MessageLog.js';
import { Resident } from '../models/Resident.js';
import { WhatsAppReply } from '../models/WhatsAppReply.js';
import router from './gupshupWebhookRoutes.js';

vi.mock('../models/MessageLog.js', () => ({ MessageLog: { updateMany: vi.fn() } }));
vi.mock('../models/Resident.js', () => ({ Resident: { find: vi.fn() } }));
vi.mock('../models/WhatsAppReply.js', () => ({ WhatsAppReply: { updateOne: vi.fn() } }));

const token = 'test-webhook-token-for-local-tests-only';
const app = express();
app.use(express.json());
app.use('/webhooks', router);

afterEach(() => { vi.clearAllMocks(); vi.unstubAllEnvs(); });

describe('Gupshup webhook', () => {
  it('stores a v2 reply on its matching resident using the provider ID for retries', async () => {
    vi.stubEnv('GUPSHUP_WEBHOOK_TOKEN', token);
    const lean = vi.fn().mockResolvedValue([{ _id: 'resident-1' }]);
    vi.mocked(Resident.find).mockReturnValue({ select: () => ({ limit: () => ({ lean }) }) } as never);
    const payload = { type: 'message', payload: { id: 'reply-1', source: '919000000001', type: 'text', payload: { text: 'I will pay tomorrow.' } } };

    for (let attempt = 0; attempt < 2; attempt++) {
      await supertest(app).post('/webhooks/gupshup').query({ token }).send(payload).expect(200);
    }

    const lookups: unknown[][] = vi.mocked(Resident.find).mock.calls;
    const filter = lookups[0]?.[0] as { mobile: RegExp };
    expect(filter.mobile.test('9000000001')).toBe(true);
    expect(filter.mobile.test('+91 90000-00001')).toBe(true);
    expect(WhatsAppReply.updateOne).toHaveBeenCalledTimes(2);
    expect(WhatsAppReply.updateOne).toHaveBeenLastCalledWith({ _id: 'reply-1' }, {
      $setOnInsert: expect.objectContaining({ residentId: 'resident-1', message: 'I will pay tomorrow.' }),
    }, { upsert: true });
    expect(MessageLog.updateMany).not.toHaveBeenCalled();
  });

  it('rejects a reply with the wrong token and still records authenticated delivery failures', async () => {
    vi.stubEnv('GUPSHUP_WEBHOOK_TOKEN', token);
    const event = { type: 'message-event', payload: { id: 'outbound-1', type: 'failed', payload: { reason: 'low balance' } } };
    await supertest(app).post('/webhooks/gupshup').send(event).expect(401);
    expect(MessageLog.updateMany).not.toHaveBeenCalled();
    await supertest(app).post('/webhooks/gupshup').query({ token }).send(event).expect(200);
    expect(MessageLog.updateMany).toHaveBeenCalledWith({ providerMessageId: { $in: ['outbound-1'] }, status: { $in: ['SENDING', 'SUBMITTED', 'SENT', 'FAILED'] } }, {
      $set: expect.objectContaining({ status: 'FAILED', providerError: 'low balance' }),
    });
    expect(WhatsAppReply.updateOne).not.toHaveBeenCalled();
  });
});

it('does not allow delayed enqueued callbacks to overwrite delivery confirmation', async () => {
  vi.stubEnv('GUPSHUP_WEBHOOK_TOKEN', token);
  await supertest(app).post('/webhooks/gupshup').query({ token }).send({ type: 'message-event', payload: { id: 'outbound-1', type: 'enqueued' } }).expect(200);
  expect(MessageLog.updateMany).toHaveBeenCalledWith({ providerMessageId: { $in: ['outbound-1'] }, status: { $in: ['SENDING', 'SUBMITTED'] } }, { $set: expect.objectContaining({ status: 'SUBMITTED' }) });
});
