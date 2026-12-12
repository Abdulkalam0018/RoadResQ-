import { Router } from 'express';
import mongoose from 'mongoose';
import { verifyJWT } from '../middlewares/auth.middleware.js';
import { Billing } from '../models/billing.model.js';
import { GarageRequest } from '../models/garageRequest.model.js';
import { asyncHandler } from '../utils/AsyncHandler.js';
import { ApiError } from '../utils/ApiError.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { calculateQuote, razorpayRequest, verifySignature } from '../services/payment.service.js';
import { createDraftBill } from '../services/billing.service.js';

const router = Router();
const idCheck = (id) => { if (!mongoose.isValidObjectId(id)) throw new ApiError(400, 'Invalid billing identifier'); };
const send = (res, data, message) => res.status(200).json(new ApiResponse(200, data, message));

// Only a captured payment fetched directly from Razorpay can settle a bill.
export const settlePayment = async (bill, paymentId) => {
  if (!/^pay_[a-zA-Z0-9]+$/.test(paymentId || '')) throw new ApiError(400, 'Invalid payment identifier');
  if (bill.status === 'paid') {
    if (bill.razorpayPaymentId !== paymentId) throw new ApiError(409, 'Bill was already settled by another payment');
    return bill;
  }
  const payment = await razorpayRequest(`/payments/${paymentId}`);
  if (payment.order_id !== bill.razorpayOrderId || payment.amount !== bill.totalAmount || payment.currency !== 'INR' || payment.status !== 'captured') {
    throw new ApiError(409, 'Payment has not been captured for this bill');
  }
  const settled = await Billing.findOneAndUpdate({ _id: bill._id, status: 'approved', razorpayOrderId: payment.order_id },
    { $set: { status: 'paid', razorpayPaymentId: payment.id, paidAt: new Date() } }, { new: true });
  if (settled) return settled;
  const current = await Billing.findOne({ _id: bill._id, status: 'paid', razorpayPaymentId: payment.id });
  if (!current) throw new ApiError(409, 'Bill could not be settled');
  return current;
};

router.get('/mine', verifyJWT, asyncHandler(async (req, res) => {
  // Repair missing drafts for older requests or interrupted Kafka publication.
  const requests = await GarageRequest.find(req.user.userType === 'mechanic' ? { mechanic: req.user._id } : { requester: req.user._id })
    .sort({ createdAt: -1 }).select('_id requester mechanic garage').limit(100);
  const existing = await Billing.find({ request: { $in: requests.map((request) => request._id) } }).select('request');
  const existingIds = new Set(existing.map((bill) => bill.request.toString()));
  await Promise.all(requests.filter((request) => !existingIds.has(request._id.toString())).map((request) => createDraftBill({ requestId: request._id.toString(),
    requester: { id: request.requester.toString() }, mechanicId: request.mechanic.toString(), garageId: request.garage.toString() })));
  const bills = await Billing.find({ $or: [{ requester: req.user._id }, { mechanic: req.user._id }] }).sort({ createdAt: -1 });
  send(res, bills, 'Billing records retrieved');
}));

router.post('/:id/quote', verifyJWT, asyncHandler(async (req, res) => {
  idCheck(req.params.id);
  if (req.user.userType !== 'mechanic') throw new ApiError(403, 'Only the assigned mechanic can send a quote');
  const quote = calculateQuote(req.body.items);
  const bill = await Billing.findOne({ _id: req.params.id, mechanic: req.user._id });
  if (!bill) throw new ApiError(404, 'Billing record not found');
  const request = await GarageRequest.findOne({ _id: bill.request, mechanic: req.user._id, status: 'accepted' });
  if (!request) throw new ApiError(409, 'Accept the service request before sending a quote');
  const updated = await Billing.findOneAndUpdate({ _id: bill._id, status: { $in: ['draft', 'quoted'] } },
    { $set: { ...quote, status: 'quoted', quotedAt: new Date() } }, { new: true, runValidators: true });
  if (!updated) throw new ApiError(409, 'An approved or paid quote cannot be changed');
  send(res, updated, 'Quote sent to customer');
}));

router.post('/:id/approve', verifyJWT, asyncHandler(async (req, res) => {
  idCheck(req.params.id);
  if (!Number.isSafeInteger(req.body.totalAmount) || typeof req.body.quotedAt !== 'string' || !Number.isFinite(Date.parse(req.body.quotedAt))) {
    throw new ApiError(400, 'The quote amount and version are required');
  }
  // Match the exact amount and quote version the customer saw, preventing approval of a changed quote.
  const updated = await Billing.findOneAndUpdate({ _id: req.params.id, requester: req.user._id, status: 'quoted',
    totalAmount: req.body.totalAmount, quotedAt: req.body.quotedAt },
    { $set: { status: 'approved', approvedAt: new Date() } }, { new: true });
  if (!updated) throw new ApiError(409, 'Quote changed or is unavailable; refresh and review it again');
  send(res, updated, 'Quote approved');
}));

