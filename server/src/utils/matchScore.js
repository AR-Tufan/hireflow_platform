import { calculateSkillMatch } from '../services/candidateRanking.service.js';

/**
 * Backwards-compatible helper. Skill comparison now goes through the shared
 * taxonomy, so "React" matches "React.js" and "JS" matches "JavaScript".
 */
export function calculateMatch(requiredSkills = [], candidateSkills = []) {
  const result = calculateSkillMatch(requiredSkills, candidateSkills);
  return {
    score: result.score,
    matchedSkills: result.matchedSkills,
    missingSkills: result.missingSkills,
  };
}
