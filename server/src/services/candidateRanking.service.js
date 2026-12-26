import { createHash } from 'node:crypto';
import { activeWeightEntries, rankingConfig } from '../config/ranking.js';
import {
  canonicalSkillKey,
  canonicalSkillLabel,
  componentsOf,
  normalizeSkillToken,
  parentsOf,
  skillPattern,
} from './skillTaxonomy.js';
import { extractSkillsFromText } from './skillExtraction.service.js';
import { extractResumePdf, resolveApplicantCvFile } from './pdfText.service.js';

// Bump when the extraction/normalisation/scoring logic changes so cached
// rankings are recalculated even when the job requirements and CV are unchanged.
export const RANKING_ENGINE_VERSION = 4;

const plain = (value) => (value?.toObject ? value.toObject() : value) || {};

const uniqueByCanonical = (values = []) => {
  const seen = new Set();
  const output = [];
  for (const value of values) {
    const trimmed = String(value || '').trim();
    const key = canonicalSkillKey(trimmed);
    const label = canonicalSkillLabel(trimmed);
    if (!trimmed || !key || seen.has(key)) continue;
    seen.add(key);
    output.push({ label, key });
  }
  return output;
};

/** Compare job requirements with candidate skills using canonical skill keys. */
export function calculateSkillMatch(requiredSkills = [], candidateSkills = []) {
  const required = uniqueByCanonical(requiredSkills);
  const candidateKeys = new Set();
  for (const value of Array.isArray(candidateSkills) ? candidateSkills : []) {
    const key = canonicalSkillKey(value);
    if (key) candidateKeys.add(key);
    // A profile field can hold a phrase such as "word excel power point".
    // Dictionary detection splits it into the real, canonical skills.
    for (const detected of extractSkillsFromText(String(value || '')).canonicalKeys) {
      candidateKeys.add(detected);
    }
  }

  // A composite such as MERN Stack is satisfied when it is named directly or
  // when every one of its components is present. That also lets a single
  // component requirement match a candidate who wrote the stack name.
  const satisfiedComposites = new Set();
  for (const key of candidateKeys) {
    const components = componentsOf(key);
    if (components.length) {
      satisfiedComposites.add(key);
      if (components.every((component) => candidateKeys.has(component))) {
        satisfiedComposites.add(key);
      }
    }
    for (const parent of parentsOf(key)) {
      if (componentsOf(parent).every((component) => candidateKeys.has(component))) {
        satisfiedComposites.add(parent);
      }
    }
  }

  const isMatched = (requiredKey) =>
    candidateKeys.has(requiredKey) ||
    satisfiedComposites.has(requiredKey) ||
    parentsOf(requiredKey).some((parent) => satisfiedComposites.has(parent));

  const matched = required.filter((skill) => isMatched(skill.key));
  const missing = required.filter((skill) => !isMatched(skill.key));

  return {
    score: required.length ? Math.round((matched.length / required.length) * 100) : 100,
    matchedCount: matched.length,
    requiredCount: required.length,
    matchedSkills: matched.map((skill) => skill.label),
    missingSkills: missing.map((skill) => skill.label),
    matchedKeys: matched.map((skill) => skill.key),
    requiredKeys: required.map((skill) => skill.key),
  };
}

function textFromEntry(entry) {
  return [
    entry?.name,
    entry?.role,
    entry?.company,
    entry?.description,
    entry?.degree,
    entry?.field,
    entry?.school,
    entry?.issuer,
    entry?.link,
    ...(Array.isArray(entry?.skills) ? entry.skills : []),
  ]
    .filter(Boolean)
    .join(' ');
}

/**
 * Score how much of a resume section is relevant to the job. Returns null
 * when no reliable data is available, so the component can be omitted rather
 * than inventing a score or penalising the candidate.
 */
