// Configurable ranking weights. Values are percentages and may be overridden
// with environment variables without changing application code.
const numeric = (value, fallback) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
};

export const rankingConfig = {
  weights: {
    // Transparent hybrid scoring: deterministic evidence-based components
    // account for 90%, while Gemini semantic relevance contributes up to 10%.
    skills: numeric(process.env.RANKING_WEIGHT_SKILLS, 50),
    experience: numeric(process.env.RANKING_WEIGHT_EXPERIENCE, 20),
    education: numeric(process.env.RANKING_WEIGHT_EDUCATION, 10),
    projects: numeric(process.env.RANKING_WEIGHT_PROJECTS, 10),
    semantic: numeric(process.env.RANKING_WEIGHT_SEMANTIC, 10),
  },
  // A CV with fewer meaningful characters than this is treated as scanned or
  // unreadable instead of being silently scored as "no skills".
  minExtractableChars: numeric(process.env.CV_MIN_EXTRACTABLE_CHARS, 40),
};

export function activeWeightEntries() {
  return Object.entries(rankingConfig.weights).filter(([, weight]) => weight > 0);
}
