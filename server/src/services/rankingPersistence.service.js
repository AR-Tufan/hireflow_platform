import Application from '../models/Application.js';
import User from '../models/User.js';
import {
  compareRankedApplications,
  jobSkillsHash,
  rankApplication,
  serializeRanking,
} from './candidateRanking.service.js';
import { analyzeCvProfile, cvProfileHash, isFreshAiAnalysis } from './aiCvAnalysis.service.js';
import { resolveApplicantCvFile } from './pdfText.service.js';
import { resolveAiMatch } from './aiMatching.service.js';
import { getGeminiRuntimeStatus } from './gemini.service.js';

const plain = (value) => (value?.toObject ? value.toObject() : value) || {};

export async function syncResumeAnalysis(userId, analysis, skills, aiAnalysis = undefined) {
  const update = { 'resume.analysis': analysis };
  if (Array.isArray(skills)) update['resume.skills'] = skills;
  if (aiAnalysis !== undefined) update['resume.aiAnalysis'] = aiAnalysis;
  await User.updateOne({ _id: userId }, { $set: update });
}

function mergedProfile(resumeData = {}, aiAnalysis = {}) {
  const profile = { ...resumeData };
  if (!Array.isArray(profile.experience) || profile.experience.length === 0) {
    profile.experience = aiAnalysis.experience || [];
  }
  if (!Array.isArray(profile.projects) || profile.projects.length === 0) {
    profile.projects = aiAnalysis.projects || [];
  }
  if (!Array.isArray(profile.education) || profile.education.length === 0) {
    profile.education = aiAnalysis.education || [];
  }
  return profile;
}

function isCachedAiMatch(cached, jobHash, cvHash) {
  if (!cached?.status || cached.jobHash !== jobHash || cached.cvHash !== cvHash) return false;
  if (cached.status === 'skipped') return true;
  const runtime = getGeminiRuntimeStatus();
  if (cached.status === 'ok') return true;
  if (cached.status === 'disabled') return !runtime.enabled;
  if (!runtime.enabled || runtime.quotaCooldown) return true;
  // Keep quota/configuration failures cached briefly so page refreshes never
  // hammer the API; transient network/timeout failures may be retried.
  if (['quota_exceeded', 'configuration', 'blocked', 'model_unavailable'].includes(cached.status)) {
    return Date.now() - new Date(cached.calculatedAt || 0).getTime() < 15 * 60 * 1000;
  }
  return false;
}

/**
 * Recalculate one application only when the job requirements, CV or ranking
 * logic version changed. Gemini is called at most once per (CV, job) pair;
 * employer refreshes reuse the persisted semantic evaluation.
 */
