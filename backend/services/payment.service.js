import crypto from 'crypto';
import { ApiError } from '../utils/ApiError.js';

export const calculateQuote = (items) => {
  if (!Array.isArray(items) || !items.length || items.length > 20) throw new ApiError(400, 'Provide between 1 and 20 items');
  let totalAmount = 0;
  const lines = items.map((item) => {
    const { description, quantity, unitAmount } = item || {};
    if (typeof description !== 'string' || !description.trim() || description.trim().length > 120 ||
        !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 1000 ||
        !Number.isSafeInteger(unitAmount) || unitAmount < 1 || unitAmount > 100000000) {
      throw new ApiError(400, 'Each item needs a description, whole quantity and valid unit price in paise');
    }
    const lineAmount = quantity * unitAmount;
    totalAmount += lineAmount;
    if (!Number.isSafeInteger(totalAmount) || totalAmount > 100000000) throw new ApiError(400, 'Quote total exceeds the allowed limit');
    return { description: description.trim(), quantity, unitAmount, lineAmount };
  });
  if (totalAmount < 100) throw new ApiError(400, 'Quote total must be at least ₹1');
  return { items: lines, totalAmount };
};

export const verifySignature = (payload, signature, secret) => {
  if (!secret || typeof signature !== 'string' || !/^[a-f0-9]{64}$/i.test(signature)) return false;
  const expected = crypto.createHmac('sha256', secret).update(payload).digest();
  const actual = Buffer.from(signature, 'hex');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
};

export const razorpayRequest = async (path, options = {}) => {
  const { RAZORPAY_KEY_ID: key, RAZORPAY_KEY_SECRET: secret } = process.env;
  if (!key || !secret) throw new ApiError(503, 'Online payments are not configured yet');
  let response;
  try {
    response = await fetch(`https://api.razorpay.com/v1${path}`, {
      ...options,
      headers: { Authorization: `Basic ${Buffer.from(`${key}:${secret}`).toString('base64')}`, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(15000),
    });
  } catch (_) {
    throw new ApiError(502, 'Payment provider is unavailable; please try again');
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new ApiError(502, 'Payment provider request failed; please try again');
  return body;
};
