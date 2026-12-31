import User from '../models/User.js';
import Job from '../models/Job.js';
import Application from '../models/Application.js';
import Interview from '../models/Interview.js';
import Subscription from '../models/Subscription.js';
import Payment from '../models/Payment.js';
import PremiumFeatureUsage from '../models/PremiumFeatureUsage.js';
import { ALL_FEATURES, DEFAULT_PLANS } from '../config/subscription.js';
import { badRequest } from '../utils/apiError.js';
import { buildMeta } from '../utils/query.js';
import { expireStaleSubscriptions } from './subscription.service.js';

export const REPORT_RANGES = Object.freeze(['7d', '30d', 'all', 'custom']);
export const TRACKED_PREMIUM_FEATURES = Object.freeze([
  'ai_cv_review',
  'advanced_insights',
  'application_analytics',
  'hiring_analytics',
]);
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_MONTHLY_BUCKETS = 120;
const MAX_DAILY_BUCKETS = 400;
const CUSTOM_DAY_BUCKET_LIMIT = 62;
const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;
const ROLES = ['employer', 'seeker'];
const SUBSCRIPTION_STATUSES = ['active', 'expired', 'cancelled', 'pending', 'suspended', 'none'];

const RANGE_META = {
  '7d': { label: 'Last 7 Days', days: 7, granularity: 'day' },
  '30d': { label: 'Last 30 Days (1 Month)', days: 30, granularity: 'day' },
  all: { label: 'All Time', days: null, granularity: 'month' },
};

function formatUtcDay(value) {
  return new Date(value).toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function parseUtcDay(value, fieldName) {
  const raw = String(value ?? '').trim();
  if (!DATE_ONLY_RE.test(raw)) {
    throw badRequest(`${fieldName} is required in YYYY-MM-DD format`);
  }
  const [year, month, day] = raw.split('-').map(Number);
  const ts = Date.UTC(year, month - 1, day);
  const parsed = new Date(ts);
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    throw badRequest(`${fieldName} is not a valid calendar date`);
  }
  return { start: parsed, exclusiveEnd: new Date(ts + DAY_MS), input: raw };
}

function resolveCustomRange({ startDate, endDate } = {}) {
  if (!startDate || !endDate) {
    throw badRequest('Start date and end date are required for a custom date range');
  }
  const start = parseUtcDay(startDate, 'Start date');
  const end = parseUtcDay(endDate, 'End date');
  if (start.start.getTime() > end.start.getTime()) {
    throw badRequest('Start date cannot be after end date');
  }
  const dayCount = Math.round((end.exclusiveEnd.getTime() - start.start.getTime()) / DAY_MS);
  return {
    key: 'custom',
    label: `Custom: ${formatUtcDay(start.start)} - ${formatUtcDay(end.start)}`,
    granularity: dayCount <= CUSTOM_DAY_BUCKET_LIMIT ? 'day' : 'month',
    days: dayCount,
    startDate: start.start.toISOString(),
    // Exclusive upper bound: includes the entire end date in UTC.
    endDate: end.exclusiveEnd.toISOString(),
    endDateInclusive: new Date(end.exclusiveEnd.getTime() - 1).toISOString(),
    startDateInput: start.input,
    endDateInput: end.input,
    fileKey: `custom-${start.input}_to-${end.input}`,
    spansYears: start.start.getUTCFullYear() !== end.start.getUTCFullYear(),
  };
}

function isResolvedRange(value) {
  return Boolean(value && typeof value === 'object' && value.key && 'granularity' in value);
}

export function resolveReportRange(value = '30d', customInput = {}) {
  if (isResolvedRange(value)) return value;
  const hasCustomDates = Boolean(customInput?.startDate || customInput?.endDate);
  const key = String(value || '30d').toLowerCase();
  if (key === 'custom' || hasCustomDates) {
    return resolveCustomRange(customInput);
  }
  if (!REPORT_RANGES.includes(key)) {
    throw badRequest('Invalid date range');
  }
  const meta = RANGE_META[key];
  const endDate = new Date();
  const startDate =
    meta.days === null ? null : new Date(endDate.getTime() - meta.days * DAY_MS);
  return {
    key,
    label: meta.label,
    granularity: meta.granularity,
    days: meta.days,
    startDate: startDate ? startDate.toISOString() : null,
    endDate: endDate.toISOString(),
    endDateInclusive: endDate.toISOString(),
    startDateInput: startDate ? startDate.toISOString().slice(0, 10) : null,
    endDateInput: endDate.toISOString().slice(0, 10),
    fileKey: key,
    spansYears: startDate ? startDate.getUTCFullYear() !== endDate.getUTCFullYear() : false,
  };
}