export function scoreRelevance(entries, skillKeys = []) {
  if (!Array.isArray(entries) || entries.length === 0) {
    return { available: false, score: null, relevantCount: 0, total: 0, items: [] };
  }
  const keys = [...new Set(skillKeys.filter(Boolean))];
  const items = [];
  for (const entry of entries) {
    const normalized = normalizeSkillToken(textFromEntry(entry));
    const matchedKeys = keys.filter((key) => skillPattern(key).test(normalized));
    items.push({
      entry,
      relevant: matchedKeys.length > 0,
      matchedKeys,
      title: entry?.role || entry?.name || entry?.degree || entry?.field || '',
    });
  }
  const relevantCount = items.filter((item) => item.relevant).length;
  return {
    available: true,
    score: Math.round((relevantCount / entries.length) * 100),
    relevantCount,
    total: entries.length,
    items,
  };
}

function jobContextKeys(job) {
  const keys = [];
  for (const skill of uniqueByCanonical([...(job?.skills || []), ...(job?.preferredSkills || [])])) {
    for (const key of [skill.key, ...componentsOf(skill.key), ...parentsOf(skill.key)]) {
      if (!keys.includes(key)) keys.push(key);
    }
  }
  const contextText = [job?.title, ...(Array.isArray(job?.requirements) ? job.requirements : [])]
    .filter(Boolean)
    .join(' ');
  for (const key of extractSkillsFromText(contextText).canonicalKeys) {
    if (!keys.includes(key)) keys.push(key);
  }
  return keys;
}

/**
 * Weighted ranking of one candidate for one job.
 * Missing components are dropped and the remaining weights are renormalised.
 * Gemini only supplies the semantic relevance component; all numerical scores
 * are computed here so results remain transparent and reproducible.
 */
export function rankApplication({
  job = {},
  candidateSkills = [],
  profile = {},
  analysis = null,
  aiMatch = null,
}) {
  const skillMatch = calculateSkillMatch(job?.skills || [], candidateSkills);
  const preferredMatch = calculateSkillMatch(job?.preferredSkills || [], candidateSkills);
  const contextKeys = jobContextKeys(job);

  const experience = scoreRelevance(plain(profile).experience, contextKeys);
  const projects = scoreRelevance(plain(profile).projects, contextKeys);
  const education = scoreRelevance(plain(profile).education, contextKeys);
  const semanticScore = Number(
    aiMatch?.semanticRelevanceScore ?? aiMatch?.semanticRelevance?.score
  );
  const semanticAvailable =
    aiMatch?.status === 'ok' &&
    Number.isFinite(semanticScore) &&
    semanticScore >= 0 &&
    semanticScore <= 100;

  activeWeightEntries();
  const definitions = [
    {
      key: 'skills',
      label: 'Required skill match',
      score: skillMatch.score,
      weight: rankingConfig.weights.skills,
      available: true,
      reason: skillMatch.requiredCount
        ? `${skillMatch.matchedCount} of ${skillMatch.requiredCount} required skills matched`
        : 'No required skills were specified; full credit is given by convention',
    },
    {
      key: 'experience',
      label: 'Relevant experience',
      score: experience.score,
      weight: rankingConfig.weights.experience,
      available: experience.available,
      reason: experience.available
        ? `${experience.relevantCount} of ${experience.total} experience entries mention job-relevant skills`
        : 'No experience information available; this component is excluded',
    },
    {
      key: 'education',
      label: 'Relevant education',
      score: education.score,
      weight: rankingConfig.weights.education,
      available: education.available && rankingConfig.weights.education > 0,
      reason:
        rankingConfig.weights.education === 0
          ? 'Education is shown but has no configured weight'
          : education.available
            ? `${education.relevantCount} of ${education.total} education entries mention job-relevant skills`
            : 'No education information available; this component is excluded',
    },
    {
      key: 'projects',
      label: 'Relevant projects',
      score: projects.score,
      weight: rankingConfig.weights.projects,
      available: projects.available,
      reason: projects.available
        ? `${projects.relevantCount} of ${projects.total} projects mention job-relevant skills`
        : 'No project information available; this component is excluded',
    },
    {
      key: 'semantic',
      label: 'Semantic relevance (AI)',
      score: semanticAvailable ? Math.round(semanticScore) : null,
      weight: rankingConfig.weights.semantic,
      available: semanticAvailable && rankingConfig.weights.semantic > 0,
      reason: semanticAvailable
        ? aiMatch.semanticRationale || 'Gemini semantic relevance assessment'
        : 'AI semantic relevance unavailable; this component is excluded and weights are renormalised',
    },
  ];

  const active = definitions.filter((item) => item.available && item.weight > 0);
  // A zero required-skill count still yields the skills component with score 100.
  const totalWeight = active.reduce((sum, item) => sum + item.weight, 0) || 1;

  const breakdown = active.map((item) => {
    const effectiveWeight = (item.weight / totalWeight) * 100;
    const contribution = (item.score * item.weight) / totalWeight;
    return {
      key: item.key,
      label: item.label,
      score: item.score,
      configuredWeight: item.weight,
      effectiveWeight: Math.round(effectiveWeight * 10) / 10,
      contribution: Math.round(contribution * 10) / 10,
      reason: item.reason,
    };
  });

  const overall = Math.round(breakdown.reduce((sum, item) => sum + item.contribution, 0));
  const explanation = breakdown.length
    ? breakdown
        .map(
          (item) =>
            `${item.label}: ${item.score}% x ${item.effectiveWeight}% = ${item.contribution}%`
        )
        .join('; ') + `. Overall score: ${overall}%.`
    : 'No scoring components were available.';

  return {
    overall,
    skillMatch,
    preferredMatch,
    matchedSkills: skillMatch.matchedSkills,
    missingSkills: skillMatch.missingSkills,
    breakdown,
    explanation,
    relevantExperience: experience.available
      ? { score: experience.score, relevantCount: experience.relevantCount, total: experience.total }
      : null,
    relevantProjects: projects.available
      ? { score: projects.score, relevantCount: projects.relevantCount, total: projects.total }
      : null,
    educationRelevance: education.available
      ? { score: education.score, relevantCount: education.relevantCount, total: education.total }
      : null,
    extraction: analysis
      ? { status: analysis.status, message: analysis.message, pageCount: analysis.pageCount || 0 }
      : null,
    calculatedAt: new Date(),
  };
}

