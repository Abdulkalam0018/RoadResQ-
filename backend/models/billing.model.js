import mongoose, { Schema } from 'mongoose';

const lineSchema = new Schema({
  description: { type: String, required: true, maxlength: 120 },
  quantity: { type: Number, required: true, min: 1, max: 1000 },
  unitAmount: { type: Number, required: true, min: 1 }, // paise
  lineAmount: { type: Number, required: true, min: 1 },
}, { _id: false });

const billingSchema = new Schema({
  request: { type: Schema.Types.ObjectId, ref: 'GarageRequest', required: true, unique: true },
  requester: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  mechanic: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  garage: { type: Schema.Types.ObjectId, required: true },
  status: { type: String, enum: ['draft', 'quoted', 'approved', 'paid'], default: 'draft', required: true },
  items: { type: [lineSchema], default: [] },
  totalAmount: { type: Number, min: 1 }, // paise, INR only
  currency: { type: String, default: 'INR' },
  quotedAt: Date,
  approvedAt: Date,
  paidAt: Date,
  razorpayOrderId: { type: String, index: true },
  razorpayPaymentId: String,
  orderCreationLock: Date,
}, { timestamps: true });

export const Billing = mongoose.model('Billing', billingSchema);
