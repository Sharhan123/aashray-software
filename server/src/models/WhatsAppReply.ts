import { Schema, model } from 'mongoose';

const schema = new Schema({
  _id: { type: String, required: true },
  residentId: { type: Schema.Types.ObjectId, ref: 'Resident', default: null, index: true },
  sender: { type: String, required: true },
  senderName: { type: String, default: '' },
  kind: { type: String, required: true },
  message: { type: String, required: true },
  receivedAt: { type: Date, required: true, index: true },
}, { versionKey: false });

export const WhatsAppReply = model('WhatsAppReply', schema);
