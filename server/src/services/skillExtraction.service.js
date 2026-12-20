import {
  SKILL_ENTRIES,
  canonicalSkillKey,
  normalizeSkillToken,
  countSkillMatches,
} from './skillTaxonomy.js';

const KNOWN_SECTION_HEADINGS = new Set([
  'skills',
  'technical skills',
  'core competencies',
  'professional skills',
  'expertise',
  'technologies',
  'technical expertise',
  'tech stack',
  'competencies',
  'key skills',
  'skills and tools',
  'skills tools',
  'areas of expertise',
  'technical proficiencies',
  'tools and technologies',
  'tools technologies',
  'programming languages',
  'languages frameworks databases',
  'soft skills',
]);

// Generic business/soft words appear frequently in ordinary CV prose. They are
// only treated as skills when listed in a skills section or with explicit
// "skills/expertise/proficient" context.
const CONTEXTUAL_SKILLS = new Set([
  'Recruitment',
  'Sales',
  'Finance',
  'Accounting',
  'CRM',
  'ERP',
  'Project Management',
  'Digital Marketing',
  'SEO',
  'Content Marketing',
  'Social Media Marketing',
  'Email Marketing',
  'Customer Support',
  'Communication',
  'Leadership',
  'Teamwork',
  'Problem Solving',
  'Critical Thinking',
  'Time Management',
  'Adaptability',
  'Creativity',
  'Negotiation',
  'Presentation',
  'Mentoring',
]);

const CONTEXT_PHRASES = [
  'skills in',
  'skill in',
  'skills include',
  'skills',
  'expertise in',
  'proficient in',
  'knowledge of',
  'strong',
  'experienced in',
  'experience in',
  'competencies in',
];

const STANDALONE_JS_PATTERN = /(?<![\p{L}\p{N}#+])js(?![\p{L}\p{N}#+])/gu;
const FRAMEWORK_JS_PHRASES = ['react js', 'node js', 'express js', 'next js', 'vue js', 'nest js'];

function standaloneJsCount(text) {
  let count = (String(text || '').match(STANDALONE_JS_PATTERN) || []).length;
  for (const phrase of FRAMEWORK_JS_PHRASES) {
    count -= (String(text || '').match(new RegExp(phrase, 'g')) || []).length;
  }
  return Math.max(0, count);
}

function hasContextualEvidence(normalizedText, entry) {
  const aliases = [entry.canonical, ...entry.aliases].map(normalizeSkillToken).filter(Boolean);
  return aliases.some((alias) => {
    if (normalizedText.includes(`${alias} skills`)) return true;
    return CONTEXT_PHRASES.some((phrase) => normalizedText.includes(`${phrase} ${alias}`));
  });
}

function headingKey(line) {
  return normalizeSkillToken(
    String(line || '')
      .replace(/^[#*\s\-–•]+/, '')
      .replace(/:$/, '')
  );
}

function looksLikeHeading(line) {
  const clean = String(line || '').trim();
  if (!clean || clean.length > 60) return false;
  const key = headingKey(clean);
  if (KNOWN_SECTION_HEADINGS.has(key)) return true;
  if (/:$/.test(clean)) return true;
  const letters = clean.replace(/[^A-Za-z ]/g, '');
  return letters.length > 2 && letters.length < 45 && letters === letters.toUpperCase();
}

/**
 * Locate Skills-style sections with common heading variants. Text outside
 * these sections is still scanned later, so headings are a confidence boost,
 * not a requirement.
 */
export function findSkillSections(text) {
  const lines = String(text || '').split('\n');
  const sections = [];

  for (let index = 0; index < lines.length; index += 1) {
    const key = headingKey(lines[index]);
    if (!KNOWN_SECTION_HEADINGS.has(key)) continue;

    const collected = [String(lines[index])];
    let next = index + 1;
    while (next < lines.length && next - index <= 40) {
      const line = lines[next].trim();
      if (!line) {
        // A blank line followed by another heading ends the section.
        if (looksLikeHeading(lines[next + 1] || '')) break;
        next += 1;
        continue;
      }
      if (looksLikeHeading(line)) break;
      collected.push(line);
      next += 1;
    }

    sections.push({ heading: lines[index].trim(), text: collected.join('\n') });
    index = next - 1;
  }

  return sections;
}

/**
 * Extract technical and professional skills from CV text using the shared
 * taxonomy. Only dictionary terms are returned, which prevents random words
 * from being treated as skills.
 */
export function extractSkillsFromText(text) {
  const source = String(text || '');
  const normalized = normalizeSkillToken(source);
  const sections = findSkillSections(source);
  const sectionText = normalizeSkillToken(sections.map((section) => section.text).join(' '));
  const sectionKeys = new Set();

  const skills = [];
  for (const entry of SKILL_ENTRIES) {
    // "React.js" normalises to "react js"; the trailing "js" must not be
    // mistaken for a separate JavaScript skill.
    const isJavaScript = entry.key === 'javascript';
    const options = isJavaScript ? { exclude: ['js'] } : undefined;
    let occurrences = countSkillMatches(normalized, entry, options);
    let inSectionCount = countSkillMatches(sectionText, entry, options);
    if (isJavaScript) {
      occurrences += standaloneJsCount(normalized);
      inSectionCount += standaloneJsCount(sectionText);
    }
    if (CONTEXTUAL_SKILLS.has(entry.canonical) && inSectionCount === 0) {
      if (!hasContextualEvidence(normalized, entry)) continue;
    }
    if (inSectionCount > 0) {
      sectionKeys.add(entry.key);
      // Occurrences outside the section are still counted by countSkillMatches.
    }
    for (const pattern of entry.caseSensitivePatterns) {
      occurrences += (source.match(pattern) || []).length;
    }
    if (occurrences === 0) continue;
    skills.push({
      name: entry.canonical,
      key: entry.key,
      occurrences,
      inSkillsSection: inSectionCount > 0 || sectionKeys.has(entry.key),
    });
  }

  // Composite stacks are interchangeable with their individual technologies.
  // "MERN", "MERN stack" and all four MERN technologies imply the same skill.
  const detectedKeys = new Set(skills.map((skill) => skill.key));
  for (const entry of SKILL_ENTRIES) {
    if (!entry.components.length || detectedKeys.has(entry.key)) continue;
    const aliasCount = countSkillMatches(normalized, entry);
    const allComponentsFound = entry.components.every((key) => detectedKeys.has(key));
    if (!aliasCount && !allComponentsFound) continue;

    const sectionCount = countSkillMatches(sectionText, entry);
    skills.push({
      name: entry.canonical,
      key: entry.key,
      occurrences: aliasCount || 1,
      inSkillsSection:
        sectionCount > 0 || entry.components.every((key) => sectionKeys.has(key)),
    });
    detectedKeys.add(entry.key);
  }

  return {
    skills,
    canonicalKeys: skills.map((skill) => skill.key),
    labels: skills.map((skill) => skill.name),
    skillsSectionFound: sections.length > 0,
    headings: sections.map((section) => section.heading),
  };
}

/** Normalise skills that were entered manually in the seeker profile. */
export function extractSkillsFromProfile(profileSkills = []) {
  const seen = new Set();
  const skills = [];
  for (const value of Array.isArray(profileSkills) ? profileSkills : []) {
    const key = canonicalSkillKey(value);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    skills.push({
      name: canonicalSkillLabelFromKey(key),
      key,
      occurrences: 1,
      inSkillsSection: true,
    });
  }
  return skills;
}

function canonicalSkillLabelFromKey(key) {
  const entry = SKILL_ENTRIES.find((item) => item.key === key);
  return entry?.canonical || key;
}
