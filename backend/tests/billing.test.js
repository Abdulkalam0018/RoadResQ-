import test from 'node:test';
import assert from 'node:assert/strict';
import { createDraftBill } from '../services/billing.service.js';
import billingRouter from '../routes/billing.routes.js';

const request = {
  requestId: '507f1f77bcf86cd799439011',
  mechanicId: '507f1f77bcf86cd799439012',
  garageId: '507f1f77bcf86cd799439013',
  requester: { id: '507f1f77bcf86cd799439014' },
};

test('redelivered events upsert the same draft without changing its fields', async () => {
  const records = new Map();
  const model = { findOneAndUpdate: async (filter, update, options) => {
    assert.equal(options.upsert, true);
    if (!records.has(filter.request)) records.set(filter.request, update.$setOnInsert);
    return records.get(filter.request);
  } };
  const first = await createDraftBill(request, model);
  const second = await createDraftBill({ ...request, mechanicId: '507f1f77bcf86cd799439015' }, model);
  assert.equal(records.size, 1);
  assert.deepEqual(second, first);
  assert.equal(first.status, 'draft');
  assert.equal(first.mechanic, request.mechanicId);
});

test('malformed events are rejected before writing', async () => {
  await assert.rejects(createDraftBill({ ...request, requestId: 'bad' }, {
    findOneAndUpdate: () => { throw new Error('unexpected write'); },
  }), /Invalid garage request billing event/);
});

test('billing records require authentication', async () => {
  const route = billingRouter.stack.find((layer) => layer.route?.path === '/mine').route;
  const error = await new Promise((resolve) => route.stack[0].handle(
    { cookies: {}, header: () => undefined }, {}, resolve,
  ));
  assert.equal(error.statusCode, 401);
});
