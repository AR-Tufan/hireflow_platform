import { existsSync, mkdirSync } from 'node:fs';
import { unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { badRequest, notFound } from './apiError.js';

const MAX_FILE_SIZE = 5 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set(['application/pdf', 'image/jpeg', 'image/png']);
const STORED_NAME_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(pdf|jpg|png)$/;

export const verificationUploadDir = process.env.VERIFICATION_UPLOAD_DIR
  ? path.resolve(process.env.VERIFICATION_UPLOAD_DIR)
  : fileURLToPath(new URL('../../uploads/verification-documents/', import.meta.url));

mkdirSync(verificationUploadDir, { recursive: true });

function detectSignature(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 8) return null;

  const isPng = buffer
    .subarray(0, 8)
    .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (isPng) return { mimeType: 'image/png', extension: '.png' };

  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { mimeType: 'image/jpeg', extension: '.jpg' };
  }

  if (buffer.subarray(0, 5).toString('latin1') === '%PDF-') {
    return { mimeType: 'application/pdf', extension: '.pdf' };
  }

  return null;
}

function sanitizeOriginalName(name) {
  const base = path
    .basename(String(name || 'document'))
    .replace(/[^a-zA-Z0-9._\- ()]/g, '_')
    .replace(/^\.+/, '');
  return base.slice(0, 120) || 'document';
}

export async function storeVerificationDocument(file) {
  if (!file) throw badRequest('Please select a document to upload');
  if (!ALLOWED_MIME_TYPES.has(file.mimetype)) {
    throw badRequest('Only PDF, JPG, JPEG and PNG verification documents are accepted');
  }
  if (!Buffer.isBuffer(file.buffer) || file.buffer.length === 0) {
    throw badRequest('The uploaded document is empty');
  }
  if (file.size > MAX_FILE_SIZE || file.buffer.length > MAX_FILE_SIZE) {
    throw badRequest('Verification documents must be 5MB or smaller');
  }

  const detected = detectSignature(file.buffer);
  if (!detected) throw badRequest('The file signature does not match a supported document');
  if (detected.mimeType !== file.mimetype) {
    throw badRequest('The declared file type does not match the document content');
  }

  const storedName = `${randomUUID()}${detected.extension}`;
  await writeFile(path.join(verificationUploadDir, storedName), file.buffer, { flag: 'wx' });

  return {
    originalName: sanitizeOriginalName(file.originalname),
    storedName,
    mimeType: detected.mimeType,
    size: file.buffer.length,
  };
}

export function resolveDocumentFile(storedName) {
  if (typeof storedName !== 'string' || !STORED_NAME_PATTERN.test(storedName)) {
    throw notFound('Document not found');
  }

  const file = path.resolve(verificationUploadDir, storedName);
  const base = path.resolve(verificationUploadDir);
  if (!file.startsWith(`${base}${path.sep}`) || !existsSync(file)) {
    throw notFound('Document not found');
  }
  return file;
}

export async function deleteStoredDocument(storedName) {
  try {
    await unlink(resolveDocumentFile(storedName));
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
}

export function findVerificationDocument(company, documentId) {
  if (!company || !Array.isArray(company.verificationDocuments)) return null;
  return (
    company.verificationDocuments.find((doc) => String(doc._id) === String(documentId)) || null
  );
}

export function serializeDocument(doc) {
  const value = typeof doc?.toObject === 'function' ? doc.toObject() : doc;
  return {
    id: String(value._id),
    originalName: value.originalName,
    mimeType: value.mimeType,
    size: value.size,
    status: value.status || 'pending',
    rejectionReason: value.rejectionReason || '',
    reviewedAt: value.reviewedAt || null,
    uploadedAt: value.createdAt || null,
  };
}

export function sendVerificationDocumentFile(res, doc, download = false) {
  const file = resolveDocumentFile(doc?.storedName);
  const name = String(doc?.originalName || 'document')
    .replace(/["\\\r\n]/g, '_')
    .slice(0, 120) || 'document';

  res.setHeader('Content-Type', doc.mimeType);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Content-Security-Policy', 'sandbox');
  res.setHeader(
    'Content-Disposition',
    `${download ? 'attachment' : 'inline'}; filename="${name}"`
  );
  return res.sendFile(file);
}
