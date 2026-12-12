import mongoose from 'mongoose';
import { Billing } from '../models/billing.model.js';

// An upsert and unique request index make Kafka redelivery safe.
export const createDraftBill = async (data, model = Billing) => {
  const { requestId, mechanicId, garageId, requester } = data || {};
  if (![requestId, mechanicId, garageId, requester?.id].every(mongoose.isValidObjectId)) {
    throw new Error('Invalid garage request billing event');
  }
  try {
    return await model.findOneAndUpdate(
      { request: requestId },
      { $setOnInsert: { request: requestId, requester: requester.id, mechanic: mechanicId, garage: garageId, status: 'draft' } },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
  } catch (error) {
    if (error.code === 11000) return model.findOne({ request: requestId });
    throw error;
  }
};
