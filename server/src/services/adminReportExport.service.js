import { PdfBuilder, PDF_COLORS } from '../utils/pdfBuilder.js';

const COLORS = PDF_COLORS;
const CONTENT_WIDTH = 595.28 - 84;
const CONTENT_WIDTH_TABLE_FIRST = 395;
const REPORT_TYPES = ['platform-usage', 'premium-subscriptions', 'premium-feature-usage', 'both'];
const PDF_MAX_USER_ROWS = 60;
const FORMATS = ['pdf', 'csv'];

function csvCell(value) {
  const text = String(value ?? '');
  if (/[",\r\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

function csvRows(rows) {
  return rows.map((row) => row.map(csvCell).join(',')).join('\r\n');
}

function csvSection(title, headers, rows) {
  return [
    csvRows([[title]]),
    csvRows([headers, ...rows]),
    '',
  ].join('\r\n');
}

function formatMoney(value) {
  return `${Number(value || 0).toLocaleString('en-US')} BDT`;
}

function formatPct(value) {
  return `${Number(value || 0).toFixed(1)}%`;
}

function compactTrend(points, max = 12) {
  if (points.length <= max) return points;
  return points.slice(-max);
}

function buildPlatformCsv(data) {
  const { range, users, distribution, activity, funnel, applicationsByStatus, jobsByCategory } = data;
  const parts = [
    csvSection('Platform User Statistics', ['Metric', 'Value'], [
      ['Total Registered Users (Employers + Seekers)', users.total],
      ['Employers', users.employers],
      ['Job Seekers', users.seekers],
      ['Employer Percentage', formatPct(distribution.employerPercentage)],
      ['Seeker Percentage', formatPct(distribution.seekerPercentage)],
      ['Admin Accounts (excluded from distribution)', users.admins],
    ]),
    csvSection('Platform Activity Analytics', ['Metric', 'Value'], [
      ['Jobs Posted', activity.jobsPosted],
      ['Applications Submitted', activity.applicationsSubmitted],
      ['Interviews Scheduled', activity.interviewsScheduled],
      ['Applications Reached Interview Stage', activity.applicationsReachedInterview],
      ['Interview Conversion Rate', formatPct(activity.interviewConversionRate)],
    ]),
    csvSection('Application Funnel', ['Stage', 'Count'], [
      ['Applications Submitted', funnel.submitted],
      ['Shortlisted (or beyond)', funnel.shortlisted],
      ['Reached Interview Stage', funnel.interview],
      ['Hired', funnel.hired],
    ]),
    csvSection('Applications By Current Status', ['Status', 'Count'], applicationsByStatus.map((r) => [r.status, r.count])),
    csvSection('Jobs By Category', ['Category', 'Count'], jobsByCategory.map((r) => [r.category, r.count])),
    csvSection('User Registration Trend', ['Period', 'Employers', 'Seekers', 'Total'],
      users.growthTrend.map((p) => [p.label, p.employers, p.seekers, p.employers + p.seekers])),
    csvSection('Platform Activity Trend', ['Period', 'Jobs Posted (Employer Activity)', 'Applications Submitted (Seeker Activity)', 'Interviews Scheduled'],
      activity.trend.map((p) => [p.label, p.jobs, p.applications, p.interviews])),
    csvRows([['Note', 'Activity counts reflect recorded database records (jobs, applications, scheduled interviews). Login or session activity is not tracked.']]),
    csvRows([['Note', 'Interviews scheduled counts Interview records created in the period; applications reaching Interview stage counts distinct applications with Interview status or Interview timeline stage.']]),
  ];
  return parts.join('\r\n');
}

function buildPremiumCsv(data) {
  const { current, lifetime, period } = data;
  return [
    csvSection('Current Premium Users', ['Metric', 'Value'], [
      ['Active Premium Employers', current.activeEmployers],
      ['Active Premium Seekers', current.activeSeekers],
      ['Total Active Premium Users', current.activeTotal],
      ['Employer Share of Premium', formatPct(current.employerSharePercentage)],
      ['Seeker Share of Premium', formatPct(current.seekerSharePercentage)],
      ['Premium Penetration of Registered Users', formatPct(current.premiumPenetrationPercentage)],
      ['Employer Premium Penetration', formatPct(current.employerPenetrationPercentage)],
      ['Seeker Premium Penetration', formatPct(current.seekerPenetrationPercentage)],
      ['Total Registered Employers', current.totalEmployers],
      ['Total Registered Seekers', current.totalSeekers],
    ]),
    csvSection('Lifetime Premium Statistics', ['Metric', 'Value'], [
      ['Unique Premium Employers', lifetime.uniqueEmployers],
      ['Unique Premium Seekers', lifetime.uniqueSeekers],
      ['Total Unique Premium Customers', lifetime.uniqueTotal],
      ['Total Successful Purchases', lifetime.successfulPurchases],
      ['Total Successful Revenue (BDT)', lifetime.revenueBdt],
      ['Currently Active Subscriptions', lifetime.statusCounts.active],
      ['Expired Subscriptions', lifetime.expiredSubscriptions],
      ['Cancelled Subscriptions', lifetime.cancelledSubscriptions],
      ['Pending Subscriptions', lifetime.statusCounts.pending],
      ['Suspended Subscriptions', lifetime.statusCounts.suspended],
    ]),
    csvSection('Selected Period Premium Statistics', ['Metric', 'Value'], [
      ['Successful Purchases in Period', period.successfulPurchases],
      ['Revenue in Period (BDT)', period.revenueBdt],
      ['Subscriptions Expired in Period', period.expiredSubscriptions],
      ['Subscriptions Cancelled in Period', period.cancelledSubscriptions],
    ]),
    csvSection('Subscription Status (Lifetime)', ['Status', 'Count'],
      Object.entries(lifetime.statusCounts).map(([status, count]) => [status, count])),
    csvSection('Subscription Status (Created in Selected Period)', ['Status', 'Count'],
      Object.entries(period.statusCounts).map(([status, count]) => [status, count])),
    csvSection('Premium Growth & Revenue Trend', ['Period', 'Successful Purchases', 'Unique Customers', 'Revenue (BDT)'],
      period.growthTrend.map((p) => [p.label, p.purchases, p.uniqueCustomers, p.revenueBdt])),
    csvRows([['Note', 'Subscriptions with status "active" and endDate in the future, after automatic expiry of stale records.']]),
    csvRows([['Note', 'Unique users with at least one server-verified paid (status "paid" with verifiedAt) SSLCommerz payment.']]),
    csvRows([['Note', 'Purchases and revenue are filtered by payment verification time; subscription status counts reflect records created in the selected period.']]),
  ].join('\r\n');
}

function buildFeatureUsageCsv(data) {
  const { summary, filters, usageTrend, featureBreakdown, userWiseUsage } = data;
  const filterEntries = Object.entries(filters || {}).filter(([, value]) => value !== '' && value !== null && value !== undefined);
  const formatIso = (value) => (value ? new Date(value).toISOString() : '');
  const parts = [
    csvSection('Premium Feature Usage Summary', ['Metric', 'Value'], [
      ['Total Premium Feature Usage Events', summary.totalEvents],
      ['Total Unique Users', summary.uniqueUsers],
      ['Employer Feature Usage Count', summary.employerUsageCount],
      ['Seeker Feature Usage Count', summary.seekerUsageCount],
      ['Features Used', summary.featuresUsed],
      ['User-Feature Rows', summary.userFeatureRows],
    ]),
    csvSection('Applied Filters', ['Filter', 'Value'], filterEntries.map(([key, value]) => [key, value])),
    csvSection('Usage Breakdown By Feature', ['Feature', 'Total Usage', 'Unique Users', 'Employer Usage', 'Seeker Usage'],
      featureBreakdown.map((f) => [f.featureName, f.totalUsage, f.uniqueUsers, f.employerUsage, f.seekerUsage])),
    csvSection('Usage Trend Over Selected Range', ['Period', 'Total Usage', 'Employer Usage', 'Seeker Usage'],
      usageTrend.map((p) => [p.label, p.count, p.employers, p.seekers])),
    csvSection('Feature Date-Wise Usage Trend', ['Feature', 'Period', 'Usage Count', 'Unique Users'],
      featureBreakdown.flatMap((f) => f.trend.map((p) => [f.featureName, p.label, p.count, p.uniqueUsers]))),
    csvSection('User-Wise Usage Details', [
      'User Name', 'Email', 'User Role', 'Premium Plan', 'Premium Feature',
      'Total Usage Count', 'First Used Date', 'Last Used Date', 'Subscription Status',
    ], userWiseUsage.map((row) => [
      row.userName,
      row.userEmail,
      row.userRoleLabel,
      row.premiumPlan,
      row.featureName,
      row.totalUsageCount,
      formatIso(row.firstUsedAt),
      formatIso(row.lastUsedAt),
      row.subscriptionStatus,
    ])),
    csvRows([['Note', data.notes.historicalData]]),
    csvRows([['Note', data.notes.sources]]),
    csvRows([['Note', data.notes.dedupe]]),
  ];
  return parts.join('\r\n');
}

function rangePeriodText(range) {
  if (range.key === 'custom') {
    return `${range.startDateInput} to ${range.endDateInput} (UTC, inclusive)`;
  }
  return `${range.startDate || 'Beginning'} to ${range.endDateInclusive || range.endDate}`;
}

function activeFilterLines(filters = {}) {
  const entries = Object.entries(filters).filter(([, value]) => value !== '' && value !== null && value !== undefined);
  return entries.length ? [`Filters: ${entries.map(([key, value]) => `${key}=${value}`).join(', ')}`] : [];
}

export function buildReportCsv(bundle, report = 'both') {
  const meta = [
    csvRows([
      ['HireFlow Admin Platform Analytics & Reports'],
      ['Generated At', bundle.generatedAt],
      ['Date Range', bundle.range.label],
      ['Period Start', bundle.range.startDate || 'All Time'],
      ['Period End', bundle.range.key === 'custom' ? `${bundle.range.endDateInput} (UTC, inclusive)` : bundle.range.endDate],
      ['Report Scope', report],
      ...activeFilterLines(bundle.filters).map((text) => [text]),
    ]),
    '',
  ].join('\r\n');
  const sections = [];
  if (report === 'both' || report === 'platform-usage') sections.push(buildPlatformCsv(bundle.platformUsage));
  if (report === 'both' || report === 'premium-subscriptions') sections.push(buildPremiumCsv(bundle.premiumSubscriptions));
  if (report === 'both' || report === 'premium-feature-usage') sections.push(buildFeatureUsageCsv(bundle.premiumFeatureUsage));
  return `${meta}\r\n${sections.join('\r\n')}`;
}

function writePlatformPdf(pdf, data) {
  const { range, users, distribution, activity, funnel, applicationsByStatus, jobsByCategory } = data;
  pdf.addSection('Report 1: Platform Usage Analytics');
  pdf.addParagraph(`Period: ${range.label}. Registered user counts exclude admin accounts from role distribution.`);
  pdf.addStatCards([
    { label: 'Registered Users', value: String(users.total) },
    { label: 'Employers', value: `${users.employers} (${formatPct(distribution.employerPercentage)})` },
    { label: 'Job Seekers', value: `${users.seekers} (${formatPct(distribution.seekerPercentage)})` },
    { label: 'Jobs Posted', value: String(activity.jobsPosted) },
    { label: 'Applications', value: String(activity.applicationsSubmitted) },
    { label: 'Interviews Scheduled', value: String(activity.interviewsScheduled) },
    { label: 'Apps Reached Interview', value: String(activity.applicationsReachedInterview) },
    { label: 'Interview Conversion', value: formatPct(activity.interviewConversionRate) },
    { label: 'Hired', value: String(funnel.hired) },
  ]);

  pdf.addStackedDistribution('Employer vs Seeker Registration Distribution', [
    { label: 'Employers', value: distribution.employers, color: COLORS.indigo },
    { label: 'Job Seekers', value: distribution.seekers, color: COLORS.purple },
  ]);

  const growth = compactTrend(users.growthTrend);
  pdf.addGroupedBarChart(`User Growth (${compactTrend(users.growthTrend).length < users.growthTrend.length ? 'latest 12 periods' : range.label})`, {
    labels: growth.map((p) => p.label),
    series: [
      { name: 'Employers', color: COLORS.indigo, values: growth.map((p) => p.employers) },
      { name: 'Seekers', color: COLORS.purple, values: growth.map((p) => p.seekers) },
    ],
  });

  const activityTrend = compactTrend(activity.trend);
  pdf.addGroupedBarChart('Platform Activity Trend', {
    labels: activityTrend.map((p) => p.label),
    series: [
      { name: 'Jobs', color: COLORS.indigo, values: activityTrend.map((p) => p.jobs) },
      { name: 'Applications', color: COLORS.emerald, values: activityTrend.map((p) => p.applications) },
      { name: 'Interviews', color: COLORS.amber, values: activityTrend.map((p) => p.interviews) },
    ],
  });

  pdf.addHorizontalBars('Application Funnel', [
    { label: 'Submitted', value: funnel.submitted, color: COLORS.indigo },
    { label: 'Shortlisted', value: funnel.shortlisted, color: COLORS.sky },
    { label: 'Interview Stage', value: funnel.interview, color: COLORS.amber },
    { label: 'Hired', value: funnel.hired, color: COLORS.emerald },
  ]);

  pdf.addTable(
    ['Application Status', 'Count'],
    applicationsByStatus.length ? applicationsByStatus.map((r) => [r.status, String(r.count)]) : [['No applications', '0']],
    [CONTENT_WIDTH_TABLE_FIRST, CONTENT_WIDTH - CONTENT_WIDTH_TABLE_FIRST]
  );
  pdf.addTable(
    ['Job Category', 'Count'],
    jobsByCategory.length ? jobsByCategory.map((r) => [r.category, String(r.count)]) : [['No jobs', '0']],
    [CONTENT_WIDTH_TABLE_FIRST, CONTENT_WIDTH - CONTENT_WIDTH_TABLE_FIRST]
  );
  pdf.addTable(
    ['Period', 'Employers', 'Seekers', 'Jobs', 'Applications', 'Interviews'],
    activity.trend.map((p, index) => [
      p.label,
      String(users.growthTrend[index]?.employers || 0),
      String(users.growthTrend[index]?.seekers || 0),
      String(p.jobs),
      String(p.applications),
      String(p.interviews),
    ]),
    [128, 78, 78, 78, 92, 99]
  );
  pdf.addParagraph('Activity counts reflect recorded database records (jobs, applications, scheduled interviews). Login or session activity is not tracked.');
  pdf.addParagraph('Interviews scheduled counts Interview records created in the period; applications reaching Interview stage counts distinct applications with Interview status or Interview timeline stage.');
}

function writePremiumPdf(pdf, data) {
  const { range, current, lifetime, period } = data;
  pdf.addSection('Report 2: Premium Subscription Analytics');
  pdf.addParagraph(`Period: ${range.label}. Current and lifetime figures reflect all records as of generation time; growth and revenue charts follow the selected period.`);
  pdf.addStatCards([
    { label: 'Active Premium Employers', value: String(current.activeEmployers) },
    { label: 'Active Premium Seekers', value: String(current.activeSeekers) },
    { label: 'Total Active Premium', value: String(current.activeTotal) },
    { label: 'Lifetime Premium Employers', value: String(lifetime.uniqueEmployers) },
    { label: 'Lifetime Premium Seekers', value: String(lifetime.uniqueSeekers) },
    { label: 'Total Premium Revenue', value: formatMoney(lifetime.revenueBdt) },
    { label: 'Successful Purchases', value: String(lifetime.successfulPurchases) },
    { label: 'Premium Penetration', value: formatPct(current.premiumPenetrationPercentage) },
    { label: 'Period Revenue', value: formatMoney(period.revenueBdt) },
  ]);

  pdf.addStackedDistribution('Current Premium Distribution', [
    { label: 'Active Employers', value: current.activeEmployers, color: COLORS.indigo },
    { label: 'Active Seekers', value: current.activeSeekers, color: COLORS.emerald },
  ]);

  pdf.addHorizontalBars('Lifetime Premium Customers', [
    { label: 'Unique Employers', value: lifetime.uniqueEmployers, color: COLORS.indigo },
    { label: 'Unique Seekers', value: lifetime.uniqueSeekers, color: COLORS.emerald },
    { label: 'Unique Total', value: lifetime.uniqueTotal, color: COLORS.purple },
  ]);

  const growth = compactTrend(period.growthTrend);
  pdf.addGroupedBarChart('Premium Subscription Growth (Successful Purchases)', {
    labels: growth.map((p) => p.label),
    series: [{ name: 'Successful Purchases', color: COLORS.indigo, values: growth.map((p) => p.purchases) }],
  });
  pdf.addGroupedBarChart('Premium Revenue Trend (BDT)', {
    labels: growth.map((p) => p.label),
    series: [{ name: 'Revenue (BDT)', color: COLORS.emerald, values: growth.map((p) => p.revenueBdt) }],
  });

  pdf.addHorizontalBars('Subscription Status (Lifetime)', [
    { label: 'Active', value: lifetime.statusCounts.active, color: COLORS.emerald },
    { label: 'Expired', value: lifetime.statusCounts.expired, color: COLORS.amber },
    { label: 'Cancelled', value: lifetime.statusCounts.cancelled, color: COLORS.red },
    { label: 'Pending', value: lifetime.statusCounts.pending, color: COLORS.sky },
    { label: 'Suspended', value: lifetime.statusCounts.suspended, color: COLORS.slate400 },
  ]);

  pdf.addTable(
    ['Metric', 'Lifetime / Current', 'Selected Period'],
    [
      ['Successful Purchases', String(lifetime.successfulPurchases), String(period.successfulPurchases)],
      ['Revenue (BDT)', formatMoney(lifetime.revenueBdt), formatMoney(period.revenueBdt)],
      ['Expired Subscriptions', String(lifetime.expiredSubscriptions), String(period.expiredSubscriptions)],
      ['Cancelled Subscriptions', String(lifetime.cancelledSubscriptions), String(period.cancelledSubscriptions)],
    ],
    [210, 142, 143]
  );
  pdf.addTable(
    ['Period', 'Successful Purchases', 'Unique Customers', 'Revenue (BDT)'],
    period.growthTrend.map((p) => [p.label, String(p.purchases), String(p.uniqueCustomers), formatMoney(p.revenueBdt)]),
    [140, 115, 115, 125]
  );
  pdf.addParagraph('Subscriptions with status "active" and endDate in the future, after automatic expiry of stale records.');
  pdf.addParagraph('Unique users with at least one server-verified paid (status "paid" with verifiedAt) SSLCommerz payment.');
  pdf.addParagraph('Purchases and revenue are filtered by payment verification time; subscription status counts reflect records created in the selected period.');
}

function shortDate(value) {
  if (!value) return '';
  return new Date(value).toISOString().slice(0, 10);
}

function writeFeatureUsagePdf(pdf, data) {
  const { summary, filters, usageTrend, featureBreakdown, userWiseUsage } = data;
  pdf.addSection('Report 3: Premium Feature Usage Analytics');
  pdf.addParagraph(`Filters applied to this report: ${Object.entries(filters || {}).filter(([, v]) => v).map(([k, v]) => `${k}=${v}`).join(', ') || 'none'}.`);
  pdf.addParagraph(data.notes.historicalData);
  pdf.addStatCards([
    { label: 'Total Usage Events', value: String(summary.totalEvents) },
    { label: 'Total Unique Users', value: String(summary.uniqueUsers) },
    { label: 'Employer Usage', value: String(summary.employerUsageCount) },
    { label: 'Seeker Usage', value: String(summary.seekerUsageCount) },
    { label: 'Features Used', value: String(summary.featuresUsed) },
    { label: 'User-Feature Rows', value: String(summary.userFeatureRows) },
  ]);

  pdf.addHorizontalBars(
    'Usage Breakdown By Feature',
    featureBreakdown.map((feature, index) => ({
      label: feature.featureName,
      value: feature.totalUsage,
      color: [COLORS.indigo, COLORS.purple, COLORS.emerald, COLORS.amber, COLORS.sky][index % 5],
    }))
  );

  const trend = compactTrend(usageTrend);
  pdf.addGroupedBarChart('Premium Feature Usage Trend', {
    labels: trend.map((p) => p.label),
    series: [
      { name: 'Employers', color: COLORS.indigo, values: trend.map((p) => p.employers) },
      { name: 'Seekers', color: COLORS.emerald, values: trend.map((p) => p.seekers) },
    ],
  });

  pdf.addTable(
    ['Feature', 'Total Usage', 'Unique Users', 'Employers', 'Seekers'],
    featureBreakdown.length
      ? featureBreakdown.map((f) => [f.featureName, String(f.totalUsage), String(f.uniqueUsers), String(f.employerUsage), String(f.seekerUsage)])
      : [['No feature usage in selected range', '0', '0', '0', '0']],
    [211, 75, 75, 75, 75]
  );

  pdf.addTable(
    ['Period', 'Total Usage', 'Employer Usage', 'Seeker Usage'],
    usageTrend.map((p) => [p.label, String(p.count), String(p.employers), String(p.seekers)]),
    [151, 120, 120, 120]
  );

  const visibleRows = userWiseUsage.slice(0, PDF_MAX_USER_ROWS);
  pdf.addSubheading('User-Wise Usage Details');
  if (userWiseUsage.length > visibleRows.length) {
    pdf.addParagraph(`Showing first ${visibleRows.length} of ${userWiseUsage.length} matching user-feature rows. Download the CSV export for the complete list.`, { size: 7.5 });
  }
  pdf.addTable(
    ['User Name', 'Email', 'Role', 'Plan', 'Feature', 'Count', 'First Used', 'Last Used', 'Status'],
    visibleRows.length
      ? visibleRows.map((row) => [
          row.userName,
          row.userEmail,
          row.userRoleLabel,
          row.premiumPlan,
          row.featureName,
          String(row.totalUsageCount),
          shortDate(row.firstUsedAt),
          shortDate(row.lastUsedAt),
          row.subscriptionStatus,
        ])
      : [['No usage records', '', '', '', '', '0', '', '', '']],
    [92, 96, 40, 60, 80, 30, 38, 38, 37],
    { rowHeight: 17, fontSize: 6.8 }
  );
  pdf.addParagraph(data.notes.sources);
  pdf.addParagraph(data.notes.dedupe);
  pdf.addParagraph(data.notes.untrackedFeatures);
}

export function buildReportPdf(bundle, report = 'both') {
  const pdf = new PdfBuilder({
    title: report === 'platform-usage'
      ? 'Platform Usage Report'
      : report === 'premium-subscriptions'
        ? 'Premium Subscription Report'
        : report === 'premium-feature-usage'
          ? 'Premium Feature Usage Report'
          : 'Platform Analytics & Reports',
    subtitle: 'HireFlow Admin Panel - Verified Database Statistics',
  });
  pdf.addTitle(pdf.title, [
    `Generated: ${new Date(bundle.generatedAt).toISOString()}`,
    `Date Range: ${bundle.range.label} (${rangePeriodText(bundle.range)})`,
    `Report Scope: ${report}`,
    ...activeFilterLines(bundle.filters),
  ]);

  if (report === 'both' || report === 'platform-usage') writePlatformPdf(pdf, bundle.platformUsage);
  if (report === 'both' || report === 'premium-subscriptions') writePremiumPdf(pdf, bundle.premiumSubscriptions);
  if (report === 'both' || report === 'premium-feature-usage') writeFeatureUsagePdf(pdf, bundle.premiumFeatureUsage);
  return pdf.build();
}

export function buildReportExport(bundle, { report = 'both', format = 'pdf' } = {}) {
  if (!REPORT_TYPES.includes(report)) {
    throw new Error('report must be platform-usage, premium-subscriptions, premium-feature-usage or both');
  }
  if (!FORMATS.includes(format)) {
    throw new Error('format must be pdf or csv');
  }
  const dateStamp = new Date(bundle.generatedAt).toISOString().slice(0, 10);
  const rangeKey = bundle.range.fileKey || bundle.range.key;
  const fileName = `HireFlow-${report}-${rangeKey}-${dateStamp}.${format}`;
  if (format === 'csv') {
    return {
      fileName,
      contentType: 'text/csv; charset=utf-8',
      body: Buffer.from(buildReportCsv(bundle, report), 'utf8'),
    };
  }
  return {
    fileName,
    contentType: 'application/pdf',
    body: buildReportPdf(bundle, report),
  };
}
