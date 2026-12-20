// Configurable ranking weights. Values are percentages and may be overridden
// with environment variables without changing application code.
const numeric = (value, fallback) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
};

export const rankingConfig = {
  weights: {
    // The default weights intentionally match the documented 70/20/10 split.
    skills: numeric(process.env.RANKING_WEIGHT_SKILLS, 70),
    experience: numeric(process.env.RANKING_WEIGHT_EXPERIENCE, 20),
    projects: numeric(process.env.RANKING_WEIGHT_PROJECTS, 10),
    // Education is optional. Set RANKING_WEIGHT_EDUCATION (for example 5) to
    // include it; when it is 0 the three default components are renormalised.
    education: numeric(process.env.RANKING_WEIGHT_EDUCATION, 0),
  },
  // A CV with fewer meaningful characters than this is treated as scanned or
  // unreadable instead of being silently scored as "no skills".
  minExtractableChars: numeric(process.env.CV_MIN_EXTRACTABLE_CHARS, 40),
};

export function activeWeightEntries() {
  return Object.entries(rankingConfig.weights).filter(([, weight]) => weight > 0);
}
