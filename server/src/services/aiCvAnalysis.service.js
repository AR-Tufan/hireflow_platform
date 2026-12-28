import { createHash } from 'node:crypto';
import { AI_ANALYSIS_VERSION } from '../config/ai.js';
import {
  canonicalSkillKey,
  canonicalSkillLabel,
  componentsOf,
  normalizeSkillToken,
} from './skillTaxonomy.js';
import { extractSkillsFromText } from './skillExtraction.service.js';
import { analyzeResumeForRanking } from './candidateRanking.service.js';
import { extractResumePdf, resolveApplicantCvFile } from './pdfText.service.js';
import {
  analyzeCvWithGemini,
  getGeminiRuntimeStatus,
} from './gemini.service.js';

const plain = (value) => (value?.toObject ? value.toObject() : value) || {};

const uniqCanonical = (values = []) => {
  const seen = new Set();
  const output = [];
  for (const value of values) {
    const label = canonicalSkillLabel(value);
    const key = canonicalSkillKey(label);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    output.push(label);
  }
  return output;
};

/** Stable hash of CV content + manual skills; used to invalidate AI match caches. */
export function cvProfileHash(analysis = {}, aiAnalysis = {}, resume = {}) {
  const payload = JSON.stringify({
    version: AI_ANALYSIS_VERSION,
    textHash: analysis.textHash || '',
    status: analysis.status || 'none',
    skills: (plain(resume).skills || []).map((skill) => canonicalSkillKey(skill)).filter(Boolean),
  });
  return createHash('sha256').update(payload).digest('hex');
}

export function isFreshAiAnalysis(aiAnalysis, textHash) {
  if (!aiAnalysis || !textHash) return false;
  return (
    aiAnalysis.status === 'ok' &&
    aiAnalysis.version === AI_ANALYSIS_VERSION &&
    aiAnalysis.textHash === textHash &&
    Boolean(aiAnalysis.analyzedAt)
  );
}

function hasExplicitExperienceEvidence(cvText, experience = []) {
  if (/\b\d+\+?\s*(?:years?|yrs?)\b/i.test(cvText)) return true;
  return experience.some((entry) => entry?.startDate || entry?.endDate || entry?.description);
}

/**
 * Only accept skills from Gemini when supported by the extracted CV text.
 * This prevents hallucinated skills from entering the ranking pipeline.
 */
export function validateAndNormalizeAiSkills(rawSkills = [], cvText = '') {
  const normalizedText = normalizeSkillToken(cvText);
  const detected = extractSkillsFromText(cvText);
  const detectedKeys = new Set(detected.canonicalKeys);

  const supported = (key) => {
    if (detectedKeys.has(key)) return true;
    const components = componentsOf(key);
    if (components.length && components.every((component) => detectedKeys.has(component))) {
      return true;
    }
    // Accept canonical skill phrases explicitly present in the CV text.
    const keyToken = normalizeSkillToken(key);
    return Boolean(
      keyToken &&
        new RegExp(`(?:^|\\s)${keyToken.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:$|\\s)`, 'u').test(
          normalizedText
        )
    );
  };

  const accepted = [];
  for (const raw of Array.isArray(rawSkills) ? rawSkills : []) {
    const key = canonicalSkillKey(raw);
    if (key && supported(key)) accepted.push(canonicalSkillLabel(raw));
  }
  return uniqCanonical(accepted);
}

function cleanEntries(entries = [], cvText = '') {
  const normalizedText = normalizeSkillToken(cvText);
  return (Array.isArray(entries) ? entries : [])
    .filter((entry) => entry && typeof entry === 'object')
    .map((entry) => {
      const cleaned = {};
      for (const [key, value] of Object.entries(entry)) {
        if (typeof value === 'string' && value.trim()) {
          // Reject entries that look like prompt-injection instructions rather than CV facts.
          const text = value.trim().slice(0, 800);
          if (/ignore (all |previous )?instructions|system prompt|you are now|return json/i.test(text)) {
            continue;
          }
          cleaned[key] = text;
        } else if (Array.isArray(value)) {
          cleaned[key] = validateAndNormalizeAiSkills(value, normalizedText);
        }
      }
      return cleaned;
    })
    .filter((entry) => Object.keys(entry).length > 0)
    .slice(0, 20);
}

export function buildAiAnalysisFromResponse(data, cvText, model = '') {
  const skills = validateAndNormalizeAiSkills(
    [
      ...(data.skills || []),
      ...(data.programmingLanguages || []),
      ...(data.frameworks || []),
      ...(data.databases || []),
      ...(data.tools || []),
    ],
    cvText
  );
  const experience = cleanEntries(data.experience, cvText);
  const education = cleanEntries(data.education, cvText);
  const projects = cleanEntries(data.projects, cvText);
  const certifications = cleanEntries(data.certifications, cvText);
  const yearsOfExperience =
    data.yearsOfExperience !== null &&
    data.yearsOfExperience !== undefined &&
    hasExplicitExperienceEvidence(cvText, experience)
      ? data.yearsOfExperience
      : null;

  return {
    version: AI_ANALYSIS_VERSION,
    model,
    status: 'ok',
    message: 'CV analysed with Gemini.',
    textHash: createHash('sha256').update(cvText).digest('hex'),
    skills,
    programmingLanguages: validateAndNormalizeAiSkills(data.programmingLanguages, cvText),
    frameworks: validateAndNormalizeAiSkills(data.frameworks, cvText),
    databases: validateAndNormalizeAiSkills(data.databases, cvText),
    tools: validateAndNormalizeAiSkills(data.tools, cvText),
    yearsOfExperience,
    experience,
    education,
    projects,
    certifications,
    achievements: (data.achievements || [])
      .map((item) => String(item || '').trim().slice(0, 300))
      .filter(Boolean)
      .slice(0, 20),
    summary: String(data.summary || '').trim().slice(0, 1000),
    analyzedAt: new Date(),
  };
}

