import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { rankingConfig } from '../config/ranking.js';
import { uploadDir } from '../config/upload.js';

const require = createRequire(import.meta.url);
let cachedParser;

/**
 * pdf-parse v2 exposes a PDFParse class and understands modern PDF 1.5+
 * object/xref streams. Older v1 installs only expose a function. Supporting
 * both keeps existing deployments working while fixing extraction failures.
 */
function loadPdfParser() {
  if (cachedParser !== undefined) return cachedParser;

  try {
    const mod = require('pdf-parse');
    if (typeof mod?.PDFParse === 'function') {
      cachedParser = { kind: 'v2', PDFParse: mod.PDFParse };
      return cachedParser;
    }
  } catch {
    // Fall through to the legacy entry point.
  }

  try {
    const mod = require('pdf-parse/lib/pdf-parse.js');
    const fn = typeof mod === 'function' ? mod : mod?.default;
    if (typeof fn === 'function') {
      cachedParser = { kind: 'v1', parse: fn };
      return cachedParser;
    }
  } catch {
    // Reported by extractPdfBuffer as an unavailable parser.
  }

  cachedParser = null;
  return cachedParser;
}

export function isPdfBuffer(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 5) return false;
  return buffer.subarray(0, 5).toString('ascii') === '%PDF-';
}

