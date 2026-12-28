import mongoose from 'mongoose';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { env } from '../config/env.js';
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
import { calculateMatch } from '../utils/matchScore.js';
import { ensureDefaultPlans } from '../services/plan.service.js';

const DEMO_PASSWORD = 'password123';
const day = (offset) => new Date(Date.now() + offset * 24 * 60 * 60 * 1000);

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]', '0.0.0.0']);
const PROTECTED_DB_NAMES = new Set(['admin', 'local', 'config']);

/**
 * Inspect the actual target database rather than trusting NODE_ENV alone.
 * Node's URL parser rejects valid comma-separated MongoDB seed lists, so
 * multi-host replica-set URIs are parsed host by host.
 */
export function parseMongoTarget(uri) {
  const raw = String(uri || '').trim();
  const schemeMatch = raw.match(/^mongodb(?:\+srv)?:\/\//i);
  if (!schemeMatch) {
    throw new Error('[seed] MONGO_URI must be a mongodb:// or mongodb+srv:// URI');
  }

  let parsed;
  let rawHosts;
  try {
    parsed = new URL(raw);
    rawHosts = [parsed.hostname];
  } catch {
    const rest = raw.slice(schemeMatch[0].length);
    const authority = rest.split(/[/?]/, 1)[0];
    const hostList = authority.slice(authority.lastIndexOf('@') + 1);
    rawHosts = hostList
      .split(',')
      .map((token) => token.trim())
      .filter(Boolean)
      .map((token) => new URL(`mongodb://${token}`).hostname);
    const pathAndQuery = rest.slice(authority.length);
    parsed = new URL(`mongodb://placeholder${pathAndQuery}`);
  }

  const hosts = rawHosts.map((host) => host.replace(/^\[|\]$/g, '').toLowerCase());
  if (!hosts.length || hosts.some((host) => !host)) {
    throw new Error('[seed] MONGO_URI contains no valid hosts');
  }
  const dbName = decodeURIComponent(parsed.pathname.replace(/^\//, '').split('/')[0]) || 'test';
  return {
    host: hosts[0],
    hosts,
    dbName,
    // A replica set spanning local and remote hosts is not local.
    isLocal: hosts.every((host) => LOCAL_HOSTS.has(host)),
  };
}

/**
 * Demo seeding wipes every collection. Protection is bound to the target URI,
 * not just NODE_ENV:
 *  - Production is always refused regardless of flags.
 *  - Local DB: requires ALLOW_DESTRUCTIVE_SEED=true, except in NODE_ENV=test.
 *  - Non-local DB (staging/Atlas): requires ALLOW_DESTRUCTIVE_SEED=true AND
 *    CONFIRM_DESTRUCTIVE_DB=<exact database name>, even in NODE_ENV=test.
 */
export function assertDestructiveSeedAllowed({
  mongoUri = env.mongoUri,
  nodeEnv = env.nodeEnv || process.env.NODE_ENV,
  allowDestructiveSeed = env.allowDestructiveSeed,
  confirmDestructiveDb = env.confirmDestructiveDb,
} = {}) {
  // Always check the live environment as well as the injected value so a
  // caller cannot bypass production protection by passing nodeEnv='test'.
  if (process.env.NODE_ENV === 'production' || nodeEnv === 'production') {
    throw new Error(
      '[seed] Refusing to clear or insert demo data: destructive seeding is disabled in production.'
    );
  }

  const target = parseMongoTarget(mongoUri);
  const isTest = nodeEnv === 'test';

  if (!target.isLocal) {
    if (!allowDestructiveSeed || confirmDestructiveDb !== target.dbName) {
      throw new Error(
        `[seed] Refusing destructive seed against non-local MongoDB database "${target.dbName}" on ${target.host}. Set ALLOW_DESTRUCTIVE_SEED=true and CONFIRM_DESTRUCTIVE_DB=${target.dbName} to confirm explicitly. Use "npm run seed:plans" to initialize plans without deleting anything.`
      );
    }
    if (PROTECTED_DB_NAMES.has(target.dbName)) {
      throw new Error(`[seed] Refusing destructive seed against system database "${target.dbName}".`);
    }
    return target;
  }

  if (PROTECTED_DB_NAMES.has(target.dbName)) {
    throw new Error(`[seed] Refusing destructive seed against system database "${target.dbName}".`);
  }
  if (!isTest && !allowDestructiveSeed) {
    throw new Error(
      '[seed] Destructive seeding is disabled. Set ALLOW_DESTRUCTIVE_SEED=true explicitly to clear and replace development data, or run "npm run seed:plans" to initialize plans without deleting anything.'
    );
  }
  return target;
}

async function clear() {
  await Promise.all([
    User.deleteMany({}),
    Company.deleteMany({}),
    Job.deleteMany({}),
    Application.deleteMany({}),
    Interview.deleteMany({}),
    Notification.deleteMany({}),
    SavedJob.deleteMany({}),
    ContactMessage.deleteMany({}),
    SubscriptionPlan.deleteMany({}),
    Subscription.deleteMany({}),
    Payment.deleteMany({}),
    CreditTransaction.deleteMany({}),
    AuditLog.deleteMany({}),
  ]);
}

/**
 * Non-destructive: $setOnInsert default plans only, never deleting or
 * overwriting any documents. Safe to run in any environment once MONGO_URI is
 * verified; destructive demo seeding is still guarded by
 * assertDestructiveSeedAllowed().
 */
export async function seedPlans() {
  const target = parseMongoTarget(env.mongoUri);
  if (PROTECTED_DB_NAMES.has(target.dbName)) {
    throw new Error(`[seed:plans] Refusing to seed system database "${target.dbName}".`);
  }
  if (!target.isLocal) {
    console.log(`[seed:plans] Non-destructive plan seed targeting "${target.dbName}" on ${target.host}.`);
  }
  await mongoose.connect(env.mongoUri);
  try {
    const inserted = await ensureDefaultPlans();
    console.log(`[seed:plans] Default plans ready (${inserted} inserted, existing plans preserved).`);
  } finally {
    await mongoose.disconnect();
  }
}

export async function seed() {
  assertDestructiveSeedAllowed();
  await mongoose.connect(env.mongoUri);
  console.log('[seed] Clearing existing data...');
  await clear();
  await ensureDefaultPlans();

  console.log('[seed] Creating users and companies...');
  const admin = await User.create({
    name: 'HireFlow Admin',
    email: 'admin@hireflow.test',
    password: DEMO_PASSWORD,
    role: 'admin',
    verificationStatus: 'verified',
    location: 'Dhaka, Bangladesh',
  });

  const employer = await User.create({
    name: 'Tech BD Ltd.',
    email: 'hr@techbd.com',
    password: DEMO_PASSWORD,
    role: 'employer',
    phone: '+880 1711-000111',
    location: 'Dhaka, Bangladesh',
    verificationStatus: 'verified',
  });

  const pendingEmployer = await User.create({
    name: 'Karim Khan',
    email: 'karim@abc.com',
    password: DEMO_PASSWORD,
    role: 'employer',
    companyName: 'ABC Technologies',
    verificationStatus: 'pending',
  });

  const googleEmployer = await User.create({
    name: 'Google BD',
    email: 'hr@google.test',
    password: DEMO_PASSWORD,
    role: 'employer',
    verificationStatus: 'verified',
  });

  const seeker = await User.create({
    name: 'Rahim Ahmed',
    email: 'rahim@email.com',
    password: DEMO_PASSWORD,
    role: 'seeker',
    phone: '+880 1700-000000',
    location: 'Dhaka, Bangladesh',
    resume: {
      headline: 'Frontend Developer',
      summary: '3 years of experience building web applications with React.',
      skills: ['React.js', 'JavaScript', 'HTML/CSS', 'Git'],
      experience: [
        {
          company: 'Tech BD Ltd.',
          role: 'Frontend Developer',
          startDate: '2023',
          endDate: 'Present',
          description: 'Built customer-facing React applications.',
        },
      ],
      education: [
        { school: 'University of Dhaka', degree: 'B.Sc', field: 'CSE', startYear: '2019', endYear: '2023' },
      ],
    },
  });

  const secondSeeker = await User.create({
    name: 'Karim Khan',
    email: 'karim.khan@email.com',
    password: DEMO_PASSWORD,
    role: 'seeker',
    phone: '+880 1712-000222',
    location: 'Dhaka, Bangladesh',
    resume: {
      headline: 'UI/UX Designer',
      skills: ['Figma', 'HTML/CSS', 'Git'],
      experience: [{ company: 'Fiverr', role: 'Designer', startDate: '2022', endDate: 'Present' }],
      education: [{ school: 'BUET', degree: 'B.Sc', field: 'Architecture', endYear: '2022' }],
    },
  });

  const techBd = await Company.create({
    name: 'Tech BD Ltd.',
    owner: employer._id,
    website: 'www.techbd.com',
    industry: 'Technology & Software',
    location: 'Dhaka, Bangladesh',
    about: 'We are a leading software company in Bangladesh.',
    description: 'We are a leading software company in Bangladesh.',
    isVerified: true,
  });

  const google = await Company.create({
    name: 'Google',
    owner: googleEmployer._id,
    website: 'www.google.com',
    industry: 'Technology & Software',
    location: 'Dhaka, Bangladesh',
    about:
      "Google's mission is to organize the world's information and make it universally accessible and useful. We are hiring top talent in Bangladesh to expand our engineering operations.",
    description: "Google's mission is to organize the world's information.",
    isVerified: true,
  });

  const abcTech = await Company.create({
    name: 'ABC Technologies',
    owner: pendingEmployer._id,
    location: 'Chattogram, Bangladesh',
    about: 'Software and IT services.',
    isVerified: false,
  });

  employer.company = techBd._id;
  googleEmployer.company = google._id;
  pendingEmployer.company = abcTech._id;
  await Promise.all([
    employer.save({ validateBeforeSave: false }),
    googleEmployer.save({ validateBeforeSave: false }),
    pendingEmployer.save({ validateBeforeSave: false }),
  ]);

  console.log('[seed] Creating jobs...');
  const jobs = await Job.create([
    {
      title: 'Senior React Developer',
      company: google._id,
      companyName: google.name,
      postedBy: googleEmployer._id,
      category: 'IT & Software',
      jobType: 'Full Time',
      location: 'Dhaka, BD',
      salary: '৳ 80,000 - 120,000',
      skills: ['React.js', 'JavaScript', 'Node.js', 'MongoDB', 'Git'],
      description:
        'We are looking for a Senior React Developer with 3+ years of experience in React.js development, JavaScript DOM, and Node.js/MongoDB.',
      responsibilities: [
        'Build reusable components and front-end libraries.',
        'Translate designs and wireframes into high quality code.',
        'Optimize components for maximum performance.',
      ],
      requirements: [
        '3+ years of experience in React.js development.',
        'Strong understanding of JavaScript and the DOM.',
        'Experience with Node.js and MongoDB is a plus.',
      ],
      applicationDeadline: day(30),
      status: 'Active',
      featured: true,
      views: 245,
    },
    {
      title: 'UI/UX Designer',
      company: techBd._id,
      companyName: techBd.name,
      postedBy: employer._id,
      category: 'Design',
      jobType: 'Part Time',
      location: 'Remote',
      salary: '৳ 40,000 - 60,000',
      skills: ['Figma', 'HTML/CSS'],
      description: 'Design intuitive interfaces for our growing product suite.',
      responsibilities: ['Create wireframes and prototypes.', 'Collaborate with engineers.'],
      requirements: ['Proficiency in Figma.', 'Understanding of HTML/CSS.'],
      applicationDeadline: day(20),
      status: 'Active',
      views: 130,
    },
    {
      title: 'Node.js Backend Developer',
      company: techBd._id,
      companyName: techBd.name,
      postedBy: employer._id,
      category: 'Engineering',
      jobType: 'Full Time',
      location: 'Dhaka, BD',
      salary: '৳ 60,000 - 90,000',
      skills: ['Node.js', 'MongoDB', 'Git'],
      description: 'Build and maintain scalable REST APIs with Node.js and MongoDB.',
      responsibilities: ['Design REST APIs.', 'Write unit tests.'],
      requirements: ['3+ years of experience with Node.js.', 'MongoDB knowledge.'],
      applicationDeadline: day(25),
      status: 'Active',
      views: 98,
    },
    {
      title: 'Frontend Developer',
      company: google._id,
      companyName: google.name,
      postedBy: googleEmployer._id,
      category: 'IT & Software',
      jobType: 'Full Time',
      location: 'Dhaka, BD',
      salary: '৳ 50,000 - 80,000',
      skills: ['React.js', 'HTML/CSS', 'JavaScript'],
      description: 'Join our frontend team to build delightful user experiences.',
      applicationDeadline: day(15),
      status: 'Active',
      featured: true,
      views: 312,
    },
    {
      title: 'Marketing Manager',
      company: techBd._id,
      companyName: techBd.name,
      postedBy: employer._id,
      category: 'Marketing',
      jobType: 'Full Time',
      location: 'Dhaka, BD',
      salary: '৳ 70,000 - 100,000',
      skills: ['SEO', 'Content Marketing'],
      description: 'Lead digital marketing campaigns and grow our audience.',
      applicationDeadline: day(10),
      status: 'Active',
      views: 76,
    },
    {
      title: 'Earn Money Fast!! (No Experience)',
      company: abcTech._id,
      companyName: abcTech.name,
      postedBy: pendingEmployer._id,
      category: 'Other',
      jobType: 'Remote',
      location: 'Remote',
      salary: '',
      skills: [],
      description: 'Spam job used to demonstrate admin moderation.',
      applicationDeadline: day(5),
      status: 'Flagged',
      views: 12,
    },
  ]);

  console.log('[seed] Creating applications, interviews and notifications...');
  const applications = [];
  for (const [job, applicant, status] of [
    [jobs[0], seeker, 'Shortlisted'],
    [jobs[2], seeker, 'Under Review'],
    [jobs[3], seeker, 'Pending'],
    [jobs[1], secondSeeker, 'Rejected'],
    [jobs[0], secondSeeker, 'Pending'],
  ]) {
    const match = calculateMatch(job.skills, applicant.resume?.skills || []);
    applications.push(
      await Application.create({
        job: job._id,
        applicant: applicant._id,
        company: job.company,
        employer: job.postedBy,
        status,
        matchScore: match.score,
        matchedSkills: match.matchedSkills,
        missingSkills: match.missingSkills,
        createdAt: day(-3),
      })
    );
    await Job.updateOne({ _id: job._id }, { $inc: { applicantsCount: 1 } });
  }

  await Interview.create([
    {
      application: applications[0]._id,
      job: jobs[0]._id,
      applicant: seeker._id,
      employer: googleEmployer._id,
      dateTime: day(2),
      platform: 'Google Meet',
      meetingLink: 'https://meet.google.com/abc-defg-hij',
      status: 'Upcoming',
    },
    {
      application: applications[3]._id,
      job: jobs[1]._id,
      applicant: secondSeeker._id,
      employer: employer._id,
      dateTime: day(-2),
      platform: 'Zoom',
      status: 'Completed',
    },
  ]);

  await Notification.create([
    {
      user: seeker._id,
      type: 'Interview Invitation',
      title: 'Interview Invitation',
      message: 'Google has invited you for an interview for the Senior React Developer position.',
      link: '/seeker-dashboard',
      isRead: false,
      createdAt: day(0),
    },
    {
      user: seeker._id,
      type: 'Application Update',
      title: 'Application Update',
      message: 'Your application for UI/UX Designer at Fiverr was reviewed.',
      isRead: true,
      createdAt: day(-1),
    },
    {
      user: googleEmployer._id,
      type: 'New Applicant',
      title: 'New Applicant',
      message: 'Rahim Ahmed applied for Senior React Developer.',
      isRead: false,
      createdAt: day(0),
    },
    {
      user: employer._id,
      type: 'New Applicant',
      title: 'New Applicant',
      message: 'Karim Khan applied for Senior React Developer.',
      isRead: true,
      createdAt: day(-1),
    },
  ]);

  await SavedJob.create({ user: seeker._id, job: jobs[3]._id });
  await ContactMessage.create({
    name: 'Sadia Islam',
    email: 'sadia@example.com',
    subject: 'Question about employer verification',
    message: 'How long does verification usually take?',
  });

  console.log('[seed] Done.');
  console.log('[seed] Demo accounts (password: password123):');
  console.table([
    { role: 'admin', email: admin.email },
    { role: 'seeker', email: seeker.email },
    { role: 'seeker', email: secondSeeker.email },
    { role: 'employer', email: employer.email },
    { role: 'employer (pending)', email: pendingEmployer.email },
    { role: 'employer', email: googleEmployer.email },
  ]);

}

if (process.argv[1] && path.resolve(fileURLToPath(import.meta.url)) === path.resolve(process.argv[1])) {
  const nonDestructive = process.argv.includes('--plans');
  (nonDestructive ? seedPlans() : seed().then(() => mongoose.disconnect()))
    .catch(async (err) => {
      console.error('[seed] Failed:', err);
      if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
      process.exit(1);
    });
}
