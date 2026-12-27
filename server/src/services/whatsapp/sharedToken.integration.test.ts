import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { invalidateToken, sharedToken, TokenLimitError } from './sharedToken.js';
import { sendGupshupRentTemplate } from './GupshupGateway.js';

describe.skipIf(process.env.TEST_LOCAL_TOKEN_STORE !== '1')('shared Gupshup token storage', () => {
  const appId = randomUUID();
  const records = () => mongoose.connection.collection<{ _id: string }>('gupshuptokens');
  const fresh = () => ({ token: randomUUID(), expiresAt: Date.now() + 86_400_000 });
  beforeAll(async () => {
    await mongoose.connect('mongodb://127.0.0.1:27017/aashray_token_test', { serverSelectionTimeoutMS: 3000 });
  });
  afterEach(async () => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    await records().deleteOne({ _id: appId });
  });
  afterAll(() => mongoose.disconnect());

  it('issues once for concurrent callers, encrypts at rest and refreshes an expired token', async () => {
    const issue = vi.fn(async () => fresh());
    const batch = await Promise.all(Array.from({ length: 10 }, () => sharedToken(appId, issue)));
    const first = batch[0]!;
    expect(batch.every(item => item.token === first.token)).toBe(true);
    expect(issue).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(await records().findOne({ _id: appId }))).not.toContain(first.token);
    await records().updateOne({ _id: appId }, { $set: { expiresAt: new Date(0) } });
    const next = await sharedToken(appId, issue);
    await invalidateToken(appId, first.generation);
    expect(await sharedToken(appId, issue)).toEqual(next);
    expect(issue).toHaveBeenCalledTimes(2);
  });

  it('backs off all workers on the provider limit and resumes after cooldown', async () => {
    const issue = vi.fn(async () => fresh()).mockRejectedValueOnce(new TokenLimitError());
    await expect(sharedToken(appId, issue)).rejects.toThrow('3 active tokens');
    await expect(sharedToken(appId, issue)).rejects.toThrow('3 active tokens');
    expect(issue).toHaveBeenCalledTimes(1);
    await records().updateOne({ _id: appId }, { $set: { retryAfter: new Date(0) } });
    await expect(sharedToken(appId, issue)).resolves.toHaveProperty('token');
  });

  it('refreshes a revoked token once and does not replay an ambiguous send', async () => {
    vi.stubEnv('GUPSHUP_APP_ID', appId);
    vi.stubEnv('GUPSHUP_CUSTOMER_SECRET', 'test-secret');
    const request = vi.fn()
      .mockResolvedValueOnce(Response.json(fresh()))
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(Response.json(fresh()))
      .mockResolvedValueOnce(Response.json({ messageId: 'test-id' }))
      .mockRejectedValueOnce(new Error('connection interrupted'));
    vi.stubGlobal('fetch', request);
    await expect(sendGupshupRentTemplate('911234567890', [])).resolves.toHaveProperty('providerMessageId', 'test-id');
    await expect(sendGupshupRentTemplate('911234567890', [])).rejects.toThrow('interrupted');
    expect(request).toHaveBeenCalledTimes(5);
  });
});