export async function applyRankingToApplication({
  application,
  job,
  applicant,
  force = false,
  forceAi = false,
  allowAi = true,
  extractedAnalysis = null,
}) {
  const resumeData = plain(applicant?.resume);
  const resolvedCv = resolveApplicantCvFile({
    resume: resumeData,
    application: plain(application),
    applicationId: String(application._id || ''),
  });
  const resumeUrl = resolvedCv.resumeUrl;
  // Self-heal stale or empty application CV snapshots so listing/UI stay in sync.
  if (resumeUrl && application.resumeUrl !== resumeUrl) {
    application.resumeUrl = resumeUrl;
  }
  // Extract PDF text once and reuse/cache the Gemini CV profile across jobs.
  const {
    analysis,
    aiAnalysis,
    candidateSkills,
    extractedNow,
    aiAnalyzedNow,
    cvText,
  } = await analyzeCvProfile({
    resume: resumeData,
    resumeUrl,
    allowAi,
    extracted: extractedAnalysis
      ? {
          ...extractedAnalysis,
          text: extractedAnalysis.text || '',
        }
      : null,
  });

  const hash = jobSkillsHash(job);
  const cvHash = cvProfileHash(analysis, aiAnalysis, resumeData);
  const cachedAi = plain(application.ranking?.ai);

  const alreadyCurrent =
    application.ranking?.jobSkillsHash === hash &&
    application.ranking?.calculatedAt &&
    isCachedAiMatch(cachedAi, hash, cvHash) &&
    !force &&
    !forceAi;

  if (alreadyCurrent) {
    if (application.isModified?.('resumeUrl')) await application.save();
    return { application, changed: false, analysis };
  }

  let aiResult = await resolveAiMatch({
    application,
    job: plain(job),
    applicant,
    analysis,
    aiAnalysis,
    cvHash,
    jobHash: hash,
    candidateSkills,
    cvText,
    allowAi,
    forceAi: forceAi || aiAnalyzedNow,
  });
  const aiProcessedSucceeded = aiResult.status === 'ok';

  // Never discard a valid cached AI evaluation when a forced refresh hits
  // quota, rate limits or a timeout.
  const cachedAiValid = isCachedAiMatch(cachedAi, hash, cvHash);
  if (cachedAiValid && (cachedAi.status === 'ok' || !isCachedAiMatch(aiResult, hash, cvHash))) {
    aiResult = cachedAi;
  }

  const result = rankApplication({
    job: plain(job),
    candidateSkills,
    profile: mergedProfile(resumeData, isFreshAiAnalysis(aiAnalysis, analysis?.textHash) ? aiAnalysis : {}),
    analysis,
    aiMatch: aiResult,
  });

  application.ranking = serializeRanking(result, hash, analysis, aiResult);
  application.matchScore = result.overall;
  application.matchedSkills = result.matchedSkills;
  application.missingSkills = result.missingSkills;
  await application.save();

  const previousAi = plain(resumeData.aiAnalysis);
  const aiProfileChanged =
    aiAnalyzedNow ||
    previousAi.status !== aiAnalysis.status ||
    JSON.stringify(previousAi.skills || []) !== JSON.stringify(aiAnalysis.skills || []);
  if (applicant?._id && (extractedNow || aiProfileChanged)) {
    await syncResumeAnalysis(applicant._id, analysis, candidateSkills, aiAnalysis);
  }

  return { application, changed: true, analysis, aiSucceeded: aiProcessedSucceeded };
}

/** Refresh every application of a seeker (used when a CV is uploaded/removed). */
export async function refreshApplicantRankings(applicantId, { forceAi = false, allowAi = true } = {}) {
  const applications = await Application.find({ applicant: applicantId }).populate('job applicant');
  let shared = { applicantId: null, analysis: null };
  let updated = 0;

  for (const application of applications) {
    if (!application.job || !application.applicant) continue;
    const outcome = await applyRankingToApplication({
      application,
      job: application.job,
      applicant: application.applicant,
      force: true,
      forceAi,
      allowAi,
      extractedAnalysis:
        String(application.applicant._id) === shared.applicantId ? shared.analysis : null,
    });
    if (outcome.analysis) shared = { applicantId: String(application.applicant._id), analysis: outcome.analysis };
    if (outcome.changed) updated += 1;
  }
  return updated;
}

/** Refresh and return the applications for one employer-owned job. */
async function refreshJobRankingsInternal(job, { force = false, forceAi = false, allowAi = true } = {}) {
  const applications = await Application.find({ job: job._id }).populate('applicant');
  let shared = { applicantId: null, analysis: null };
  let aiSucceeded = false;

  for (const application of applications) {
    const applicantId = application.applicant ? String(application.applicant._id) : null;
    const outcome = await applyRankingToApplication({
      application,
      job,
      applicant: application.applicant,
      force,
      forceAi,
      allowAi,
      extractedAnalysis: applicantId === shared.applicantId ? shared.analysis : null,
    });
    if (outcome.analysis && applicantId) shared = { applicantId, analysis: outcome.analysis };
    if (outcome.aiSucceeded) aiSucceeded = true;
  }

  return { applications: applications.sort(compareRankedApplications), aiSucceeded };
}

export async function refreshJobRankings(job, options = {}) {
  const result = await refreshJobRankingsInternal(job, options);
  return result.applications;
}

export async function refreshJobRankingsWithMeta(job, options = {}) {
  return refreshJobRankingsInternal(job, options);
}

export function rankingAiNotice() {
  const status = getGeminiRuntimeStatus();
  if (!status.enabled) {
    return 'Gemini API key is not configured. Scores use local evidence-based matching only.';
  }
  if (status.quotaCooldown) {
    return `Gemini free-tier quota cooldown active (${status.quotaCooldownSeconds}s). Cached and local scores are shown.`;
  }
  return '';
}