function dateFilter(field, range) {
  if (!range.startDate) return {};
  return { [field]: { $gte: new Date(range.startDate), $lt: new Date(range.endDate) } };
}

function pct(part, total) {
  if (!total) return 0;
  return Math.round((part / total) * 1000) / 10;
}

function bucketFormat(range) {
  return range.granularity === 'day' ? '%Y-%m-%d' : '%Y-%m';
}

function bucketLabel(key, range) {
  if (range.granularity === 'day') {
    const [year, month, day] = key.split('-').map(Number);
    return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      ...(range.spansYears ? { year: 'numeric' } : {}),
      timeZone: 'UTC',
    });
  }
  const [year, month] = key.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString('en-US', {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function buildPeriodBucketKeys(range) {
  if (range.granularity === 'day') {
    const start = new Date(range.startDate);
    const first = Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate());
    const end = new Date(range.endDateInclusive || range.endDate);
    const last = Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate());
    const keys = [];
    for (let ts = first, guard = 0; ts <= last && guard < MAX_DAILY_BUCKETS; ts += DAY_MS, guard += 1) {
      keys.push(new Date(ts).toISOString().slice(0, 10));
    }
    return keys;
  }
  if (range.key === 'custom') {
    return buildMonthKeysBetween(new Date(range.startDate), new Date(range.endDateInclusive || range.endDate));
  }
  return buildAllTimeMonthKeys();
}

function buildMonthKeysBetween(startDate, endDate) {
  const first = Date.UTC(startDate.getUTCFullYear(), startDate.getUTCMonth(), 1);
  const last = Date.UTC(endDate.getUTCFullYear(), endDate.getUTCMonth(), 1);
  const keys = [];
  for (let cursor = first, guard = 0; cursor <= last && guard <= MAX_MONTHLY_BUCKETS; guard += 1) {
    const d = new Date(cursor);
    keys.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
    cursor = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
  }
  return keys;
}

async function earliestRecordDate() {
  const models = [User, Job, Application, Interview, Subscription, Payment, PremiumFeatureUsage];
  const results = await Promise.all(
    models.map((model) =>
      model.aggregate([{ $group: { _id: null, earliest: { $min: '$createdAt' } } }])
    )
  );
  const dates = results.map((rows) => rows[0]?.earliest).filter(Boolean);
  if (!dates.length) return new Date();
  return new Date(Math.min(...dates.map((d) => new Date(d).getTime())));
}

async function buildAllTimeMonthKeys() {
  const earliest = await earliestRecordDate();
  const now = new Date();
  const minMonth = Date.UTC(earliest.getUTCFullYear(), earliest.getUTCMonth(), 1);
  const nowMonth = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
  let first = minMonth;
  const monthMs = 31 * DAY_MS;
  if ((nowMonth - first) / monthMs > MAX_MONTHLY_BUCKETS) {
    first = nowMonth - MAX_MONTHLY_BUCKETS * monthMs;
  }
  const keys = [];
  for (let cursor = first, guard = 0; cursor <= nowMonth && guard <= MAX_MONTHLY_BUCKETS; guard += 1) {
    const d = new Date(cursor);
    keys.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
    cursor = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
  }
  return keys;
}

function toCountMap(rows, keyField = '_id') {
  return rows.reduce((acc, row) => {
    acc[String(row[keyField])] = Number(row.count || 0);
    return acc;
  }, {});
}

function fillTrend(keys, range, seriesMap, seriesNames) {
  return keys.map((key) => {
    const point = { key, label: bucketLabel(key, range) };
    for (const name of seriesNames) {
      point[name] = seriesMap[name]?.[key] || 0;
    }
    return point;
  });
}

async function groupCountByBucket(model, match, range) {
  const rows = await model.aggregate([
    { $match: match },
    {
      $group: {
        _id: { $dateToString: { format: bucketFormat(range), date: '$createdAt', timezone: 'UTC' } },
        count: { $sum: 1 },
      },
    },
  ]);
  return toCountMap(rows);
}