router.post('/:id/reconcile', verifyJWT, asyncHandler(async (req, res) => {
  idCheck(req.params.id);
  const bill = await Billing.findOne({ _id: req.params.id, requester: req.user._id, status: { $in: ['approved', 'paid'] } });
  if (!bill) throw new ApiError(404, 'Billing record not found');
  if (bill.status === 'paid') return send(res, bill, 'Payment already verified');
  if (!bill.razorpayOrderId) throw new ApiError(409, 'No payment has been started');
  const result = await razorpayRequest(`/orders/${bill.razorpayOrderId}/payments`);
  const captured = result.items?.find((payment) => payment.status === 'captured');
  if (!captured) throw new ApiError(409, 'No captured payment found yet');
  const updated = await settlePayment(bill, captured.id);
  send(res, updated, 'Payment verified');
}));

router.post('/:id/order', verifyJWT, asyncHandler(async (req, res) => {
  idCheck(req.params.id);
  if (!process.env.RAZORPAY_KEY_ID || !process.env.RAZORPAY_KEY_SECRET) throw new ApiError(503, 'Online payments are not configured yet');
  let bill = await Billing.findOne({ _id: req.params.id, requester: req.user._id, status: 'approved' });
  if (!bill) throw new ApiError(409, 'Approve the quote before paying');
  if (!bill.razorpayOrderId) {
    // The lock prevents concurrent checkout requests from creating multiple payable orders.
    const lock = new Date();
    bill = await Billing.findOneAndUpdate({ _id: bill._id, status: 'approved', razorpayOrderId: { $exists: false },
      $or: [{ orderCreationLock: { $exists: false } }, { orderCreationLock: { $lt: new Date(Date.now() - 60000) } }] },
      { $set: { orderCreationLock: lock } }, { new: true });
    if (!bill) throw new ApiError(409, 'Checkout is being prepared; please try again shortly');
    try {
      const order = await razorpayRequest('/orders', { method: 'POST', body: JSON.stringify({ amount: bill.totalAmount, currency: 'INR', receipt: bill._id.toString() }) });
      bill = await Billing.findOneAndUpdate({ _id: bill._id, orderCreationLock: lock, status: 'approved' },
        { $set: { razorpayOrderId: order.id }, $unset: { orderCreationLock: 1 } }, { new: true });
      if (!bill) throw new ApiError(409, 'Checkout could not be prepared; contact support');
    } catch (error) {
      await Billing.updateOne({ _id: bill?._id || req.params.id, orderCreationLock: lock }, { $unset: { orderCreationLock: 1 } });
      throw error;
    }
  }
  send(res, { orderId: bill.razorpayOrderId, amount: bill.totalAmount, currency: 'INR', keyId: process.env.RAZORPAY_KEY_ID }, 'Checkout ready');
}));

router.post('/:id/verify', verifyJWT, asyncHandler(async (req, res) => {
  idCheck(req.params.id);
  const bill = await Billing.findOne({ _id: req.params.id, requester: req.user._id, status: { $in: ['approved', 'paid'] } });
  if (!bill) throw new ApiError(404, 'Billing record not found');
  const { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: signature } = req.body;
  if (!bill.razorpayOrderId || orderId !== bill.razorpayOrderId || !verifySignature(`${bill.razorpayOrderId}|${paymentId}`, signature, process.env.RAZORPAY_KEY_SECRET)) {
    throw new ApiError(400, 'Payment signature verification failed');
  }
  const settled = await settlePayment(bill, paymentId);
  if (!settled) throw new ApiError(409, 'Bill could not be updated');
  send(res, settled, 'Payment verified');
}));

export const paymentWebhook = asyncHandler(async (req, res) => {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!secret) throw new ApiError(503, 'Payment webhook is not configured');
  if (!Buffer.isBuffer(req.body) || !verifySignature(req.body, req.get('x-razorpay-signature'), secret)) throw new ApiError(400, 'Invalid webhook signature');
  let event;
  try { event = JSON.parse(req.body.toString('utf8')); } catch (_) { throw new ApiError(400, 'Invalid webhook body'); }
  if (event.event === 'payment.captured') {
    const payment = event.payload?.payment?.entity;
    if (payment?.order_id && payment?.id) {
      const bill = await Billing.findOne({ razorpayOrderId: payment.order_id, status: { $in: ['approved', 'paid'] } });
      if (bill) await settlePayment(bill, payment.id);
    }
  }
  res.status(200).json({ received: true });
});

export default router;
