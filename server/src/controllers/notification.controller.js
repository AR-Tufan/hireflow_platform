import Notification from '../models/Notification.js';
import { notFound } from '../utils/apiError.js';
import { sendSuccess } from '../utils/response.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { getPagination, buildMeta, parseBoolean } from '../utils/query.js';

export const listNotifications = asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPagination(req.query);
  const filter = { user: req.user._id };
  const isRead = parseBoolean(req.query.isRead, 'isRead');
  if (isRead !== undefined) filter.isRead = isRead;

  const [notifications, total, unreadCount] = await Promise.all([
    Notification.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
    Notification.countDocuments(filter),
    Notification.countDocuments({ user: req.user._id, isRead: false }),
  ]);

  return sendSuccess(res, notifications, 'Notifications retrieved', 200, {
    ...buildMeta(total, page, limit),
    unreadCount,
  });
});

async function findOwnedNotification(req) {
  const notification = await Notification.findById(req.params.id);
  if (!notification) throw notFound('Notification not found');
  if (String(notification.user) !== String(req.user._id)) {
    throw notFound('Notification not found');
  }
  return notification;
}

export const markAsRead = asyncHandler(async (req, res) => {
  const notification = await findOwnedNotification(req);
  notification.isRead = true;
  await notification.save();
  return sendSuccess(res, notification, 'Notification marked as read');
});

export const markAllAsRead = asyncHandler(async (req, res) => {
  await Notification.updateMany({ user: req.user._id, isRead: false }, { $set: { isRead: true } });
  return sendSuccess(res, null, 'All notifications marked as read');
});

export const deleteNotification = asyncHandler(async (req, res) => {
  const notification = await findOwnedNotification(req);
  await notification.deleteOne();
  return sendSuccess(res, null, 'Notification deleted');
});