function subscriptionStatusCounts(rows) {
  const counts = { active: 0, expired: 0, cancelled: 0, pending: 0, suspended: 0 };
  for (const row of rows) {
    const status = String(row._id || 'unknown');
    if (status in counts) counts[status] = Number(row.count || 0);
  }
  return counts;
}

export async function getPlatformUsageReport(rangeValue = '30d') {
  const range = resolveReportRange(rangeValue);
  const match = dateFilter('createdAt', range);
  const bucketExpr = { $dateToString: { format: bucketFormat(range), date: '$createdAt', timezone: 'UTC' } };

  const [roleRows, userTrendRows, jobsPosted, applicationsByStatus, interviewsScheduled, interviewStageRows, jobsByCategory, keys, ...trendMaps] =
    await Promise.all([
      User.aggregate([{ $match: match }, { $group: { _id: '$role', count: { $sum: 1 } } }]),
      User.aggregate([
        { $match: match },
        { $group: { _id: { bucket: bucketExpr, role: '$role' }, count: { $sum: 1 } } },
      ]),
      Job.countDocuments(match),
      Application.aggregate([
        { $match: match },
        { $group: { _id: '$status', count: { $sum: 1 } } },
        { $project: { status: '$_id', count: 1, _id: 0 } },
        { $sort: { status: 1 } },
      ]),
      Interview.countDocuments(match),
      Application.aggregate([
        {
          $match: {
            ...match,
            $or: [{ status: 'Interview' }, { 'timeline.stage': 'Interview' }],
          },
        },
        { $group: { _id: null, count: { $sum: 1 } } },
      ]),
      Job.aggregate([
        { $match: match },
        { $group: { _id: '$category', count: { $sum: 1 } } },
        { $project: { category: '$_id', count: 1, _id: 0 } },
        { $sort: { count: -1 } },
      ]),
      buildPeriodBucketKeys(range),
      groupCountByBucket(Job, match, range),
      groupCountByBucket(Application, match, range),
      groupCountByBucket(Interview, match, range),
    ]);

  const [jobsByBucket, applicationsByBucket, interviewsByBucket] = trendMaps;
  const roleCounts = toCountMap(roleRows);
  const employers = roleCounts.employer || 0;
  const seekers = roleCounts.seeker || 0;
  const admins = roleCounts.admin || 0;
  const totalUsers = employers + seekers;
  const applicationsSubmitted = applicationsByStatus.reduce((sum, row) => sum + Number(row.count || 0), 0);
  const applicationsReachedInterview = Number(interviewStageRows[0]?.count || 0);
  const statusMap = toCountMap(applicationsByStatus, 'status');

  const userGrowthMap = { employers: {}, seekers: {} };
  for (const row of userTrendRows) {
    if (row._id.role === 'employer') userGrowthMap.employers[row._id.bucket] = Number(row.count || 0);
    if (row._id.role === 'seeker') userGrowthMap.seekers[row._id.bucket] = Number(row.count || 0);
  }

  const funnel = {
    submitted: applicationsSubmitted,
    shortlisted: applicationsSubmitted
      ? await Application.countDocuments({
          ...match,
          $or: [
            { status: { $in: ['Shortlisted', 'Interview', 'Hired'] } },
            { 'timeline.stage': 'Shortlisted' },
          ],
        })
      : 0,
    interview: applicationsReachedInterview,
    hired: statusMap.Hired || 0,
  };

  return {
    range,
    users: {
      total: totalUsers,
      employers,
      seekers,
      admins,
      employerPercentage: pct(employers, totalUsers),
      seekerPercentage: pct(seekers, totalUsers),
      growthTrend: fillTrend(keys, range, userGrowthMap, ['employers', 'seekers']),
    },
    distribution: {
      employers,
      seekers,
      employerPercentage: pct(employers, totalUsers),
      seekerPercentage: pct(seekers, totalUsers),
    },
    activity: {
      jobsPosted,
      applicationsSubmitted,
      interviewsScheduled,
      applicationsReachedInterview,
      interviewConversionRate: pct(applicationsReachedInterview, applicationsSubmitted),
      trend: fillTrend(keys, range, { jobs: jobsByBucket, applications: applicationsByBucket, interviews: interviewsByBucket }, [
        'jobs',
        'applications',
        'interviews',
      ]),
      employerActivity: fillTrend(keys, range, { count: jobsByBucket }, ['count']),
      seekerActivity: fillTrend(keys, range, { count: applicationsByBucket }, ['count']),
    },
    funnel,
    applicationsByStatus,
    jobsByCategory,
    notes: {
      activityDefinition:
        'Activity counts reflect recorded database records (jobs, applications, scheduled interviews). Login or session activity is not tracked.',
      interviewDefinition:
        'Interviews scheduled counts Interview records created in the period; applications reaching Interview stage counts distinct applications with Interview status or Interview timeline stage.',
    },
  };
}