export function normalizeExtractedText(text) {
  return String(text || '')
    .replace(/\r\n?/g, '\n')
    .replace(/\u0000/g, '')
    // Join words split by a hyphen at a line break ("Java-\nScript").
    .replace(/-\n\s*/g, '')
    .split('\n')
    .map((line) => line.replace(/[\t\u00a0 ]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function failure(status, message, details = {}) {
  return { ok: false, status, message, text: '', pageCount: 0, charCount: 0, ...details };
}

export function classifyPasswordOrEncryption(error) {
  const message = String(error?.message || error || '');
  return /password|encrypt|owner password|user password/i.test(message);
}

/**
 * Extract selectable text from a PDF buffer.
 * Returns a structured result so callers can distinguish scanned PDFs,
 * corrupted files and genuinely empty documents from a CV with no skills.
 */
export async function extractPdfBuffer(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    return failure('empty', 'The CV file is empty.');
  }
  if (!isPdfBuffer(buffer)) {
    return failure('unsupported', 'This file is not a valid PDF. Please upload a PDF CV.');
  }

  const parser = loadPdfParser();
  if (!parser) {
    return failure('unavailable', 'PDF text extraction is not available on the server.');
  }

  let rawText = '';
  let pageCount = 0;
  try {
    if (parser.kind === 'v2') {
      const instance = new parser.PDFParse(new Uint8Array(buffer));
      try {
        await instance.load();
        const data = await instance.getText();
        const pages = Array.isArray(data?.pages) ? data.pages : [];
        rawText = pages.length
          ? pages.map((page) => String(page?.text || '')).join('\n\n')
          : String(data?.text || '');
        pageCount = Number(data?.total || pages.length || 0);
      } finally {
        try {
          await instance.destroy();
        } catch {
          // Destroy is best-effort; parse errors are handled below.
        }
      }
    } else {
      const data = await parser.parse(buffer);
      rawText = String(data?.text || '');
      pageCount = Number(data?.numpages || 0);
    }
  } catch (error) {
    if (classifyPasswordOrEncryption(error)) {
      return failure(
        'password-protected',
        'This CV is password-protected. Please upload an unprotected PDF so its skills can be read.'
      );
    }
    return failure(
      'corrupted',
      'This CV could not be read. It may be corrupted or use an unsupported PDF format.'
    );
  }

  const text = normalizeExtractedText(rawText);
  const charCount = text.replace(/\s/g, '').length;

  if (!text || charCount === 0) {
    return failure(
      pageCount > 0 ? 'scanned' : 'empty',
      pageCount > 0
        ? 'This CV appears to be scanned or image-based and has no selectable text. OCR is required to read it.'
        : 'No text could be extracted from this CV.',
      { pageCount }
    );
  }

  if (charCount < rankingConfig.minExtractableChars) {
    return failure(
      'scanned',
      'This CV contains very little selectable text (it may be scanned or image-based). Upload a text-based PDF to enable skill matching.',
      { text, charCount, pageCount }
    );
  }

  return {
    ok: true,
    status: 'ok',
    message: 'CV text extracted successfully.',
    text,
    pageCount,
    charCount,
  };
}

/** Resolve a stored /uploads/ URL to a file inside the upload directory. */
export function safeResumePath(resumeUrl) {
  if (!resumeUrl || !String(resumeUrl).startsWith('/uploads/')) return null;
  const fileName = path.basename(String(resumeUrl));
  if (!fileName || fileName.includes('..') || fileName.includes('/') || fileName.includes('\\')) {
    return null;
  }
  const base = path.resolve(uploadDir);
  const resolved = path.resolve(base, fileName);
  if (!resolved.startsWith(`${base}${path.sep}`)) return null;
  return resolved;
}

function readableResumeFile(resumeUrl) {
  const filePath = safeResumePath(resumeUrl);
  if (!filePath) return false;
  try {
    return fsSync.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

/**
 * Resolve the CV file actually stored for an applicant.
 *
 * Application.resumeUrl is a denormalised snapshot taken at apply time. When a
 * seeker uploads a new CV, uploadResume deletes the previous file, so any
 * application still pointing at the old URL must fall back to the seeker's
 * current profile CV (the same file served by /api/users/me/resume/file).
 * Logs contain only sanitized status labels, never CV contents, keys or tokens.
 */
export function resolveApplicantCvFile({ resume = {}, application = {}, applicationId = '' } = {}) {
  const profile = resume?.toObject ? resume.toObject() : resume || {};
  const app = application?.toObject ? application.toObject() : application || {};
  const candidates = [
    { url: profile.resumeUrl, fileName: profile.resumeFileName, source: 'profile' },
    { url: app.resumeUrl, fileName: '', source: 'application' },
  ];
  const checked = new Set();
  const skipped = [];

  for (const candidate of candidates) {
    const url = String(candidate.url || '').trim();
    if (!url || checked.has(url)) continue;
    checked.add(url);

    if (!safeResumePath(url)) {
      skipped.push(`${candidate.source}:invalid-url`);
      continue;
    }
    if (!readableResumeFile(url)) {
      skipped.push(`${candidate.source}:file-missing`);
      continue;
    }

    if (skipped.length) {
      console.warn(
        `[cv] retrieval fallback application=${applicationId || 'unknown'} skipped=${skipped.join(',')} using=${candidate.source}`
      );
    }
    return {
      ok: true,
      resumeUrl: url,
      resumeFileName: candidate.fileName || path.basename(url),
      source: candidate.source,
      skipped,
    };
  }

  console.warn(
    `[cv] retrieval failure application=${applicationId || 'unknown'} reason=${checked.size ? 'stale_or_unreadable_file' : 'no_cv_reference'} checked=${skipped.join(',') || 'none'}`
  );
  return {
    ok: false,
    resumeUrl: '',
    resumeFileName: '',
    source: '',
    hasReference: checked.size > 0,
    skipped,
  };
}

export async function extractResumePdf(resumeUrl) {
  const filePath = safeResumePath(resumeUrl);
  if (!filePath) return failure('missing', 'No CV file is available for this application.');

  let buffer;
  try {
    buffer = await fs.readFile(filePath);
  } catch (error) {
    if (error?.code === 'ENOENT') return failure('missing', 'The CV file could not be found.');
    return failure('corrupted', 'The CV file could not be opened.');
  }
  const result = await extractPdfBuffer(buffer);
  if (!result.ok) {
    console.warn(`[cv] PDF extraction failure status=${result.status}`);
  }
  return result;
}

// Backwards-compatible helper used by older code paths.
export async function extractResumeText(resumeUrl) {
  const result = await extractResumePdf(resumeUrl);
  return result.ok ? result.text : '';
}
