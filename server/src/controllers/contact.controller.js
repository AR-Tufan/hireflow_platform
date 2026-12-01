import ContactMessage from '../models/ContactMessage.js';
import { notFound } from '../utils/apiError.js';
import { sendSuccess } from '../utils/response.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { getPagination, buildMeta } from '../utils/query.js';

export const sendContactMessage = asyncHandler(async (req, res) => {
  const message = await ContactMessage.create({
    name: req.body.name,
    email: req.body.email,
    subject: req.body.subject || 'General inquiry',
    message: req.body.message,
  });
  return sendSuccess(res, message, 'Message sent successfully. We will get back to you.', 201);
});

export const listContactMessages = asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPagination(req.query);
  const filter = req.query.status ? { status: req.query.status } : {};
  const [messages, total] = await Promise.all([
    ContactMessage.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
    ContactMessage.countDocuments(filter),
  ]);
  return sendSuccess(res, messages, 'Contact messages retrieved', 200, buildMeta(total, page, limit));
});

export const updateContactMessage = asyncHandler(async (req, res) => {
  const message = await ContactMessage.findByIdAndUpdate(
    req.params.id,
    { $set: { status: req.body.status || 'Read' } },
    { new: true, runValidators: true }
  );
  if (!message) throw notFound('Contact message not found');
  return sendSuccess(res, message, 'Message status updated');
});
