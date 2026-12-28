import User from '../models/User.js';
import Company from '../models/Company.js';
import Job from '../models/Job.js';
import Application from '../models/Application.js';
import Interview from '../models/Interview.js';
import Notification from '../models/Notification.js';
import SavedJob from '../models/SavedJob.js';
import ContactMessage from '../models/ContactMessage.js';
import SubscriptionPlan from '../models/SubscriptionPlan.js';
import Subscription from '../models/Subscription.js';
import Payment from '../models/Payment.js';
import CreditTransaction from '../models/CreditTransaction.js';
import AuditLog from '../models/AuditLog.js';

/** All Mongoose models whose collections and indexes are managed by setup/migration scripts. */
export const ALL_MODELS = [
  User,
  Company,
  Job,
  Application,
  Interview,
  Notification,
  SavedJob,
  ContactMessage,
  SubscriptionPlan,
  Subscription,
  Payment,
  CreditTransaction,
  AuditLog,
];
