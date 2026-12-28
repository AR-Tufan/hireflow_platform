/**
 * Server-side subscription configuration.
 *
 * Plan prices and entitlement limits live in MongoDB (SubscriptionPlan), not in
 * source code. This file defines:
 *  - stable entitlement/feature keys used by access-control middleware,
 *  - default plan definitions used only to seed an empty database,
 *  - server-side AI credit costs (never accepted from client requests),
 *  - billing-period helpers shared by subscription and credit services.
 */

export const SUBSCRIPTION_STATUSES = ['pending', 'active', 'expired', 'cancelled', 'suspended'];
export const PAYMENT_PROVIDERS = ['sslcommerz', 'bkash', 'nagad', 'manual'];
export const PAYMENT_STATUSES = ['pending', 'paid', 'failed', 'cancelled', 'refunded'];
export const CREDIT_TRANSACTION_TYPES = ['credit', 'debit', 'refund', 'expiry'];
export const BILLING_CYCLES = ['monthly'];
export const VALID_CURRENCIES = ['BDT'];

export const EMPLOYER_FEATURES = [
  'basic_job_posting',
  'basic_candidate_ranking',
  'standard_application_management',
  'limited_ai_features',
  'advanced_insights',
  'interview_questions',
  'candidate_comparison',
  'bulk_cv_analysis',
  'hiring_analytics',
  'advanced_reporting',
  'multiple_recruiters',
  'priority_support',
];

export const SEEKER_FEATURES = [
  'basic_profile',
  'job_applications',
  'basic_job_matching',
  'limited_ai_cv_review',
  'ai_cv_review',
  'ai_cv_improvement',
  'advanced_job_matching',
  'interview_preparation',
  'application_analytics',
];

export const ALL_FEATURES = [...new Set([...EMPLOYER_FEATURES, ...SEEKER_FEATURES])];

export const ROLE_FEATURES = {
  employer: EMPLOYER_FEATURES,
  seeker: SEEKER_FEATURES,
  admin: ALL_FEATURES,
};

// Baseline free entitlements always available even before plans are seeded.
// Free features never require a paid subscription.
export const FREE_FEATURES_BY_ROLE = {
  employer: [
    'basic_job_posting',
    'basic_candidate_ranking',
    'standard_application_management',
    'limited_ai_features',
  ],
  seeker: ['basic_profile', 'job_applications', 'basic_job_matching', 'limited_ai_cv_review'],
  admin: ALL_FEATURES,
};

/** Credit cost per premium AI operation. Always resolved on the server. */
export const AI_CREDIT_COSTS = Object.freeze({
  advanced_insights: 2,
  interview_questions: 2,
  candidate_comparison: 3,
  bulk_cv_analysis: 1, // per CV analysed
  hiring_analytics: 1,
  ai_cv_review: 2,
  ai_cv_improvement: 2,
  advanced_job_matching: 1,
  interview_preparation: 2,
  application_analytics: 1,
});

export function aiCreditCost(feature) {
  const key = String(feature || '');
  const raw = process.env[`AI_CREDIT_COST_${key.toUpperCase()}`];
  if (raw !== undefined && raw !== '') {
    const override = Number(raw);
    if (!Number.isInteger(override) || override < 1) {
      throw new Error(`Invalid AI_CREDIT_COST_${key.toUpperCase()}: must be a positive integer`);
    }
    return override;
  }
  return AI_CREDIT_COSTS[key] ?? 1;
}

/** How long an unpaid checkout stays valid before its slot is released. */
export const CHECKOUT_TTL_MS =
  Number(process.env.SUBSCRIPTION_CHECKOUT_TTL_MS) || 30 * 60 * 1000;

const featureDetails = (entries) =>
  entries.map(([key, label, description]) => ({ key, label, description }));

