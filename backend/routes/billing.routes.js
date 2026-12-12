import { Router } from 'express';
import { verifyJWT } from '../middlewares/auth.middleware.js';
import { Billing } from '../models/billing.model.js';
import { asyncHandler } from '../utils/AsyncHandler.js';
import { ApiResponse } from '../utils/ApiResponse.js';

const router = Router();

router.get('/mine', verifyJWT, asyncHandler(async (req, res) => {
  const bills = await Billing.find({ $or: [{ requester: req.user._id }, { mechanic: req.user._id }] })
    .sort({ createdAt: -1 });
  res.status(200).json(new ApiResponse(200, bills, 'Billing records retrieved'));
}));

export default router;
