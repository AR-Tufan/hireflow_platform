import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  classifyPasswordOrEncryption,
  extractPdfBuffer,
  isPdfBuffer,
  normalizeExtractedText,
} from '../src/services/pdfText.service.js';

function pdfEscape(value) {
  return String(value).replace(/([\\()])/g, '\\$1');
}

/** Minimal, dependency-free PDF generator for deterministic extraction tests. */
function createPdf(pages = [['JavaScript', 'React.js']]) {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', ''];
  const kids = [];

  pages.forEach((lines) => {
    const pageNumber = objects.length + 1;
    const contentNumber = pageNumber + 1;
    kids.push(`${pageNumber} 0 R`);
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 FONT 0 R >> >> /Contents ${contentNumber} 0 R >>`
    );
    const content = `BT /F1 12 Tf 72 720 Td 14 TL ${lines
      .map((line) => `(${pdfEscape(line)}) Tj T*`)
      .join(' ')} ET`;
    objects.push(
      `<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`
    );
  });

  const fontNumber = objects.length + 1;
  objects[1] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${pages.length} >>`;
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  objects.forEach((object, index) => {
    objects[index] = String(object).replaceAll('FONT', String(fontNumber));
  });

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let index = 1; index <= objects.length; index += 1) {
    pdf += `${String(offsets[index]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(pdf, 'latin1');
}

describe('PDF text extraction', () => {
  it('extracts text from a standard text-based PDF', async () => {
    const result = await extractPdfBuffer(
      createPdf([['SUMMARY', 'Final-semester CSE student building MERN stack web applications']])
    );
    assert.equal(result.ok, true);
    assert.equal(result.status, 'ok');
    assert.match(result.text, /MERN stack web applications/);
    assert.ok(result.charCount > 0);
  });

  it('extracts text from every page of a multi-page PDF', async () => {
    const result = await extractPdfBuffer(
      createPdf([['SKILLS', 'JavaScript React'], ['EXPERIENCE', 'Node.js MongoDB Express.js']])
    );
    assert.equal(result.ok, true);
    assert.equal(result.pageCount, 2);
    assert.match(result.text, /JavaScript React/);
    assert.match(result.text, /Node\.js MongoDB Express\.js/);
  });

  it('normalises whitespace, bullets and hyphenated line breaks', () => {
    const text = normalizeExtractedText('Java-\nScript   \t React\r\n\r\n\r\n• Node.js');
    assert.equal(text, 'JavaScript React\n\n• Node.js');
  });

  it('reports image-only PDFs with no selectable text', async () => {
    const result = await extractPdfBuffer(createPdf([['']]));
    assert.equal(result.ok, false);
    assert.equal(result.status, 'scanned');
    assert.match(result.message, /image-based|scanned/i);
  });

  it('rejects corrupted and unsupported files gracefully', async () => {
    const empty = await extractPdfBuffer(Buffer.alloc(0));
    assert.equal(empty.status, 'empty');

    const unsupported = await extractPdfBuffer(Buffer.from('not a pdf at all'));
    assert.equal(unsupported.status, 'unsupported');
    assert.equal(isPdfBuffer(Buffer.from('not a pdf at all')), false);

    const corrupted = await extractPdfBuffer(Buffer.from('%PDF-1.4\nbroken content', 'latin1'));
    assert.equal(corrupted.ok, false);
    assert.ok(['corrupted', 'scanned', 'empty'].includes(corrupted.status));
  });

  it('recognises password-protected PDF errors', () => {
    assert.equal(classifyPasswordOrEncryption(new Error('PasswordException: password required')), true);
    assert.equal(classifyPasswordOrEncryption(new Error('Invalid PDF structure')), false);
  });
});