/** Stable hash used to detect changed job requirements. */
export function jobSkillsHash(job = {}) {
  const payload = JSON.stringify({
    version: RANKING_ENGINE_VERSION,
    skills: (job.skills || []).map((skill) => String(skill).trim()),
    preferredSkills: (job.preferredSkills || []).map((skill) => String(skill).trim()),
    title: job.title || '',
    description: job.description || '',
    requirements: Array.isArray(job.requirements) ? job.requirements : [],
  });
  return createHash('sha256').update(payload).digest('hex');
}

function isFreshAnalysis(analysis, resume) {
  if (!analysis || !analysis.extractedAt) return false;
  // Cached skills from an older normalisation/taxonomy version must be rebuilt.
  if (analysis.version !== RANKING_ENGINE_VERSION) return false;

  // Never re-parse the same unreadable/scanned file on every ranking request.
  const uploadedAt = resume?.resumeUploadedAt ? new Date(resume.resumeUploadedAt) : null;
  const isCurrent = !uploadedAt || new Date(analysis.extractedAt) >= uploadedAt;
  if (!isCurrent) return false;

  if (analysis.status !== 'ok') return true;
  if (!Array.isArray(analysis.skills) || analysis.skills.length === 0) {
    // A valid CV may genuinely contain no skills, but only trust that when the
    // extraction itself succeeded and produced enough text.
    return Number(analysis.charCount || 0) >= rankingConfig.minExtractableChars;
  }
  return true;
}

/**
 * Reuse persisted extraction when the CV has not changed; otherwise parse the
 * PDF once and return the analysis for persistence by the caller.
 */
