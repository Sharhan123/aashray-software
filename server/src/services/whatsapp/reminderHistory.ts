import { Types } from 'mongoose';
import { MessageLog } from '../../models/MessageLog.js';
import { WhatsAppReply } from '../../models/WhatsAppReply.js';
import { Resident } from '../../models/Resident.js';

type Latest = { time: Date; text: string; incoming: boolean; status?: string };
type Conversation = {
  key: string;
  residentId: string | null;
  name: string;
  phone: string;
  sent: number;
  submitted: number;
  failed: number;
  replies: number;
  lastSentAt: Date | null;
  chargeSent: Record<string, number>;
  periodSent: Record<string, number>;
  latest: Latest;
};

const SENT = ['SENT', 'DELIVERED', 'READ'];
const countIf = (condition: unknown) => ({ $sum: { $cond: [condition, 1, 0] } });
const isReminder = { $in: ['$messageType', ['RENT_REMINDER', 'OVERDUE', 'UTILITY', 'BALANCE']] };
const sentReminder = { $and: [isReminder, { $in: ['$status', SENT] }] };

// A preview is not a send. Look up the most recent real attempt, including older
// records created before messages stored their charge IDs.
export async function previousReminder(residentId: Types.ObjectId, chargeIds: Types.ObjectId[], templateParams: string[], message: string) {
  const scope = {
    residentId,
    status: { $in: [...SENT, 'SUBMITTED', 'SENDING', 'OPENED_MANUALLY'] },
    messageType: { $in: ['RENT_REMINDER', 'OVERDUE', 'UTILITY', 'BALANCE', 'CUSTOM'] },
  };
  const sameCharge = [
    ...(chargeIds.length ? [{ chargeIds: { $in: chargeIds } }] : []),
    ...(templateParams.length === 6 ? [{ 'templateParams.2': templateParams[2], 'templateParams.3': templateParams[3] }] : []),
    { message },
  ];
  const latest = (filter: Record<string, unknown>) => MessageLog.findOne(filter).sort({ createdAt: -1, _id: -1 }).select('status sentAt openedAt createdAt').lean();
  const [matching, recent] = await Promise.all([latest({ ...scope, $or: sameCharge }), latest(scope)]);
  const previous = matching ?? recent;
  return previous ? { status: previous.status, at: previous.sentAt ?? previous.openedAt ?? previous.createdAt, sameCharge: Boolean(matching) } : null;
}

export async function reminderConversations(scopeIds: Types.ObjectId[] | null) {
  const scope = scopeIds === null ? {} : { residentId: { $in: scopeIds } };
  const [outgoing, incoming] = await Promise.all([
    MessageLog.aggregate<{
      _id: { residentId: Types.ObjectId; chargeIds: Types.ObjectId[]; periodKeys: string[] };
      sent: number; submitted: number; failed: number; lastSentAt: Date | null;
      phone: string; latest: Latest;
    }>([
      { $match: { ...scope, status: { $ne: 'PREPARED' } } },
      { $addFields: { activityAt: { $ifNull: ['$sentAt', { $ifNull: ['$openedAt', '$createdAt'] }] } } },
      { $sort: { activityAt: -1, _id: -1 } },
      { $group: {
        _id: { residentId: '$residentId', chargeIds: { $ifNull: ['$chargeIds', []] }, periodKeys: { $ifNull: ['$periodKeys', []] } },
        sent: countIf(sentReminder),
        submitted: countIf({ $and: [isReminder, { $eq: ['$status', 'SUBMITTED'] }] }),
        failed: countIf({ $and: [isReminder, { $eq: ['$status', 'FAILED'] }] }),
        lastSentAt: { $max: { $cond: [sentReminder, '$sentAt', null] } },
        phone: { $first: '$recipient' },
        latest: { $first: { time: '$activityAt', text: { $substrCP: ['$message', 0, 180] }, incoming: { $literal: false }, status: '$status' } },
      } },
    ]),
    WhatsAppReply.aggregate<{ _id: { residentId: Types.ObjectId | null; sender: string }; replies: number; name: string; phone: string; latest: Latest }>([
      { $match: scope },
      { $sort: { receivedAt: -1, _id: -1 } },
      { $group: {
        _id: { residentId: '$residentId', sender: { $cond: [{ $eq: ['$residentId', null] }, '$sender', ''] } },
        replies: { $sum: 1 }, name: { $first: '$senderName' }, phone: { $first: '$sender' },
        latest: { $first: { time: '$receivedAt', text: { $substrCP: ['$message', 0, 180] }, incoming: { $literal: true } } },
      } },
    ]),
  ]);
  const conversations = new Map<string, Conversation>();
  function getConversation(residentId: string | null, phone: string, name: string, latest: Latest) {
    const key = residentId ?? 'phone:' + phone;
    let entry = conversations.get(key);
    if (!entry) {
      entry = { key, residentId, phone, name, latest, sent: 0, submitted: 0, failed: 0, replies: 0, lastSentAt: null, chargeSent: {}, periodSent: {} };
      conversations.set(key, entry);
    } else if (latest.time > entry.latest.time) {
      entry.latest = latest;
      entry.phone = phone;
    }
    return entry;
  }
  for (const item of outgoing) {
    const entry = getConversation(String(item._id.residentId), item.phone, '', item.latest);
    entry.sent += item.sent;
    entry.submitted += item.submitted;
    entry.failed += item.failed;
    if (item.lastSentAt && (!entry.lastSentAt || item.lastSentAt > entry.lastSentAt)) entry.lastSentAt = item.lastSentAt;
    for (const charge of item._id.chargeIds) {
      const key = String(charge);
      entry.chargeSent[key] = (entry.chargeSent[key] ?? 0) + item.sent;
    }
    for (const key of item._id.periodKeys) {
      entry.periodSent[key] = (entry.periodSent[key] ?? 0) + item.sent;
    }
  }
  for (const item of incoming) {
    const entry = getConversation(item._id.residentId ? String(item._id.residentId) : null, item.phone, item.name, item.latest);
    entry.replies += item.replies;
  }
  const residents = await Resident.find({ _id: { $in: [...conversations.values()].flatMap((entry) => entry.residentId ? [entry.residentId] : []) } }).select('fullName mobile').lean();
  for (const resident of residents) {
    const entry = conversations.get(String(resident._id));
    if (entry) { entry.name = resident.fullName; entry.phone = resident.mobile; }
  }
  return [...conversations.values()].sort((a, b) => b.latest.time.getTime() - a.latest.time.getTime());
}