const PAID_PAYMENT_MATCH = {
  status: 'paid',
  verifiedAt: { $ne: null },
  'planSnapshot.price': { $gt: 0 },
};

export async function getPremiumSubscriptionsReport(rangeValue = '30d', { expireStale = true } = {}) {
  const range = resolveReportRange(rangeValue);
  if (expireStale) await expireStaleSubscriptions();
  const now = new Date();
  const periodVerifiedMatch = {
    ...PAID_PAYMENT_MATCH,
    ...(range.startDate
      ? { verifiedAt: { $gte: new Date(range.startDate), $lt: new Date(range.endDate) } }
      : {}),
  };
  const periodSubCreatedMatch = dateFilter('createdAt', range);
  const bucketExpr = { $dateToString: { format: bucketFormat(range), date: '$verifiedAt', timezone: 'UTC' } };

  const [
    activeRoleRows,
    lifetimeCustomerRows,
    periodPaidAgg,
    lifetimePaidAgg,
    growthRows,
    lifetimeStatusRows,
    periodStatusRows,
    totalRegisteredUsers,
    totalEmployers,
    totalSeekers,
    expiredInPeriod,
    cancelledInPeriod,
    keys,
  ] = await Promise.all([
    Subscription.aggregate([
      { $match: { status: 'active', endDate: { $gt: now } } },
      { $lookup: { from: 'users', localField: 'user', foreignField: '_id', as: 'userDoc' } },
      { $unwind: '$userDoc' },
      {
        $group: {
          _id: { $cond: [{ $in: ['$userDoc.role', ['employer', 'seeker']] }, '$userDoc.role', '$userRole'] },
          users: { $addToSet: '$user' },
        },
      },
      { $project: { count: { $size: '$users' } } },
    ]),
    Payment.aggregate([
      { $match: PAID_PAYMENT_MATCH },
      { $lookup: { from: 'users', localField: 'user', foreignField: '_id', as: 'userDoc' } },
      { $unwind: '$userDoc' },
      { $group: { _id: '$userDoc.role', users: { $addToSet: '$user' } } },
      { $project: { count: { $size: '$users' } } },
    ]),
    Payment.aggregate([
      { $match: periodVerifiedMatch },
      { $group: { _id: null, purchases: { $sum: 1 }, revenue: { $sum: '$amount' } } },
    ]),
    Payment.aggregate([
      { $match: PAID_PAYMENT_MATCH },
      { $group: { _id: null, purchases: { $sum: 1 }, revenue: { $sum: '$amount' } } },
    ]),
    Payment.aggregate([
      { $match: periodVerifiedMatch },
      {
        $group: {
          _id: bucketExpr,
          purchases: { $sum: 1 },
          revenueBdt: { $sum: '$amount' },
          customers: { $addToSet: '$user' },
        },
      },
      { $project: { purchases: 1, revenueBdt: 1, uniqueCustomers: { $size: '$customers' } } },
    ]),
    Subscription.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
    Subscription.aggregate([
      { $match: periodSubCreatedMatch },
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]),
    User.countDocuments({ role: { $in: ['employer', 'seeker'] } }),
    User.countDocuments({ role: 'employer' }),
    User.countDocuments({ role: 'seeker' }),
    range.startDate
      ? Subscription.countDocuments({
          status: 'expired',
          endDate: { $gte: new Date(range.startDate), $lt: new Date(range.endDate) },
        })
      : Subscription.countDocuments({ status: 'expired' }),
    range.startDate
      ? Subscription.countDocuments({
          status: 'cancelled',
          cancelledAt: { $gte: new Date(range.startDate), $lt: new Date(range.endDate) },
        })
      : Subscription.countDocuments({ status: 'cancelled' }),
    buildPeriodBucketKeys(range),
  ]);

  const activeCounts = toCountMap(activeRoleRows);
  const lifetimeCustomerCounts = toCountMap(lifetimeCustomerRows);
  const activeEmployers = activeCounts.employer || 0;
  const activeSeekers = activeCounts.seeker || 0;
  const activeTotal = activeEmployers + activeSeekers;
  const lifetimeUniqueEmployers = lifetimeCustomerCounts.employer || 0;
  const lifetimeUniqueSeekers = lifetimeCustomerCounts.seeker || 0;

  const growthByBucket = growthRows.reduce((acc, row) => {
    acc[String(row._id)] = {
      purchases: Number(row.purchases || 0),
      revenueBdt: Number(row.revenueBdt || 0),
      uniqueCustomers: Number(row.uniqueCustomers || 0),
    };
    return acc;
  }, {});

  const growthTrend = keys.map((key) => ({
    key,
    label: bucketLabel(key, range),
    purchases: growthByBucket[key]?.purchases || 0,
    revenueBdt: growthByBucket[key]?.revenueBdt || 0,
    uniqueCustomers: growthByBucket[key]?.uniqueCustomers || 0,
  }));

  const lifetimeStatusCounts = subscriptionStatusCounts(lifetimeStatusRows);

  return {
    range,
    current: {
      activeEmployers,
      activeSeekers,
      activeTotal,
      employerSharePercentage: pct(activeEmployers, activeTotal),
      seekerSharePercentage: pct(activeSeekers, activeTotal),
      premiumPenetrationPercentage: pct(activeTotal, totalRegisteredUsers),
      employerPenetrationPercentage: pct(activeEmployers, totalEmployers),
      seekerPenetrationPercentage: pct(activeSeekers, totalSeekers),
      totalRegisteredUsers,
      totalEmployers,
      totalSeekers,
    },
    distribution: {
      employers: activeEmployers,
      seekers: activeSeekers,
      employerPercentage: pct(activeEmployers, activeTotal),
      seekerPercentage: pct(activeSeekers, activeTotal),
    },
    lifetime: {
      uniqueEmployers: lifetimeUniqueEmployers,
      uniqueSeekers: lifetimeUniqueSeekers,
      uniqueTotal: lifetimeUniqueEmployers + lifetimeUniqueSeekers,
      successfulPurchases: Number(lifetimePaidAgg[0]?.purchases || 0),
      revenueBdt: Number(lifetimePaidAgg[0]?.revenue || 0),
      statusCounts: lifetimeStatusCounts,
      expiredSubscriptions: lifetimeStatusCounts.expired,
      cancelledSubscriptions: lifetimeStatusCounts.cancelled,
    },
    period: {
      successfulPurchases: Number(periodPaidAgg[0]?.purchases || 0),
      revenueBdt: Number(periodPaidAgg[0]?.revenue || 0),
      expiredSubscriptions: expiredInPeriod,
      cancelledSubscriptions: cancelledInPeriod,
      statusCounts: subscriptionStatusCounts(periodStatusRows),
      growthTrend,
    },
    notes: {
      activeDefinition: 'Subscriptions with status "active" and endDate in the future, after automatic expiry of stale records.',
      lifetimeDefinition: 'Unique users with at least one server-verified paid (status "paid" with verifiedAt) SSLCommerz payment.',
      dateFilterDefinition: 'Purchases and revenue are filtered by payment verification time; subscription status counts reflect records created in the selected period.',
    },
  };
}

