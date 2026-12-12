import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { calculateQuote, verifySignature } from '../services/payment.service.js';
import { settlePayment } from '../routes/billing.routes.js';
import { Billing } from '../models/billing.model.js';

test('quote totals are calculated in integer paise on the server', () => {
  const quote = calculateQuote([{ description: ' Tyre ', quantity: 2, unitAmount: 12550 }, { description: 'Labour', quantity: 1, unitAmount: 5000 }]);
  assert.equal(quote.totalAmount, 30100);
  assert.equal(quote.items[0].lineAmount, 25100);
  assert.equal(quote.items[0].description, 'Tyre');
});

test('quote rejects invalid numbers, empty descriptions and excessive totals', () => {
  for (const items of [[], [{ description: '', quantity: 1, unitAmount: 100 }], [{ description: 'x', quantity: 1.1, unitAmount: 1 }], [{ description: 'x', quantity: 2, unitAmount: 100000000 }], [{ description: 'x', quantity: 1, unitAmount: -1 }]]) {
    assert.throws(() => calculateQuote(items));
  }
});

test('payment signatures bind the stored order and payment IDs', () => {
  const signature = crypto.createHmac('sha256', 'secret').update('order_abc|pay_abc').digest('hex');
  assert.equal(verifySignature('order_abc|pay_abc', signature, 'secret'), true);
  assert.equal(verifySignature('order_other|pay_abc', signature, 'secret'), false);
  assert.equal(verifySignature('order_abc|pay_abc', 'invalid', 'secret'), false);
});

test('settlement checks provider status, amount and order before updating', async (t) => {
  const originalFetch = global.fetch;
  const originalUpdate = Billing.findOneAndUpdate;
  const oldKey = process.env.RAZORPAY_KEY_ID;
  const oldSecret = process.env.RAZORPAY_KEY_SECRET;
  t.after(() => { global.fetch = originalFetch; Billing.findOneAndUpdate = originalUpdate; if (oldKey === undefined) delete process.env.RAZORPAY_KEY_ID; else process.env.RAZORPAY_KEY_ID = oldKey; if (oldSecret === undefined) delete process.env.RAZORPAY_KEY_SECRET; else process.env.RAZORPAY_KEY_SECRET = oldSecret; });
  process.env.RAZORPAY_KEY_ID = 'test'; process.env.RAZORPAY_KEY_SECRET = 'test';
  const bill = { _id: 'bill', razorpayOrderId: 'order_abc', totalAmount: 1000 };
  let saved = false;
  Billing.findOneAndUpdate = async () => { saved = true; return { status: 'paid' }; };
  let payment = { id: 'pay_abc', order_id: 'order_abc', amount: 1000, currency: 'INR', status: 'authorized' };
  global.fetch = async () => ({ ok: true, json: async () => payment });
  await assert.rejects(settlePayment(bill, 'pay_abc'), /not been captured/);
  assert.equal(saved, false);
  payment = { ...payment, status: 'captured', amount: 999 };
  await assert.rejects(settlePayment(bill, 'pay_abc'), /not been captured/);
  assert.equal(saved, false);
  payment = { ...payment, amount: 1000 };
  assert.equal((await settlePayment(bill, 'pay_abc')).status, 'paid');
  assert.equal(saved, true);
});
