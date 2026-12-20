import Application from '../models/Application.js';
import User from '../models/User.js';
import {
  analyzeResumeForRanking,
  compareRankedApplications,
  jobSkillsHash,
  rankApplication,
  serializeRanking,
} from './candidateRanking.service.js';

const plain = (value) => (value?.toObject ? value.toObject() : value) || {};

export async function syncResumeAnalysis(userId, analysis, skills) {
  const update = { 'resume.analysis': analysis };
  if (Array.isArray(skills)) update['resume.skills'] = skills;
  await User.updateOne({ _id: userId }, { $set: update });
}

/**
 * Recalculate one application only when the job requirements, CV or ranking
 * logic version changed. Persisted analysis avoids re-reading the PDF.
 */
export async function applyRankingToApplication({
  application,
  job,
  applicant,
  force = false,
  extractedAnalysis = null,
}) {
  const hash = jobSkillsHash(job);
  const alreadyCurrent =
    application.ranking?.jobSkillsHash === hash &&
    application.ranking?.calculatedAt &&
    !force;

  if (alreadyCurrent) return { application, changed: false, analysis: extractedAnalysis };

  const resumeData = plain(applicant?.resume);
  const resumeUrl = application.resumeUrl || resumeData.resumeUrl || '';
  const { analysis, candidateSkills, extractedNow } = await analyzeResumeForRanking({
    resume: resumeData,
    resumeUrl,
    extractedAnalysis,
  });

  const result = rankApplication({
    job: plain(job),
    candidateSkills,
    profile: resumeData,
    analysis,
  });

  application.ranking = serializeRanking(result, hash, analysis);
  application.matchScore = result.overall;
  application.matchedSkills = result.matchedSkills;
  application.missingSkills = result.missingSkills;
  await application.save();

  if (extractedNow && applicant?._id) {
    await syncResumeAnalysis(applicant._id, analysis, candidateSkills);
  }

  return { application, changed: true, analysis };
}

/** Refresh every application of a seeker (used when a CV is uploaded/removed). */
export async function refreshApplicantRankings(applicantId) {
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
      extractedAnalysis:
        String(application.applicant._id) === shared.applicantId ? shared.analysis : null,
    });
    if (outcome.analysis) shared = { applicantId: String(application.applicant._id), analysis: outcome.analysis };
    if (outcome.changed) updated += 1;
  }
  return updated;
}

/** Refresh and return the applications for one employer-owned job. */
export async function refreshJobRankings(job, { force = false } = {}) {
  const applications = await Application.find({ job: job._id }).populate('applicant');
  let shared = { applicantId: null, analysis: null };

  for (const application of applications) {
    const applicantId = application.applicant ? String(application.applicant._id) : null;
    const outcome = await applyRankingToApplication({
      application,
      job,
      applicant: application.applicant,
      force,
      extractedAnalysis: applicantId === shared.applicantId ? shared.analysis : null,
    });
    if (outcome.analysis && applicantId) shared = { applicantId, analysis: outcome.analysis };
  }

  return applications.sort(compareRankedApplications);
}
