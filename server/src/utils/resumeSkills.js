import { createRequire } from 'module';
import fs from 'node:fs/promises';
import path from 'node:path';
import { uploadDir } from '../config/upload.js';
import { calculateMatch } from './matchScore.js';

const require = createRequire(import.meta.url);
let _pdfParse;
function getPdfParse() {
  if (_pdfParse === undefined) {
    try { _pdfParse = require('pdf-parse/lib/pdf-parse.js'); } catch { _pdfParse = null; }
  }
  return _pdfParse;
}

const normalize = (value) =>
  String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9+#. ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function safeResumePath(resumeUrl) {
  if (!resumeUrl || !String(resumeUrl).startsWith('/uploads/')) return null;
  const fileName = path.basename(String(resumeUrl));
  if (!fileName || fileName.includes('..') || fileName.includes('/') || fileName.includes('\\')) return null;
  const resolved = path.resolve(uploadDir, fileName);
  const base = path.resolve(uploadDir);
  if (!resolved.startsWith(base + path.sep)) return null;
  return resolved;
}

export async function extractResumeText(resumeUrl) {
  const filePath = safeResumePath(resumeUrl);
  if (!filePath) return '';
  const pdfParse = getPdfParse();
  if (!pdfParse) return '';
  try {
    const buffer = await fs.readFile(filePath);
    const parsed = await pdfParse(buffer);
    return String(parsed?.text || '');
  } catch {
    return '';
  }
}

// Returns required job skills that appear in the resume text.
export function skillsFromText(text, requiredSkills = []) {
  const haystack = ` ${normalize(text)} `;
  const found = [];
  for (const skill of requiredSkills) {
    const n = normalize(skill);
    if (!n) continue;
    const pattern = new RegExp(`(^|[^a-z0-9+#.])${escapeRegExp(n)}([^a-z0-9+#.]|$)`, 'i');
    if (pattern.test(haystack)) found.push(skill);
  }
  const seen = new Set();
  return found.filter((s) => {
    const k = normalize(s);
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

export async function scoreApplication({ jobSkills = [], profileSkills = [], resumeUrl = '' }) {
  const profileMatch = calculateMatch(jobSkills, profileSkills);

  const text = await extractResumeText(resumeUrl);
  const pdfSkills = text ? skillsFromText(text, jobSkills) : [];
  const pdfMatch = calculateMatch(jobSkills, pdfSkills);

  const norm = (v) => normalize(v);
  const matchedMap = new Map();
  [...profileMatch.matchedSkills, ...pdfMatch.matchedSkills].forEach((s) => {
    const k = norm(s);
    if (k && !matchedMap.has(k)) matchedMap.set(k, s);
  });

  const required = [...new Set((jobSkills || []).filter(Boolean))];
  const matchedKeys = new Set([...matchedMap.keys()]);
  const matchedSkills = required.filter((s) => matchedKeys.has(norm(s)));
  const missingSkills = required.filter((s) => !matchedKeys.has(norm(s)));
  const score = required.length ? Math.round((matchedSkills.length / required.length) * 100) : 100;

  return {
    score,
    matchedSkills,
    missingSkills,
    source: { profileScore: profileMatch.score, resumeScore: pdfMatch.score, resumeParsed: Boolean(text) },
  };
}
