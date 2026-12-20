import { calculateSkillMatch } from '../services/candidateRanking.service.js';
import { extractSkillsFromText } from '../services/skillExtraction.service.js';
import { extractResumePdf, extractResumeText } from '../services/pdfText.service.js';
import { canonicalSkillKey } from '../services/skillTaxonomy.js';

export { extractResumeText };

/** Detect every dictionary skill in CV text (not only required job skills). */
export function detectSkills(text = '') {
  return extractSkillsFromText(text);
}

/** Legacy helper: required skills that appear anywhere in the CV text. */
export function skillsFromText(text = '', requiredSkills = []) {
  const detected = extractSkillsFromText(text);
  const keys = new Set(detected.canonicalKeys);
  const seen = new Set();
  return (Array.isArray(requiredSkills) ? requiredSkills : []).filter((skill) => {
    const key = canonicalSkillKey(skill);
    if (!key || !keys.has(key) || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Legacy scoring helper kept for callers that do not need full ranking. */
export async function scoreApplication({ jobSkills = [], profileSkills = [], resumeUrl = '' }) {
  const extraction = await extractResumePdf(resumeUrl);
  const detected = extraction.ok
    ? extractSkillsFromText(extraction.text)
    : { labels: [], canonicalKeys: [], skillsSectionFound: false, headings: [] };

  const seen = new Set();
  const candidateSkills = [...(Array.isArray(profileSkills) ? profileSkills : []), ...detected.labels].filter(
    (skill) => {
      const key = canonicalSkillKey(skill);
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    }
  );

  const match = calculateSkillMatch(jobSkills, candidateSkills);
  const profileMatch = calculateSkillMatch(jobSkills, profileSkills);
  const resumeMatch = calculateSkillMatch(jobSkills, detected.labels);

  return {
    score: match.score,
    matchedSkills: match.matchedSkills,
    missingSkills: match.missingSkills,
    detectedSkills: detected.labels,
    extraction: {
      ok: extraction.ok,
      status: extraction.status,
      message: extraction.message,
      pageCount: extraction.pageCount,
    },
    source: {
      profileScore: profileMatch.score,
      resumeScore: extraction.ok ? resumeMatch.score : 0,
      resumeParsed: extraction.ok,
      status: extraction.status,
      message: extraction.message,
    },
  };
}
