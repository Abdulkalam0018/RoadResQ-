import mongoose, { Schema } from 'mongoose';

const billingSchema = new Schema({
  request: { type: Schema.Types.ObjectId, ref: 'GarageRequest', required: true, unique: true },
  requester: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  mechanic: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  garage: { type: Schema.Types.ObjectId, required: true },
  status: { type: String, enum: ['draft'], default: 'draft', required: true },
}, { timestamps: true });

export const Billing = mongoose.model('Billing', billingSchema);
