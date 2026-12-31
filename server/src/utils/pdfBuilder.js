/**
 * Minimal, dependency-free PDF 1.4 builder for HireFlow report exports.
 * Supports Helvetica text, vector shapes, tables and simple bar charts.
 * All strings are normalized to WinAnsi-safe ASCII so no font embedding is needed.
 */

const PAGE_WIDTH = 595.28;
const PAGE_HEIGHT = 841.89;
const MARGIN = 42;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2;

const COLORS = {
  indigo: [0.31, 0.27, 0.9],
  purple: [0.49, 0.23, 0.93],
  emerald: [0.06, 0.73, 0.51],
  amber: [0.96, 0.62, 0.04],
  sky: [0.05, 0.65, 0.91],
  red: [0.94, 0.27, 0.27],
  slate900: [0.06, 0.09, 0.16],
  slate600: [0.39, 0.45, 0.55],
  slate400: [0.69, 0.74, 0.8],
  slate100: [0.96, 0.97, 0.99],
  indigo50: [0.94, 0.95, 1],
  white: [1, 1, 1],
};

function asciiText(value) {
  return String(value ?? '')
    .replace(/[\u09F3]/g, 'BDT ')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function pdfEscape(text) {
  return asciiText(text).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function rgb(color) {
  return `${color[0]} ${color[1]} ${color[2]}`;
}

function approxWidth(text, size, bold = false) {
  return asciiText(text).length * size * (bold ? 0.56 : 0.52);
}

function wrapText(text, maxWidth, size, bold = false) {
  const words = asciiText(text).split(' ').filter(Boolean);
  const lines = [];
  let line = '';
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (approxWidth(candidate, size, bold) <= maxWidth || !line) {
      line = candidate;
    } else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines;
}

export class PdfBuilder {
  constructor({ title = 'HireFlow Report', subtitle = '' } = {}) {
    this.title = title;
    this.subtitle = subtitle;
    this.pages = [];
    this.stream = [];
    this.y = PAGE_HEIGHT - MARGIN;
    this.pageNumber = 0;
    this.startPage();
  }

  startPage() {
    if (this.stream.length) this.pages.push(this.stream.join('\n'));
    this.pageNumber += 1;
    this.stream = [];
    this.y = PAGE_HEIGHT - MARGIN;
    this.rect(0, PAGE_HEIGHT - 46, PAGE_WIDTH, 46, COLORS.indigo);
    this.text('HIREFLOW', MARGIN, PAGE_HEIGHT - 25, {
      size: 15,
      bold: true,
      color: COLORS.white,
    });
    this.text('Platform Analytics & Reports', MARGIN + 98, PAGE_HEIGHT - 24, {
      size: 9,
      color: [0.86, 0.86, 1],
    });
    this.text(`Page ${this.pageNumber}`, PAGE_WIDTH - MARGIN - 48, PAGE_HEIGHT - 24, {
      size: 8,
      color: [0.86, 0.86, 1],
    });
    this.y = PAGE_HEIGHT - 68;
  }

  ensure(neededHeight) {
    if (this.y - neededHeight < MARGIN + 24) this.startPage();
  }

  text(value, x, y, { size = 10, bold = false, color = COLORS.slate900 } = {}) {
    this.stream.push(
      `${rgb(color)} rg BT /${bold ? 'F2' : 'F1'} ${size} Tf 1 0 0 1 ${x.toFixed(2)} ${y.toFixed(2)} Tm (${pdfEscape(value)}) Tj ET`
    );
  }

  rect(x, y, width, height, { fill = COLORS.white, stroke = null, lineWidth = 0.6 } = {}) {
    const parts = [`${x.toFixed(2)} ${y.toFixed(2)} ${width.toFixed(2)} ${height.toFixed(2)} re`];
    if (fill) parts.push(`${rgb(fill)} rg f`);
    if (stroke) parts.push(`${rgb(stroke)} RG ${lineWidth} w S`);
    this.stream.push(parts.join(' '));
  }

  line(x1, y1, x2, y2, { color = COLORS.slate400, width = 0.6 } = {}) {
    this.stream.push(`${rgb(color)} RG ${width} w ${x1.toFixed(2)} ${y1.toFixed(2)} m ${x2.toFixed(2)} ${y2.toFixed(2)} l S`);
  }

  addTitle(title, metaLines = []) {
    this.ensure(100);
    this.text(title, MARGIN, this.y - 4, { size: 20, bold: true, color: COLORS.slate900 });
    this.y -= 28;
    if (this.subtitle) {
      this.text(this.subtitle, MARGIN, this.y, { size: 10, color: COLORS.slate600 });
      this.y -= 16;
    }
    for (const line of metaLines) {
      this.text(line, MARGIN, this.y, { size: 9, color: COLORS.slate600 });
      this.y -= 13;
    }
    this.y -= 8;
    this.line(MARGIN, this.y, PAGE_WIDTH - MARGIN, this.y, { color: COLORS.slate400 });
    this.y -= 18;
  }

  addSection(title) {
    this.ensure(46);
    this.rect(MARGIN, this.y - 16, 4, 18, { fill: COLORS.indigo });
    this.text(title, MARGIN + 12, this.y - 3, { size: 14, bold: true, color: COLORS.slate900 });
    this.y -= 30;
  }

  addSubheading(title) {
    this.ensure(28);
    this.text(title, MARGIN, this.y, { size: 11, bold: true, color: COLORS.indigo });
    this.y -= 17;
  }

  addParagraph(text, { size = 8.5, color = COLORS.slate600 } = {}) {
    const lines = wrapText(text, CONTENT_WIDTH, size);
    for (const line of lines) {
      this.ensure(14);
      this.text(line, MARGIN, this.y, { size, color });
      this.y -= 12;
    }
    this.y -= 4;
  }

  addStatCards(cards, columns = 3) {
    const gap = 10;
    const cardWidth = (CONTENT_WIDTH - gap * (columns - 1)) / columns;
    const cardHeight = 52;
    for (let i = 0; i < cards.length; i += columns) {
      const chunk = cards.slice(i, i + columns);
      this.ensure(cardHeight + 14);
      const top = this.y;
      chunk.forEach((card, index) => {
        const x = MARGIN + index * (cardWidth + gap);
        this.rect(x, top - cardHeight, cardWidth, cardHeight, {
          fill: COLORS.slate100,
          stroke: COLORS.slate400,
          lineWidth: 0.4,
        });
        const label = wrapText(card.label, cardWidth - 16, 7.5, true)[0] || '';
        const value = wrapText(card.value, cardWidth - 16, 14, true)[0] || '';
        this.text(label, x + 8, top - 15, { size: 7.5, bold: true, color: COLORS.slate600 });
        this.text(value, x + 8, top - 37, { size: 14, bold: true, color: COLORS.indigo });
      });
      this.y = top - cardHeight - 12;
    }
  }

  addTable(headers, rows, widths, { rowHeight = 19, fontSize = 8 } = {}) {
    if (!rows.length) {
      this.addParagraph('No records for the selected period.');
      return;
    }
    const drawHeader = () => {
      this.ensure(rowHeight + 8);
      this.rect(MARGIN, this.y - rowHeight, CONTENT_WIDTH, rowHeight, { fill: COLORS.indigo });
      let x = MARGIN;
      headers.forEach((header, i) => {
        this.text(header, x + 6, this.y - 13, { size: fontSize, bold: true, color: COLORS.white });
        x += widths[i] || CONTENT_WIDTH / headers.length;
      });
      this.y -= rowHeight;
    };
    drawHeader();
    rows.forEach((row, index) => {
      if (this.y - rowHeight < MARGIN + 24) {
        this.startPage();
        drawHeader();
      }
      if (index % 2 === 0) {
        this.rect(MARGIN, this.y - rowHeight, CONTENT_WIDTH, rowHeight, { fill: COLORS.slate100 });
      }
      let x = MARGIN;
      row.forEach((cell, i) => {
        const colWidth = widths[i] || CONTENT_WIDTH / row.length;
        const value = wrapText(cell, colWidth - 12, fontSize)[0] || '';
        this.text(value, x + 6, this.y - 13, { size: fontSize, color: COLORS.slate900 });
        x += colWidth;
      });
      this.y -= rowHeight;
    });
    this.y -= 12;
  }

  addHorizontalBars(title, items, { color = COLORS.indigo, unit = '' } = {}) {
    if (!items.length) return;
    this.ensure(28 + items.length * 20);
    this.addSubheading(title);
    const max = Math.max(1, ...items.map((item) => Number(item.value) || 0));
    const labelWidth = 150;
    const barMaxWidth = CONTENT_WIDTH - labelWidth - 90;
    for (const item of items) {
      const value = Number(item.value) || 0;
      const barColor = item.color || color;
      const y = this.y;
      this.text(String(item.label), MARGIN, y, { size: 8, color: COLORS.slate900 });
      this.rect(MARGIN + labelWidth, y - 9, barMaxWidth, 9, { fill: COLORS.slate100 });
      const barWidth = Math.max(value > 0 ? 2 : 0, (value / max) * barMaxWidth);
      if (barWidth > 0) this.rect(MARGIN + labelWidth, y - 9, barWidth, 9, { fill: barColor });
      this.text(`${value}${unit}`, MARGIN + labelWidth + barMaxWidth + 8, y, {
        size: 8,
        bold: true,
        color: COLORS.slate900,
      });
      this.y -= 20;
    }
    this.y -= 8;
  }

  addGroupedBarChart(title, { labels, series }) {
    if (!labels.length || !series.length) return;
    const chartHeight = 128;
    const legendHeight = 18;
    this.ensure(chartHeight + legendHeight + 36);
    this.addSubheading(title);

    const chartX = MARGIN + 30;
    const chartY = this.y - chartHeight;
    const chartWidth = CONTENT_WIDTH - 40;
    const max = Math.max(1, ...series.flatMap((s) => s.values.map((v) => Number(v) || 0)));
    const ticks = 4;
    for (let t = 0; t <= ticks; t += 1) {
      const gy = chartY + (chartHeight * t) / ticks;
      this.line(chartX, gy, chartX + chartWidth, gy, { color: COLORS.slate100, width: 0.6 });
      this.text(String(Math.round((max * (ticks - t)) / ticks)), MARGIN, gy - 3, {
        size: 7,
        color: COLORS.slate600,
      });
    }

    const groupWidth = chartWidth / labels.length;
    const barWidth = Math.max(2, Math.min(16, (groupWidth * 0.72) / series.length));
    const startOffset = (groupWidth - barWidth * series.length) / 2;

    labels.forEach((label, i) => {
      const groupX = chartX + i * groupWidth;
      series.forEach((s, sIndex) => {
        const value = Number(s.values[i]) || 0;
        const height = (value / max) * chartHeight;
        const bx = groupX + startOffset + sIndex * barWidth;
        if (height > 0) {
          this.rect(bx, chartY, barWidth - 1, Math.max(1.5, height), { fill: s.color });
        }
      });
      const shortLabel = wrapText(label, groupWidth - 2, 6.5)[0] || '';
      this.text(shortLabel, groupX + 2, chartY - 11, { size: 6.5, color: COLORS.slate600 });
    });

    this.y = chartY - 22;
    let legendX = MARGIN;
    for (const s of series) {
      this.rect(legendX, this.y - 7, 8, 8, { fill: s.color });
      this.text(s.name, legendX + 12, this.y, { size: 8, color: COLORS.slate600 });
      legendX += 35 + approxWidth(s.name, 8);
    }
    this.y -= 16;
  }

  addStackedDistribution(title, items) {
    const total = items.reduce((sum, item) => sum + (Number(item.value) || 0), 0);
    this.addSubheading(title);
    if (!total) {
      this.addParagraph('No data for the selected period.');
      return;
    }
    let x = MARGIN;
    for (const item of items) {
      const width = ((Number(item.value) || 0) / total) * CONTENT_WIDTH;
      if (width > 0) this.rect(x, this.y - 12, width, 12, { fill: item.color });
      x += width;
    }
    this.y -= 26;
    let legendX = MARGIN;
    for (const item of items) {
      this.rect(legendX, this.y - 7, 8, 8, { fill: item.color });
      this.text(
        `${item.label}: ${item.value} (${Math.round(((Number(item.value) || 0) / total) * 100)}%)`,
        legendX + 12,
        this.y,
        { size: 8, color: COLORS.slate600 }
      );
      legendX += 175;
      if (legendX > PAGE_WIDTH - MARGIN - 140) {
        legendX = MARGIN;
        this.y -= 14;
      }
    }
    this.y -= 16;
  }

  build() {
    this.pages.push(this.stream.join('\n'));
    const objects = [];
    const addObject = (body) => {
      objects.push(body);
      return objects.length;
    };
    const catalogId = addObject('<< /Type /Catalog /Pages 2 0 R >>');
    const pagesId = addObject('<< /Type /Pages /Kids [] /Count 0 >>');
    const helveticaId = addObject('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    const boldId = addObject('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');

    const pageIds = [];
    for (const content of this.pages) {
      const contentId = addObject(`<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`);
      const pageId = addObject(
        `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${PAGE_WIDTH.toFixed(2)} ${PAGE_HEIGHT.toFixed(2)}] ` +
          `/Resources << /Font << /F1 ${helveticaId} 0 R /F2 ${boldId} 0 R >> >> /Contents ${contentId} 0 R >>`
      );
      pageIds.push(pageId);
    }
    objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;

    let pdf = '%PDF-1.4\n';
    const offsets = [0];
    objects.forEach((body, index) => {
      offsets.push(Buffer.byteLength(pdf, 'latin1'));
      pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
    });
    const xrefStart = Buffer.byteLength(pdf, 'latin1');
    pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    for (let i = 1; i <= objects.length; i += 1) {
      pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
    }
    pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
    return Buffer.from(pdf, 'latin1');
  }
}

export { COLORS as PDF_COLORS };