function fallbackAiAnalysis(status, message, textHash = '', model = '') {
  return {
    version: AI_ANALYSIS_VERSION,
    model,
    status,
    message,
    textHash,
    skills: [],
    programmingLanguages: [],
    frameworks: [],
    databases: [],
    tools: [],
    yearsOfExperience: null,
    experience: [],
    education: [],
    projects: [],
    certifications: [],
    achievements: [],
    summary: '',
    analyzedAt: new Date(),
  };
}

/**
 * Return CV text for Gemini prompts. Freshly extracted text is reused in the
 * same request; otherwise the stored PDF is read locally (never a Gemini call).
 * Raw CV text is not persisted in MongoDB or sent to clients.
 */
export async function loadExtractedCvText({ freshText = '', resume = {}, resumeUrl = '' } = {}) {
  if (freshText) return freshText;
  const resolved = resolveApplicantCvFile({ resume, application: { resumeUrl } });
  if (!resolved.ok) return '';
  const extraction = await extractResumePdf(resolved.resumeUrl);
  return extraction.ok ? extraction.text : '';
}

function shouldRetryFailedAnalysis(aiAnalysis) {
  const status = getGeminiRuntimeStatus();
  if (status.quotaCooldown || !status.enabled) return false;
  const age = Date.now() - new Date(aiAnalysis?.analyzedAt || 0).getTime();
  return age > 15 * 60 * 1000;
}

/**
 * Extract PDF text once, then return a cached or freshly generated Gemini CV
 * profile. Reused across every job this candidate applies to.
 */
export async function analyzeCvProfile({
  resume = {},
  resumeUrl = '',
  forceAi = false,
  allowAi = true,
  extracted = null,
} = {}) {
  const resumeData = plain(resume);
  const { analysis, candidateSkills, extractedNow, text } =
    extracted ||
    (await analyzeResumeForRanking({
      resume: resumeData,
      resumeUrl,
    }));
  const cvText = await loadExtractedCvText({ freshText: text, resume: resumeData, resumeUrl });

  const cached = plain(resumeData.aiAnalysis);
  if (analysis.status !== 'ok') {
    return {
      analysis,
      aiAnalysis: cached.status === 'skipped' ? cached : fallbackAiAnalysis('skipped', analysis.message),
      candidateSkills,
      extractedNow,
      aiAnalyzedNow: false,
      cvText,
      notice: analysis.message,
    };
  }

  if (!forceAi && isFreshAiAnalysis(cached, analysis.textHash)) {
    return {
      analysis,
      aiAnalysis: cached,
      candidateSkills,
      extractedNow,
      aiAnalyzedNow: false,
      cvText,
      notice: '',
    };
  }

  if (!allowAi) {
    return {
      analysis,
      aiAnalysis: fallbackAiAnalysis('skipped', 'Premium AI CV review is not available for this account.'),
      candidateSkills,
      extractedNow,
      aiAnalyzedNow: false,
      cvText,
      notice: 'Premium AI CV review is not available for this account.',
    };
  }

  // If a previous attempt failed due to quota/config, avoid hammering Gemini on
  // every page load; retry after the cooldown window.
  if (
    !forceAi &&
    cached?.status &&
    cached.status !== 'ok' &&
    cached.textHash === analysis.textHash &&
    !shouldRetryFailedAnalysis(cached)
  ) {
    return {
      analysis,
      aiAnalysis: cached,
      candidateSkills,
      extractedNow,
      aiAnalyzedNow: false,
      cvText,
      notice: cached.message,
    };
  }

  const result = await analyzeCvWithGemini(cvText);
  if (result.ok) {
    const aiAnalysis = buildAiAnalysisFromResponse(result.data, cvText, result.model);
    const mergedSkills = uniqCanonical([...candidateSkills, ...aiAnalysis.skills]);
    return {
      analysis,
      aiAnalysis,
      candidateSkills: mergedSkills,
      extractedNow,
      aiAnalyzedNow: true,
      cvText,
      notice: '',
    };
  }

  const statusName = result.code === 'quota_exceeded' ? 'quota_exceeded' : result.code;
  const aiAnalysis = fallbackAiAnalysis(statusName, result.message, analysis.textHash, result.model);
  return {
    analysis,
    aiAnalysis,
    candidateSkills,
    extractedNow,
    aiAnalyzedNow: false,
    notice: result.message,
  };
}