const EMPLOYER_FREE_DETAILS = featureDetails([
  ['basic_job_posting', 'Basic job posting', 'Publish jobs within your free monthly limit.'],
  ['basic_candidate_ranking', 'Basic candidate ranking', 'Transparent skill-based candidate ranking.'],
  ['standard_application_management', 'Standard application management', 'Review, shortlist and reject applicants.'],
  ['limited_ai_features', 'Limited AI features', 'Existing cached/local CV analysis and ranking.'],
]);

const EMPLOYER_PRO_DETAILS = featureDetails([
  ['advanced_insights', 'Advanced candidate insights', 'AI explanations of matched/missing skills and CV evidence.'],
  ['interview_questions', 'AI interview question generator', 'Role-specific technical and behavioural questions.'],
  ['candidate_comparison', 'Candidate comparison', 'Evaluate multiple applicants with consistent criteria.'],
  ['bulk_cv_analysis', 'Bulk CV analysis', 'Analyse multiple CVs within configured limits.'],
  ['hiring_analytics', 'Hiring analytics', 'Conversion rates, shortlists and recruitment trends.'],
]);

const SEEKER_FREE_DETAILS = featureDetails([
  ['basic_profile', 'Basic profile', 'Create your professional profile and upload a CV.'],
  ['job_applications', 'Unlimited job applications', 'Apply to jobs for free — no application fees.'],
  ['basic_job_matching', 'Basic job matching', 'See skill matches for the jobs you apply to.'],
  ['limited_ai_cv_review', 'Limited AI CV review', 'Existing CV parsing and cached analysis.'],
]);

const SEEKER_PRO_DETAILS = featureDetails([
  ['ai_cv_review', 'AI CV review', 'Missing sections, weak descriptions and actionable feedback.'],
  ['ai_cv_improvement', 'AI CV improvement', 'Wording suggestions you review before applying.'],
  ['advanced_job_matching', 'Advanced job matching insights', 'Transparent matched and missing skill explanations.'],
  ['interview_preparation', 'Personalized interview preparation', 'Role-specific questions, sample guidance and practice tips.'],
  ['application_analytics', 'Application analytics', 'Status overview, activity insights and career suggestions.'],
]);

/**
 * Default plans for initial database seeding. Prices and limits are stored in
 * MongoDB and can be modified by admins without a code deployment.
 */