export const FEATURE_LABELS = DEFAULT_PLANS.reduce((acc, plan) => {
  for (const detail of plan.featureDetails || []) acc[detail.key] = detail.label;
  return acc;
}, {});

function featureLabel(key) {
  return FEATURE_LABELS[key] || String(key || '').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function parseUsageFilters(query = {}) {
  const role = String(query.role || '').trim().toLowerCase();
  if (role && !ROLES.includes(role)) throw badRequest('Invalid role filter');
  const feature = String(query.feature || '').trim();
  if (feature && !ALL_FEATURES.includes(feature)) throw badRequest('Invalid feature filter');
  const subscriptionStatus = String(query.subscriptionStatus || query.status || '').trim().toLowerCase();
  if (subscriptionStatus && !SUBSCRIPTION_STATUSES.includes(subscriptionStatus)) {
    throw badRequest('Invalid subscription status filter');
  }
  const search = String(query.search || '').trim().slice(0, 100);
  const sortByRaw = String(query.sortBy || 'lastUsedAt').trim().toLowerCase();
  if (!['usagecount', 'lastusedat'].includes(sortByRaw)) throw badRequest('Invalid sort field');
  const sortOrder = String(query.sortOrder || 'desc').trim().toLowerCase();
  if (!['asc', 'desc'].includes(sortOrder)) throw badRequest('Invalid sort order');
  return {
    role,
    feature,
    subscriptionStatus,
    search,
    sortBy: sortByRaw === 'usagecount' ? 'usageCount' : 'lastUsedAt',
    sortOrder,
  };
}

export function usageFilterQuery(filters = {}) {
  return Object.fromEntries(
    Object.entries({
      role: filters.role,
      feature: filters.feature,
      subscriptionStatus: filters.subscriptionStatus,
      search: filters.search,
    }).filter(([, value]) => value !== '' && value !== null && value !== undefined)
  );
}

function usageEnrichmentStages(filters) {
  const now = new Date();
  const stages = [
    { $lookup: { from: 'users', localField: 'user', foreignField: '_id', as: 'userDoc' } },
    { $unwind: { path: '$userDoc', preserveNullAndEmptyArrays: true } },
    {
      $lookup: {
        from: 'subscriptions',
        let: { uid: '$user' },
        pipeline: [
          { $match: { $expr: { $eq: ['$user', '$$uid'] } } },
          { $sort: { createdAt: -1 } },
          { $limit: 10 },
          { $lookup: { from: 'subscriptionplans', localField: 'plan', foreignField: '_id', as: 'planDoc' } },
          { $unwind: { path: '$planDoc', preserveNullAndEmptyArrays: true } },
        ],
        as: 'subscriptions',
      },
    },
    {
      $addFields: {
        activeSub: {
          $arrayElemAt: [
            {
              $filter: {
                input: '$subscriptions',
                as: 's',
                cond: { $and: [{ $eq: ['$$s.status', 'active'] }, { $gt: ['$$s.endDate', now] }] },
              },
            },
            0,
          ],
        },
      },
    },
    { $addFields: { effectiveSub: { $ifNull: ['$activeSub', { $arrayElemAt: ['$subscriptions', 0] }] } } },
    {
      $addFields: {
        subscriptionStatus: { $ifNull: ['$effectiveSub.status', 'none'] },
        userRole: { $ifNull: ['$userDoc.role', '$userRole'] },
        userName: { $ifNull: ['$userDoc.name', ''] },
        userEmail: { $ifNull: ['$userDoc.email', ''] },
        planName: { $ifNull: ['$effectiveSub.planSnapshot.name', '$effectiveSub.planDoc.name'] },
        planSlug: { $ifNull: ['$effectiveSub.planSnapshot.slug', '$effectiveSub.planDoc.slug'] },
      },
    },
    {
      $addFields: {
        premiumPlan: {
          $cond: [
            { $and: [{ $ne: ['$planName', null] }, { $ne: ['$planName', ''] }] },
            '$planName',
            {
              $cond: [
                { $and: [{ $ne: ['$planSlug', null] }, { $ne: ['$planSlug', ''] }] },
                '$planSlug',
                'Free',
              ],
            },
          ],
        },
      },
    },
  ];

  const postMatch = {};
  if (filters.subscriptionStatus) postMatch.subscriptionStatus = filters.subscriptionStatus;
  if (filters.search) {
    const pattern = escapeRegex(filters.search);
    postMatch.$or = [
      { userName: { $regex: pattern, $options: 'i' } },
      { userEmail: { $regex: pattern, $options: 'i' } },
    ];
  }
  if (Object.keys(postMatch).length) stages.push({ $match: postMatch });
  return stages;
}

export async function getPremiumFeatureUsageAnalytics(rangeValue = '30d', rawFilters = {}, { exportMode = false } = {}) {
  const range = resolveReportRange(rangeValue);
  const filters = parseUsageFilters(rawFilters);
  const usageMatch = {
    ...dateFilter('createdAt', range),
    ...(filters.role ? { userRole: filters.role } : {}),
    ...(filters.feature ? { featureKey: filters.feature } : {}),
  };
  const bucketExpr = { $dateToString: { format: bucketFormat(range), date: '$createdAt', timezone: 'UTC' } };

  const [facet] = await PremiumFeatureUsage.aggregate([
    { $match: usageMatch },
    ...usageEnrichmentStages(filters),
    {
      $facet: {
        byUserFeature: [
          {
            $group: {
              _id: { user: '$user', featureKey: '$featureKey' },
              userName: { $first: '$userName' },
              userEmail: { $first: '$userEmail' },
              userRole: { $first: '$userRole' },
              premiumPlan: { $first: '$premiumPlan' },
              subscriptionStatus: { $first: '$subscriptionStatus' },
              totalUsageCount: { $sum: 1 },
              firstUsedAt: { $min: '$createdAt' },
              lastUsedAt: { $max: '$createdAt' },
            },
          },
        ],
        byRole: [
          { $group: { _id: '$userRole', events: { $sum: 1 }, users: { $addToSet: '$user' } } },
          { $project: { events: 1, uniqueUsers: { $size: '$users' } } },
        ],
        byFeature: [
          { $group: { _id: '$featureKey', events: { $sum: 1 }, users: { $addToSet: '$user' } } },
          { $project: { events: 1, uniqueUsers: { $size: '$users' } } },
        ],
        byFeatureRole: [
          {
            $group: {
              _id: { featureKey: '$featureKey', userRole: '$userRole' },
              events: { $sum: 1 },
              users: { $addToSet: '$user' },
            },
          },
          { $project: { events: 1, uniqueUsers: { $size: '$users' } } },
        ],
        overallTrend: [
          {
            $group: {
              _id: bucketExpr,
              count: { $sum: 1 },
              employers: { $sum: { $cond: [{ $eq: ['$userRole', 'employer'] }, 1, 0] } },
              seekers: { $sum: { $cond: [{ $eq: ['$userRole', 'seeker'] }, 1, 0] } },
            },
          },
        ],
        featureTrend: [
          {
            $group: {
              _id: { key: bucketExpr, featureKey: '$featureKey' },
              count: { $sum: 1 },
              users: { $addToSet: '$user' },
            },
          },
          { $project: { count: 1, uniqueUsers: { $size: '$users' } } },
        ],
      },
    },
  ]);

  const byRoleMap = new Map((facet?.byRole || []).map((row) => [row._id, row]));
  const byFeatureMap = new Map((facet?.byFeature || []).map((row) => [row._id, row]));
  const byFeatureRoleMap = new Map(
    (facet?.byFeatureRole || []).map((row) => [`${row._id.featureKey}|${row._id.userRole}`, row])
  );
  const overallTrendMap = toCountMap(facet?.overallTrend || []);
  const featureTrendMap = (facet?.featureTrend || []).reduce((acc, row) => {
    acc[`${row._id.featureKey}|${row._id.key}`] = {
      count: Number(row.count || 0),
      uniqueUsers: Number(row.uniqueUsers || 0),
    };
    return acc;
  }, {});

  const keys = await buildPeriodBucketKeys(range);
  const employerStats = byRoleMap.get('employer') || { events: 0, uniqueUsers: 0 };
  const seekerStats = byRoleMap.get('seeker') || { events: 0, uniqueUsers: 0 };
  const totalEvents = Number(employerStats.events || 0) + Number(seekerStats.events || 0);

  const featureBreakdown = [...byFeatureMap.entries()]
    .sort((a, b) => b[1].events - a[1].events || a[0].localeCompare(b[0]))
    .map(([featureKey, stats]) => ({
      featureKey,
      featureName: featureLabel(featureKey),
      totalUsage: Number(stats.events || 0),
      uniqueUsers: Number(stats.uniqueUsers || 0),
      employerUsage: Number(byFeatureRoleMap.get(`${featureKey}|employer`)?.events || 0),
      seekerUsage: Number(byFeatureRoleMap.get(`${featureKey}|seeker`)?.events || 0),
      trend: keys.map((key) => ({
        key,
        label: bucketLabel(key, range),
        count: featureTrendMap[`${featureKey}|${key}`]?.count || 0,
        uniqueUsers: featureTrendMap[`${featureKey}|${key}`]?.uniqueUsers || 0,
      })),
    }));

  const usageTrend = fillTrend(
    keys,
    range,
    {
      count: overallTrendMap,
      employers: (facet?.overallTrend || []).reduce((acc, row) => {
        acc[String(row._id)] = Number(row.employers || 0);
        return acc;
      }, {}),
      seekers: (facet?.overallTrend || []).reduce((acc, row) => {
        acc[String(row._id)] = Number(row.seekers || 0);
        return acc;
      }, {}),
    },
    ['count', 'employers', 'seekers']
  );

  let rows = (facet?.byUserFeature || []).map((row) => ({
    user: row._id.user,
    userName: row.userName || 'Unknown User',
    userEmail: row.userEmail || '',
    userRole: row.userRole,
    userRoleLabel: row.userRole === 'employer' ? 'Employer' : 'Seeker',
    premiumPlan: row.premiumPlan,
    featureKey: row._id.featureKey,
    featureName: featureLabel(row._id.featureKey),
    totalUsageCount: Number(row.totalUsageCount || 0),
    firstUsedAt: row.firstUsedAt ? new Date(row.firstUsedAt).toISOString() : null,
    lastUsedAt: row.lastUsedAt ? new Date(row.lastUsedAt).toISOString() : null,
    subscriptionStatus: row.subscriptionStatus,
  }));

  const direction = filters.sortOrder === 'asc' ? 1 : -1;
  rows.sort((a, b) => {
    if (filters.sortBy === 'usageCount') {
      return (a.totalUsageCount - b.totalUsageCount) * direction ||
        String(b.lastUsedAt || '').localeCompare(String(a.lastUsedAt || ''));
    }
    return String(a.lastUsedAt || '').localeCompare(String(b.lastUsedAt || '')) * direction;
  });

  const page = Math.max(parseInt(rawFilters.page, 10) || 1, 1);
  const limit = exportMode
    ? Math.min(Math.max(parseInt(rawFilters.limit, 10) || 5000, 1), 5000)
    : Math.min(Math.max(parseInt(rawFilters.limit, 10) || 10, 1), 100);
  const skip = (page - 1) * limit;
  const items = rows.slice(skip, skip + limit);

  return {
    range,
    filters,
    summary: {
      totalEvents,
      uniqueUsers: Number(employerStats.uniqueUsers || 0) + Number(seekerStats.uniqueUsers || 0),
      employerUsageCount: Number(employerStats.events || 0),
      seekerUsageCount: Number(seekerStats.events || 0),
      featuresUsed: featureBreakdown.length,
      userFeatureRows: rows.length,
    },
    usageTrend,
    featureBreakdown,
    userWiseUsage: items,
    pagination: buildMeta(rows.length, page, limit),
    notes: {
      historicalData:
        'Premium feature usage tracking was introduced with this enhancement. No historical usage events exist before tracking was enabled.',
      sources:
        'Events are recorded only from real premium feature entry points (gated analytics routes and successful credit-backed AI operations). Credit allocations, refunds, expiries and purchases are never counted.',
      dedupe:
        'Repeated middleware execution or retries within the same UTC hour, or sharing the same credit operation reference, are recorded once.',
      untrackedFeatures:
        'Features with no active enforcement or execution point in the current app cannot have historical usage events.',
      trackedFeatures: [...TRACKED_PREMIUM_FEATURES],
    },
  };
}

export async function getAdminReportBundle(rangeValue = '30d', customInput = {}, filters = {}, { exportMode = false } = {}) {
  const range = resolveReportRange(rangeValue, customInput);
  await expireStaleSubscriptions();
  const [platformUsage, premiumSubscriptions, premiumFeatureUsage] = await Promise.all([
    getPlatformUsageReport(range),
    getPremiumSubscriptionsReport(range, { expireStale: false }),
    getPremiumFeatureUsageAnalytics(range, filters, { exportMode }),
  ]);
  return {
    range,
    filters: usageFilterQuery(parseUsageFilters(filters)),
    platformUsage,
    premiumSubscriptions,
    premiumFeatureUsage,
    generatedAt: new Date().toISOString(),
  };
}
