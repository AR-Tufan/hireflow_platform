const normalize = (value) => String(value).toLowerCase().replace(/[^a-z0-9+#.]/g, '');

export function calculateMatch(requiredSkills = [], candidateSkills = []) {
  const required = [...new Set(requiredSkills.map(normalize).filter(Boolean))];
  const candidate = new Set(candidateSkills.map(normalize).filter(Boolean));

  const matchedSkills = required.filter((skill) => candidate.has(skill));
  const missingSkills = required.filter((skill) => !candidate.has(skill));
  const score = required.length
    ? Math.round((matchedSkills.length / required.length) * 100)
    : 100;

  return { score, matchedSkills, missingSkills };
}
