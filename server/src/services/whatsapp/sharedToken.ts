import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { Schema, model } from 'mongoose';
import { env } from '../../config/env.js';

const schema = new Schema({
  _id: { type: String, required: true },
  sealed: String,
  expiresAt: Date,
  generation: String,
  owner: String,
  leaseUntil: Date,
  retryAfter: Date,
}, { versionKey: false });

const tokens = model('GupshupToken', schema);
const limitMessage = 'Gupshup already has 3 active tokens. Revoke one unused Customer App Token or wait for one to expire, then retry.';
const usableMargin = 15_000;

function encryptionKey(appId: string) {
  return createHash('sha256').update('gupshup-token\0').update(appId).update('\0').update(env.SESSION_SECRET).digest();
}

function seal(value: string, appId: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(appId), iv);
  const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64');
}

function open(value: string, appId: string) {
  const bytes = Buffer.from(value, 'base64');
  const cipher = createDecipheriv('aes-256-gcm', encryptionKey(appId), bytes.subarray(0, 12));
  cipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString('utf8');
}

export class TokenLimitError extends Error {
  constructor() { super(limitMessage); }
}

export async function invalidateToken(appId: string, generation: string) {
  await tokens.updateOne({ _id: appId, generation }, { $unset: { sealed: 1, expiresAt: 1, generation: 1 } });
}

export async function sharedToken(appId: string, issue: () => Promise<{ token: string; expiresAt: number }>) {
  const owner = randomUUID();
  const deadline = Date.now() + 24_000;
  while (Date.now() < deadline) {
    const now = Date.now();
    const state = await tokens.findById(appId).lean();
    if (state?.sealed && state.generation && state.expiresAt && state.expiresAt.getTime() > now + usableMargin) {
      try { return { token: open(state.sealed, appId), generation: state.generation }; }
      catch { await invalidateToken(appId, state.generation); continue; }
    }
    if (state?.retryAfter && state.retryAfter.getTime() > now) throw new TokenLimitError();
    if (!state?.leaseUntil || state.leaseUntil.getTime() <= now) {
      // A unique _id arbitrates the first insert. Later claims also compare the
      // generation so a stale reader cannot mint after another worker publishes.
      const claim = await tokens.updateOne({
        _id: appId, generation: state?.generation ?? null,
        $and: [
          { $or: [{ leaseUntil: null }, { leaseUntil: { $lte: new Date(now) } }] },
          { $or: [{ retryAfter: null }, { retryAfter: { $lte: new Date(now) } }] },
        ],
      }, { $set: { owner, leaseUntil: new Date(now + 20_000) } }, { upsert: !state })
        .catch((error) => { if (error.code === 11000) return null; throw error; });
      if (claim && (claim.modifiedCount || claim.upsertedCount)) {
        try {
          const fresh = await issue();
          const stored = await tokens.updateOne({ _id: appId, owner }, {
            $set: { generation: owner, sealed: seal(fresh.token, appId), expiresAt: new Date(fresh.expiresAt) },
            $unset: { owner: 1, leaseUntil: 1, retryAfter: 1 },
          });
          if (stored.modifiedCount) return { token: fresh.token, generation: owner };
        } catch (error) {
          await tokens.updateOne({ _id: appId, owner }, {
            $unset: { owner: 1, leaseUntil: 1 },
            ...(error instanceof TokenLimitError && { $set: { retryAfter: new Date(Date.now() + 60_000) } }),
          });
          throw error;
        }
      }
    }
    await delay(250 + Math.random() * 250);
  }
  throw new Error('Gupshup token refresh is taking longer than expected. Retry shortly.');
}
