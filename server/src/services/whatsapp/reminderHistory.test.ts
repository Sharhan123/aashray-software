import { Types } from 'mongoose';
import { describe, expect, it, vi, afterEach } from 'vitest';
import { MessageLog } from '../../models/MessageLog.js';
import { previousReminder } from './reminderHistory.js';

vi.mock('../../models/MessageLog.js', () => ({ MessageLog: { findOne: vi.fn() } }));
const residentId = new Types.ObjectId();
const chargeId = new Types.ObjectId();
const sentAt = new Date('2026-12-10T12:00:00Z');
const sent = { status: 'DELIVERED', sentAt };
const templateParams = ['Resident', '9000', '5 December 2026', '4 January 2027', '5 December 2026', '11 December 2026'];
function query(result: unknown) { return { sort: () => ({ select: () => ({ lean: async () => result }) }) } as never; }
afterEach(() => vi.resetAllMocks());

describe('previous reminder warning', () => {
  it('identifies earlier attempts for the same bill, including legacy cycle parameters', async () => {
    vi.mocked(MessageLog.findOne).mockReturnValueOnce(query(sent)).mockReturnValueOnce(query(null));
    expect(await previousReminder(residentId, [chargeId], templateParams, 'Rent reminder')).toEqual({ status: 'DELIVERED', at: sentAt, sameCharge: true });
    expect(MessageLog.findOne).toHaveBeenCalledWith(expect.objectContaining({ residentId, status: { $in: ['SENT', 'DELIVERED', 'READ', 'SUBMITTED', 'SENDING', 'OPENED_MANUALLY'] }, $or: expect.arrayContaining([{ chargeIds: { $in: [chargeId] } }, { 'templateParams.2': templateParams[2], 'templateParams.3': templateParams[3] }]) }));
  });
  it('reports an earlier attempt to the resident without claiming it was for the same bill', async () => {
    vi.mocked(MessageLog.findOne).mockReturnValueOnce(query(null)).mockReturnValueOnce(query({ status: 'SUBMITTED', sentAt }));
    expect(await previousReminder(residentId, [chargeId], templateParams, 'Rent reminder')).toEqual({ status: 'SUBMITTED', at: sentAt, sameCharge: false });
  });
  it('returns no warning if no previous attempt exists', async () => {
    vi.mocked(MessageLog.findOne).mockReturnValue(query(null));
    expect(await previousReminder(residentId, [], [], 'Reminder')).toBeNull();
  });
});
