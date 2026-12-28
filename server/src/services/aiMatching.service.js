import { AI_ANALYSIS_VERSION } from '../config/ai.js';
import { getGeminiRuntimeStatus, evaluateMatchWithGemini } from './gemini.service.js';
import { isFreshAiAnalysis, validateAndNormalizeAiSkills } from './aiCvAnalysis.service.js';
import { calculateSkillMatch } from './candidateRanking.service.js';

const plain = (value) => (value?.toObject ? value.toObject() : value) || {};

function emptyRelevance() {
  return { available: false, score: 0, rationale: '' };
}

function fallbackResult({ status, message, jobHash, cvHash, model = '' }) {
  return {
    status,
    message,
    model,
    jobHash,
    cvHash,
    semanticRelevance: emptyRelevance(),
    summary: '',
    strengths: [],
    improvementAreas: [],
    calculatedAt: new Date(),
  };
}

function buildCandidateProfile({ applicant, analysis, aiAnalysis, candidateSkills }) {
  const resume = plain(applicant?.resume);
  const ai = isFreshAiAnalysis(aiAnalysis, analysis?.textHash) ? plain(aiAnalysis) : null;

  return {
    skills: ai?.skills?.length ? ai.skills : candidateSkills || resume.skills || [],
    programmingLanguages: ai?.programmingLanguages || [],
    frameworks: ai?.frameworks || [],
    databases: ai?.databases || [],
    tools: ai?.tools || [],
    yearsOfExperience: ai?.yearsOfExperience ?? null,
    experience: ai?.experience?.length ? ai.experience : resume.experience || [],
    education: ai?.education?.length ? ai.education : resume.education || [],
    projects: ai?.projects?.length ? ai.projects : resume.projects || [],
    certifications: ai?.certifications?.length ? ai.certifications : resume.certifications || [],
    achievements: ai?.achievements || [],
    summary: ai?.summary || resume.summary || '',
  };
}

/**
 * Return a cached job-specific AI evaluation or generate one with Gemini.
 * Never throws; quota/rate/timeout failures return an explicit fallback status.
 */
export async function resolveAiMatch({
  application,
  job,
  applicant,
  analysis,
  aiAnalysis,
  cvHash,
  jobHash,
  candidateSkills = [],
  cvText = '',
  forceAi = false,
  allowAi = true,
}) {
  const cached = plain(application?.ranking?.ai);
  const cacheValid =
    cached?.status === 'ok' &&
    cached.jobHash === jobHash &&
    cached.cvHash === cvHash &&
    !forceAi;

  if (cacheValid) return cached;

  if (analysis?.status !== 'ok') {
    return fallbackResult({
      status: 'skipped',
      message: analysis?.message || 'No readable CV text was available for AI analysis.',
      jobHash,
      cvHash,
    });
  }

  if (!allowAi) {
    return fallbackResult({
      status: 'disabled',
      message: 'Premium AI semantic ranking is not available for this account.',
      jobHash,
      cvHash,
    });
  }

  const runtime = getGeminiRuntimeStatus();
  if (!runtime.enabled) {
    return fallbackResult({
      status: 'disabled',
      message: 'Gemini API key is not configured; ranking uses local evidence-based scoring.',
      jobHash,
      cvHash,
    });
  }
  if (runtime.quotaCooldown) {
    return fallbackResult({
      status: 'quota_exceeded',
      message: `Gemini free-tier quota cooldown active for ${runtime.quotaCooldownSeconds}s; using local scoring and cached analysis.`,
      jobHash,
      cvHash,
    });
  }

  const profile = buildCandidateProfile({ applicant, analysis, aiAnalysis, candidateSkills });
  const result = await evaluateMatchWithGemini({ job, profile, cvText });

  if (!result.ok) {
    return fallbackResult({
      status: result.code,
      message: result.message,
      jobHash,
      cvHash,
      model: result.model || '',
    });
  }

  const data = result.data;
  const verifiedPreferred = validateAndNormalizeAiSkills(data.matchedPreferredSkills, cvText);
  const deterministicPreferred = calculateSkillMatch(job.preferredSkills || [], candidateSkills);
  const matchedPreferredSkills = deterministicPreferred.matchedSkills.filter((skill) =>
    verifiedPreferred.includes(skill)
  );

  const semanticScore = data.semanticRelevanceScore;
  return {
    status: 'ok',
    message: 'Semantic relevance assessed with Gemini.',
    model: result.model,
    jobHash,
    cvHash,
    version: AI_ANALYSIS_VERSION,
    // Flat score consumed by the deterministic scoring engine.
    semanticRelevanceScore: Number.isFinite(semanticScore) ? semanticScore : null,
    semanticRelevance: {
      available: Number.isFinite(semanticScore),
      score: Number.isFinite(semanticScore) ? semanticScore : 0,
      rationale: data.semanticRationale,
    },
    summary: data.summary,
    strengths: data.strengths,
    improvementAreas: data.improvementAreas,
    matchedPreferredSkills,
    calculatedAt: new Date(),
  };
}