export async function analyzeResumeForRanking({ resume = {}, resumeUrl = '', extractedAnalysis = null }) {
  const resumeData = plain(resume);
  // Prefer the applicant's currently stored CV over a possibly stale
  // application snapshot (see resolveApplicantCvFile).
  const url = resolveApplicantCvFile({ resume: resumeData, application: { resumeUrl } }).resumeUrl;
  const cached = extractedAnalysis || resumeData.analysis;

  if (isFreshAnalysis(cached, resumeData)) {
    const candidateSkills = mergeSkills(resumeData.skills, cached.skills);
    return { analysis: cached, candidateSkills, extractedNow: false, text: '' };
  }

  const extraction = await extractResumePdf(url);
  let analysis;
  if (extraction.ok) {
    const detected = extractSkillsFromText(extraction.text);
    analysis = {
      version: RANKING_ENGINE_VERSION,
      status: 'ok',
      message: extraction.message,
      skills: detected.labels,
      canonicalKeys: detected.canonicalKeys,
      headings: detected.headings,
      pageCount: extraction.pageCount,
      charCount: extraction.charCount,
      textHash: createHash('sha256').update(extraction.text).digest('hex'),
      extractedAt: new Date(),
    };
  } else {
    analysis = {
      version: RANKING_ENGINE_VERSION,
      status: extraction.status,
      message: extraction.message,
      skills: [],
      canonicalKeys: [],
      headings: [],
      pageCount: extraction.pageCount || 0,
      charCount: extraction.charCount || 0,
      textHash: '',
      extractedAt: new Date(),
    };
  }

  return {
    analysis,
    candidateSkills: mergeSkills(resumeData.skills, analysis.skills),
    extractedNow: true,
    text: extraction.ok ? extraction.text : '',
  };
}

function mergeSkills(manualSkills = [], extractedSkills = []) {
  const seen = new Set();
  const output = [];
  const add = (value) => {
    const key = canonicalSkillKey(value);
    if (!key || seen.has(key)) return;
    seen.add(key);
    output.push(canonicalSkillLabel(value));
  };

  for (const value of [...(manualSkills || []), ...(extractedSkills || [])]) {
    const raw = String(value || '').trim();
    if (!raw) continue;
    const detected = extractSkillsFromText(raw).labels;
    if (detected.length) detected.forEach(add);
    else add(raw);
  }
  return output;
}

/** Deterministic ordering: score, matched requirement count, then stable id. */
export function compareRankedApplications(a, b) {
  const scoreA = Number(a?.ranking?.overall ?? a?.matchScore ?? 0);
  const scoreB = Number(b?.ranking?.overall ?? b?.matchScore ?? 0);
  if (scoreA !== scoreB) return scoreB - scoreA;
  const matchedA = Number(
    a?.ranking?.matchedCount ?? a?.ranking?.skillMatch?.matchedCount ?? 0
  );
  const matchedB = Number(
    b?.ranking?.matchedCount ?? b?.ranking?.skillMatch?.matchedCount ?? 0
  );
  if (matchedA !== matchedB) return matchedB - matchedA;
  return String(a?._id || '').localeCompare(String(b?._id || ''));
}

export function serializeRanking(result, hash, analysis, aiResult = null) {
  return {
    overall: result.overall,
    skillMatch: result.skillMatch.score,
    matchedCount: result.skillMatch.matchedCount,
    requiredCount: result.skillMatch.requiredCount,
    matchedSkills: result.matchedSkills,
    missingSkills: result.missingSkills,
    preferredSkills: {
      matched: result.preferredMatch?.matchedSkills || [],
      missing: result.preferredMatch?.missingSkills || [],
      matchedCount: result.preferredMatch?.matchedCount || 0,
      total: result.preferredMatch?.requiredCount || 0,
    },
    breakdown: result.breakdown,
    explanation: result.explanation,
    relevantExperience: result.relevantExperience
      ? { available: true, ...result.relevantExperience }
      : { available: false },
    relevantProjects: result.relevantProjects
      ? { available: true, ...result.relevantProjects }
      : { available: false },
    educationRelevance: result.educationRelevance
      ? { available: true, ...result.educationRelevance }
      : { available: false },
    extraction: {
      status: analysis?.status || 'none',
      message: analysis?.message || 'No CV was provided for this application.',
      pageCount: analysis?.pageCount || 0,
    },
    ai: aiResult
      ? {
          status: aiResult.status,
          message: aiResult.message || '',
          model: aiResult.model || '',
          jobHash: aiResult.jobHash || '',
          cvHash: aiResult.cvHash || '',
          semanticRelevance: aiResult.semanticRelevance || { available: false, score: 0, rationale: '' },
          summary: aiResult.summary || '',
          strengths: aiResult.strengths || [],
          improvementAreas: aiResult.improvementAreas || [],
          calculatedAt: aiResult.calculatedAt || new Date(),
        }
      : null,
    jobSkillsHash: hash,
    calculatedAt: result.calculatedAt,
  };
}