export const DEFAULT_PLANS = Object.freeze([
  {
    name: 'Employer Free',
    slug: 'employer-free',
    targetRole: 'employer',
    price: 0,
    currency: 'BDT',
    billingCycle: 'monthly',
    description: 'Essential hiring tools with transparent, evidence-based ranking.',
    features: EMPLOYER_FREE_DETAILS.map((item) => item.key),
    featureDetails: EMPLOYER_FREE_DETAILS,
    limits: { maxActiveJobs: 5, maxBulkCvFiles: 0, maxRecruiters: 1 },
    aiCredits: 0,
    sortOrder: 1,
  },
  {
    name: 'Employer Pro',
    slug: 'employer-pro',
    targetRole: 'employer',
    price: 999,
    currency: 'BDT',
    billingCycle: 'monthly',
    description: 'AI candidate insights, interview questions, comparison and analytics.',
    features: [...EMPLOYER_FREE_DETAILS.map((i) => i.key), ...EMPLOYER_PRO_DETAILS.map((i) => i.key)],
    featureDetails: [...EMPLOYER_FREE_DETAILS, ...EMPLOYER_PRO_DETAILS],
    limits: { maxActiveJobs: 25, maxBulkCvFiles: 10, maxRecruiters: 1 },
    aiCredits: 100,
    sortOrder: 2,
  },
  {
    name: 'Employer Business',
    slug: 'employer-business',
    targetRole: 'employer',
    price: 2499,
    currency: 'BDT',
    billingCycle: 'monthly',
    description: 'Everything in Pro with higher AI credits, team seats and priority support.',
    features: [
      ...EMPLOYER_FREE_DETAILS.map((i) => i.key),
      ...EMPLOYER_PRO_DETAILS.map((i) => i.key),
      'advanced_reporting',
      'multiple_recruiters',
      'priority_support',
    ],
    featureDetails: [
      ...EMPLOYER_FREE_DETAILS,
      ...EMPLOYER_PRO_DETAILS,
      { key: 'advanced_reporting', label: 'Advanced recruitment reporting', description: 'Detailed hiring funnel and trend reports.' },
      { key: 'multiple_recruiters', label: 'Multiple recruiter accounts', description: 'Allow additional recruiters on your company account.' },
      { key: 'priority_support', label: 'Priority support', description: 'Fast-tracked assistance for your hiring team.' },
    ],
    limits: { maxActiveJobs: 100, maxBulkCvFiles: 30, maxRecruiters: 5 },
    aiCredits: 500,
    sortOrder: 3,
  },
  {
    name: 'Job Seeker Free',
    slug: 'seeker-free',
    targetRole: 'seeker',
    price: 0,
    currency: 'BDT',
    billingCycle: 'monthly',
    description: 'Free applications, profile and basic job matching. No application fees.',
    features: SEEKER_FREE_DETAILS.map((item) => item.key),
    featureDetails: SEEKER_FREE_DETAILS,
    limits: { maxAiReviewsPerMonth: 1 },
    aiCredits: 0,
    sortOrder: 1,
  },
  {
    name: 'Job Seeker Pro',
    slug: 'seeker-pro',
    targetRole: 'seeker',
    price: 299,
    currency: 'BDT',
    billingCycle: 'monthly',
    description: 'AI CV review, improvement suggestions, match insights and interview prep.',
    features: [...SEEKER_FREE_DETAILS.map((i) => i.key), ...SEEKER_PRO_DETAILS.map((i) => i.key)],
    featureDetails: [...SEEKER_FREE_DETAILS, ...SEEKER_PRO_DETAILS],
    limits: { maxAiReviewsPerMonth: 50 },
    aiCredits: 50,
    sortOrder: 2,
  },
]);

export function addMonths(baseDate, months) {
  const start = new Date(baseDate);
  const year = start.getUTCFullYear();
  const month = start.getUTCMonth() + months;
  const day = start.getUTCDate();
  const targetMonthStart = new Date(Date.UTC(year, month, 1));
  const lastDay = new Date(
    Date.UTC(targetMonthStart.getUTCFullYear(), targetMonthStart.getUTCMonth() + 1, 0)
  ).getUTCDate();
  targetMonthStart.setUTCDate(Math.min(day, lastDay));
  targetMonthStart.setUTCHours(
    start.getUTCHours(),
    start.getUTCMinutes(),
    start.getUTCSeconds(),
    start.getUTCMilliseconds()
  );
  return targetMonthStart;
}

const addMonthsPreservingDay = addMonths;

/**
 * Determine the current monthly billing period index from a subscription start
 * date. Period 0 runs [startDate, +1 month), period 1 [+1 month, +2 months),
 * etc. Using an integer index as the key avoids timezone-dependent month keys.
 */
export function billingPeriodIndex(startDate, at = new Date()) {
  const start = new Date(startDate);
  const now = new Date(at);
  if (Number.isNaN(start.getTime()) || Number.isNaN(now.getTime()) || now < start) return 0;

  let index = 0;
  while (addMonthsPreservingDay(start, index + 1) <= now) {
    index += 1;
    if (index > 1200) break; // Guard against corrupted start dates.
  }
  return index;
}

export function billingPeriodFor(startDate, index = 0) {
  return {
    key: `P${index}`,
    start: addMonthsPreservingDay(startDate, index),
    end: addMonthsPreservingDay(startDate, index + 1),
  };
}

/** Compute the next one-month billing window for manual renewal. */
export function nextBillingPeriod(startDate, endDate, at = new Date()) {
  const now = new Date(at);
  const existingEnd = endDate ? new Date(endDate) : null;
  const start = existingEnd && existingEnd > now ? existingEnd : now;
  const index = billingPeriodIndex(startDate || start, start);
  return { key: `P${index}`, start, end: addMonths(start, 1) };
}
