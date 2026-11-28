import type { PDFFont, PDFPage, PDFDocument } from 'pdf-lib';
import type { DocBlock, DocInlineRun } from './documentAst';

export interface PdfWriteOptions {
  pageSize?: 'A4' | 'Letter';
  orientation?: 'portrait' | 'landscape' | 'auto';
  title?: string;
  showPageNumbers?: boolean;
}

const PAGE_DIMENSIONS = {
  A4: { width: 595.28, height: 841.89 },
  Letter: { width: 612, height: 792 },
};

function canEncodeWinAnsi(font: PDFFont, text: string): boolean {
  try {
    font.encodeText(text);
    return true;
  } catch {
    return false;
  }
}

function sanitizeWinAnsiFallback(font: PDFFont, text: string): string {
  let out = '';
  for (const ch of text) {
    out += canEncodeWinAnsi(font, ch) ? ch : '?';
  }
  return out;
}

function wrapTextToLines(
  text: string,
  font: PDFFont,
  fontSize: number,
  maxWidth: number
): string[] {
  const safeMax = Math.max(40, maxWidth);
  const measure = (s: string) => {
    try {
      return font.widthOfTextAtSize(s, fontSize);
    } catch {
      return s.length * fontSize * 0.52;
    }
  };

  const result: string[] = [];
  const rawParagraphs = text.split('\n');

  for (const raw of rawParagraphs) {
    if (!raw.trim()) {
      result.push('');
      continue;
    }
    const words = raw.split(/\s+/);
    let current = '';

    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (measure(candidate) <= safeMax) {
        current = candidate;
      } else {
        if (current) {
          result.push(current);
        }
        // Handle single very long tokens
        if (measure(word) > safeMax) {
          let chunk = '';
          for (const ch of word) {
            if (measure(chunk + ch) > safeMax && chunk) {
              result.push(chunk);
              chunk = ch;
            } else {
              chunk += ch;
            }
          }
          current = chunk;
        } else {
          current = word;
        }
      }
    }
    if (current) {
      result.push(current);
    }
  }

  return result;
}

/**
 * Renders non-WinAnsi Unicode text lines onto a crisp 2x high-DPI transparent PNG
 * using native browser fonts (supports Devanagari, CJK, Arabic, emojis offline).
 */
async function renderUnicodeLineToPngBytes(
  line: string,
  fontSizePt: number,
  maxWidthPt: number,
  colorHex: string,
  isBold: boolean,
  isItalic: boolean
): Promise<{ bytes: Uint8Array; widthPt: number; heightPt: number } | null> {
  if (typeof document === 'undefined') return null;

  try {
    const scale = 2;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    const fontFamily = 'system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", sans-serif';
    const fontDecl = `${isItalic ? 'italic ' : ''}${isBold ? 'bold ' : ''}${fontSizePt * scale}px ${fontFamily}`;
    ctx.font = fontDecl;

    const measuredPx = Math.ceil(ctx.measureText(line).width);
    const widthPx = Math.max(4, Math.min(Math.ceil(maxWidthPt * scale), measuredPx + 8));
    const heightPx = Math.ceil(fontSizePt * 1.45 * scale);

    canvas.width = widthPx;
    canvas.height = heightPx;

    const drawCtx = canvas.getContext('2d');
    if (!drawCtx) return null;
    drawCtx.font = fontDecl;
    drawCtx.fillStyle = colorHex;
    drawCtx.textBaseline = 'middle';
    drawCtx.fillText(line, 0, heightPx / 2);

    const pngBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/png')
    );
    if (!pngBlob) return null;

    const bytes = new Uint8Array(await pngBlob.arrayBuffer());
    return {
      bytes,
      widthPt: widthPx / scale,
      heightPt: heightPx / scale,
    };
  } catch {
    return null;
  }
}

async function decodeImageDataUrlForPdf(dataUrl: string): Promise<{
  bytes: Uint8Array;
  format: 'png' | 'jpg';
  width: number;
  height: number;
} | null> {
  const match = dataUrl.match(/^data:image\/([a-zA-Z0-9+.-]+);base64,(.*)$/);
  if (!match) return null;
  const sub = match[1].toLowerCase();

  // Convert SVG/WebP/BMP/GIF to PNG via Canvas if not native PNG/JPEG
  if (sub !== 'png' && sub !== 'jpeg' && sub !== 'jpg') {
    if (typeof Image !== 'undefined' && typeof document !== 'undefined') {
      try {
        const converted = await new Promise<{ bytes: Uint8Array; w: number; h: number } | null>(
          (resolve) => {
            const img = new Image();
            img.onload = () => {
              const canvas = document.createElement('canvas');
              canvas.width = img.naturalWidth || 400;
              canvas.height = img.naturalHeight || 300;
              const ctx = canvas.getContext('2d');
              if (!ctx) {
                resolve(null);
                return;
              }
              ctx.drawImage(img, 0, 0);
              canvas.toBlob(async (b) => {
                if (!b) {
                  resolve(null);
                  return;
                }
                resolve({
                  bytes: new Uint8Array(await b.arrayBuffer()),
                  w: canvas.width,
                  h: canvas.height,
                });
              }, 'image/png');
            };
            img.onerror = () => resolve(null);
            img.src = dataUrl;
          }
        );
        if (converted) {
          return { bytes: converted.bytes, format: 'png', width: converted.w, height: converted.h };
        }
      } catch {
        return null;
      }
    }
    return null;
  }

  const base64 = match[2];
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return {
    bytes,
    format: sub === 'png' ? 'png' : 'jpg',
    width: 600,
    height: 400,
  };
}

/**
 * Converts a DocBlock AST into a paginated, selectable-text PDF Blob using pdf-lib.
 * Automatically falls back per-line to high-DPI Canvas glyph rendering when non-WinAnsi
 * characters (e.g. Devanagari, emoji, Asian scripts) are encountered.
 */
export async function blocksToPdf(
  blocks: DocBlock[],
  options: PdfWriteOptions = {}
): Promise<Blob> {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');

  const pdfDoc = await PDFDocument.create();
  if (options.title) {
    pdfDoc.setTitle(options.title);
  }
  pdfDoc.setCreator('Imago Studio');

  const helvetica = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const helveticaBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const helveticaOblique = await pdfDoc.embedFont(StandardFonts.HelveticaOblique);
  const courier = await pdfDoc.embedFont(StandardFonts.Courier);

  // Auto-select landscape if document starts/mostly contains wide tables
  const hasWideTable = blocks.some((b) => b.type === 'table' && b.headers.length > 6);
  const useLandscape =
    options.orientation === 'landscape' || (options.orientation === 'auto' && hasWideTable);

  const baseDims = PAGE_DIMENSIONS[options.pageSize || 'A4'];
  const pageWidth = useLandscape ? baseDims.height : baseDims.width;
  const pageHeight = useLandscape ? baseDims.width : baseDims.height;

  const margin = 48;
  const bottomMargin = 48;
  const contentWidth = pageWidth - margin * 2;

  let page: PDFPage = pdfDoc.addPage([pageWidth, pageHeight]);
  let cursorY = pageHeight - margin;

  const ensureSpace = (neededPt: number) => {
    if (cursorY - neededPt < bottomMargin) {
      page = pdfDoc.addPage([pageWidth, pageHeight]);
      cursorY = pageHeight - margin;
    }
  };

  const drawTextLine = async (
    text: string,
    x: number,
    y: number,
    fontSize: number,
    font: PDFFont,
    colorRgb: [number, number, number],
    maxW: number,
    isBold = false,
    isItalic = false
  ) => {
    if (!text) return;

    if (canEncodeWinAnsi(font, text)) {
      page.drawText(text, {
        x,
        y,
        size: fontSize,
        font,
        color: rgb(colorRgb[0], colorRgb[1], colorRgb[2]),
      });
      return;
    }

    // Unicode fallback via Canvas image strip
    const hex = `#${colorRgb
      .map((c) => Math.round(c * 255).toString(16).padStart(2, '0'))
      .join('')}`;
    const strip = await renderUnicodeLineToPngBytes(text, fontSize, maxW, hex, isBold, isItalic);
    if (strip) {
      try {
        const embedded = await pdfDoc.embedPng(strip.bytes);
        page.drawImage(embedded, {
          x,
          y: y - fontSize * 0.2,
          width: strip.widthPt,
          height: strip.heightPt,
        });
        return;
      } catch {
        // Fallback cleanly in mock/jsdom environments where Canvas mock isn't valid PNG bytes
      }
    }

    page.drawText(sanitizeWinAnsiFallback(font, text), {
      x,
      y,
      size: fontSize,
      font,
      color: rgb(colorRgb[0], colorRgb[1], colorRgb[2]),
    });
  };

  const pickRunFont = (runs: DocInlineRun[]) => {
    const anyBold = runs.some((r) => r.bold);
    const anyItalic = runs.some((r) => r.italic);
    const anyCode = runs.some((r) => r.code);
    if (anyCode && runs.length === 1) return { font: courier, bold: false, italic: false };
    if (anyBold) return { font: helveticaBold, bold: true, italic: false };
    if (anyItalic) return { font: helveticaOblique, bold: false, italic: true };
    return { font: helvetica, bold: false, italic: false };
  };

  for (const block of blocks) {
    switch (block.type) {
      case 'heading': {
        const sizeMap = { 1: 20, 2: 15.5, 3: 13, 4: 11.5 } as const;
        const size = sizeMap[block.level];
        const lineHeight = size * 1.38;
        const plain = block.runs.map((r) => r.text).join('');
        const lines = wrapTextToLines(plain, helveticaBold, size, contentWidth);

        cursorY -= block.level === 1 ? 8 : 6;
        ensureSpace(lineHeight * Math.min(2, lines.length) + 8);

        for (const line of lines) {
          ensureSpace(lineHeight);
          cursorY -= size;
          await drawTextLine(line, margin, cursorY, size, helveticaBold, [0.06, 0.06, 0.08], contentWidth, true, false);
          cursorY -= lineHeight - size;
        }

        if (block.level === 1) {
          page.drawLine({
            start: { x: margin, y: cursorY + 2 },
            end: { x: pageWidth - margin, y: cursorY + 2 },
            thickness: 0.75,
            color: rgb(0.82, 0.82, 0.85),
          });
          cursorY -= 6;
        } else {
          cursorY -= 4;
        }
        break;
      }

      case 'paragraph': {
        const fontSize = 10.8;
        const lineHeight = 16;
        const { font, bold, italic } = pickRunFont(block.runs);
        const plain = block.runs.map((r) => r.text).join('');
        const lines = wrapTextToLines(plain, font, fontSize, contentWidth);

        for (const line of lines) {
          ensureSpace(lineHeight);
          cursorY -= fontSize;
          if (line) {
            await drawTextLine(line, margin, cursorY, fontSize, font, [0.15, 0.15, 0.18], contentWidth, bold, italic);
          }
          cursorY -= lineHeight - fontSize;
        }
        cursorY -= 6;
        break;
      }

      case 'listItem': {
        const fontSize = 10.8;
        const lineHeight = 15.5;
        const { font, bold, italic } = pickRunFont(block.runs);
        const prefix = block.ordered ? `${block.index || 1}. ` : '•  ';
        const indent = 16;
        const plain = block.runs.map((r) => r.text).join('');
        const lines = wrapTextToLines(plain, font, fontSize, contentWidth - indent);

        for (let i = 0; i < lines.length; i++) {
          ensureSpace(lineHeight);
          cursorY -= fontSize;
          if (i === 0) {
            await drawTextLine(prefix, margin + 2, cursorY, fontSize, helveticaBold, [0.25, 0.25, 0.3], indent, true, false);
          }
          if (lines[i]) {
            await drawTextLine(
              lines[i],
              margin + indent,
              cursorY,
              fontSize,
              font,
              [0.15, 0.15, 0.18],
              contentWidth - indent,
              bold,
              italic
            );
          }
          cursorY -= lineHeight - fontSize;
        }
        cursorY -= 3;
        break;
      }

      case 'blockquote': {
        const fontSize = 10.5;
        const lineHeight = 15.5;
        const indent = 18;
        const plain = block.runs.map((r) => r.text).join('');
        const lines = wrapTextToLines(plain, helveticaOblique, fontSize, contentWidth - indent - 6);
        const blockHeight = Math.max(lineHeight, lines.length * lineHeight);

        ensureSpace(Math.min(blockHeight, lineHeight * 3));
        const startY = cursorY;

        for (const line of lines) {
          if (cursorY - lineHeight < bottomMargin) {
            page.drawLine({
              start: { x: margin + 4, y: startY },
              end: { x: margin + 4, y: cursorY },
              thickness: 2.5,
              color: rgb(0.55, 0.55, 0.6),
            });
            page = pdfDoc.addPage([pageWidth, pageHeight]);
            cursorY = pageHeight - margin;
          }
          cursorY -= fontSize;
          await drawTextLine(line, margin + indent, cursorY, fontSize, helveticaOblique, [0.35, 0.35, 0.4], contentWidth - indent, false, true);
          cursorY -= lineHeight - fontSize;
        }

        page.drawLine({
          start: { x: margin + 4, y: startY - 2 },
          end: { x: margin + 4, y: cursorY + 3 },
          thickness: 2.5,
          color: rgb(0.55, 0.55, 0.6),
        });
        cursorY -= 6;
        break;
      }

      case 'codeBlock': {
        const fontSize = 9;
        const lineHeight = 13;
        const padding = 8;
        const wrapped: string[] = [];
        for (const rawLine of block.text.split('\n')) {
          wrapped.push(...wrapTextToLines(rawLine || ' ', courier, fontSize, contentWidth - padding * 2));
        }

        cursorY -= 2;
        for (const line of wrapped) {
          ensureSpace(lineHeight + 4);
          page.drawRectangle({
            x: margin,
            y: cursorY - lineHeight + 2,
            width: contentWidth,
            height: lineHeight,
            color: rgb(0.95, 0.95, 0.96),
          });
          cursorY -= fontSize + 1;
          await drawTextLine(line, margin + padding, cursorY, fontSize, courier, [0.12, 0.12, 0.15], contentWidth - padding * 2);
          cursorY -= lineHeight - fontSize - 1;
        }
        cursorY -= 8;
        break;
      }

      case 'table': {
        const colCount = Math.max(block.headers.length, ...block.rows.map((r) => r.length), 1);
        const colWidth = contentWidth / colCount;
        const cellPadX = 6;
        const cellPadY = 5;
        const fontSize = colCount > 7 ? 8 : 9.2;
        const lineHeight = fontSize * 1.32;

        const drawTableRow = async (cells: string[], isHeader: boolean, rowIdx: number) => {
          const cellFont = isHeader ? helveticaBold : helvetica;
          const wrappedCells = Array.from({ length: colCount }, (_, c) =>
            wrapTextToLines(cells[c] ?? '', cellFont, fontSize, Math.max(24, colWidth - cellPadX * 2))
          );
          const maxLines = Math.max(1, ...wrappedCells.map((lines) => lines.length));
          const rowHeight = maxLines * lineHeight + cellPadY * 2;

          if (cursorY - rowHeight < bottomMargin) {
            page = pdfDoc.addPage([pageWidth, pageHeight]);
            cursorY = pageHeight - margin;
            if (!isHeader && block.headers.length > 0) {
              await drawTableRow(block.headers, true, -1);
            }
          }

          const rowTopY = cursorY;
          const fillColor = isHeader
            ? rgb(0.9, 0.91, 0.93)
            : rowIdx % 2 === 1
            ? rgb(0.97, 0.97, 0.98)
            : rgb(1, 1, 1);

          page.drawRectangle({
            x: margin,
            y: rowTopY - rowHeight,
            width: contentWidth,
            height: rowHeight,
            color: fillColor,
            borderColor: rgb(0.8, 0.8, 0.84),
            borderWidth: 0.6,
          });

          for (let c = 0; c < colCount; c++) {
            const cellX = margin + c * colWidth;
            if (c > 0) {
              page.drawLine({
                start: { x: cellX, y: rowTopY },
                end: { x: cellX, y: rowTopY - rowHeight },
                thickness: 0.5,
                color: rgb(0.84, 0.84, 0.87),
              });
            }
            const lines = wrappedCells[c];
            let lineY = rowTopY - cellPadY - fontSize;
            for (const line of lines) {
              if (line) {
                await drawTextLine(
                  line,
                  cellX + cellPadX,
                  lineY,
                  fontSize,
                  cellFont,
                  isHeader ? [0.07, 0.07, 0.1] : [0.18, 0.18, 0.22],
                  colWidth - cellPadX * 2,
                  isHeader,
                  false
                );
              }
              lineY -= lineHeight;
            }
          }

          cursorY -= rowHeight;
        };

        if (block.headers.length > 0) {
          await drawTableRow(block.headers, true, -1);
        }
        for (let r = 0; r < block.rows.length; r++) {
          await drawTableRow(block.rows[r], false, r);
        }
        cursorY -= 10;
        break;
      }

      case 'image': {
        const decoded = await decodeImageDataUrlForPdf(block.dataUrl);
        if (decoded) {
          try {
            const embedded =
              decoded.format === 'png'
                ? await pdfDoc.embedPng(decoded.bytes)
                : await pdfDoc.embedJpg(decoded.bytes);

            const natW = embedded.width || block.width || 400;
            const natH = embedded.height || block.height || 300;
            const scale = Math.min(1, contentWidth / natW, (pageHeight - bottomMargin * 2 - 20) / natH);
            const drawW = natW * scale;
            const drawH = natH * scale;

            ensureSpace(drawH + 12);
            cursorY -= drawH;
            page.drawImage(embedded, {
              x: margin + (contentWidth - drawW) / 2,
              y: cursorY,
              width: drawW,
              height: drawH,
            });
            cursorY -= 10;
          } catch {
            // Skip invalid image buffers cleanly
          }
        }
        break;
      }

      case 'hr': {
        ensureSpace(14);
        cursorY -= 6;
        page.drawLine({
          start: { x: margin, y: cursorY },
          end: { x: pageWidth - margin, y: cursorY },
          thickness: 0.75,
          color: rgb(0.8, 0.8, 0.84),
        });
        cursorY -= 8;
        break;
      }

      case 'pageBreak': {
        page = pdfDoc.addPage([pageWidth, pageHeight]);
        cursorY = pageHeight - margin;
        break;
      }
    }
  }

  // Add subtle page footer numbers when requested and multi-page
  if (options.showPageNumbers !== false) {
    const pages = pdfDoc.getPages();
    const total = pages.length;
    pages.forEach((p, idx) => {
      const label = `Page ${idx + 1} of ${total}`;
      const textWidth = helvetica.widthOfTextAtSize(label, 8.5);
      p.drawText(label, {
        x: (p.getWidth() - textWidth) / 2,
        y: 22,
        size: 8.5,
        font: helvetica,
        color: rgb(0.5, 0.5, 0.55),
      });
    });
  }

  const saved = await pdfDoc.save();
  return new Blob([saved as unknown as BlobPart], { type: 'application/pdf' });
}

/**
 * Merges multiple PDF files and/or image files into a single multi-page PDF document.
 */
export async function mergeFilesToPdf(
  items: { blob: Blob; kind: 'pdf' | 'image'; name: string }[]
): Promise<{ blob: Blob; pageCount: number }> {
  const { PDFDocument } = await import('pdf-lib');
  const merged = await PDFDocument.create();
  merged.setCreator('Imago Studio');

  const copyImageToPdf = async (doc: PDFDocument, imgBlob: Blob) => {
    const arrayBuffer = await imgBlob.arrayBuffer();
    const bytes = new Uint8Array(arrayBuffer);
    const mime = imgBlob.type.toLowerCase();

    let embedded;
    if (mime.includes('png')) {
      embedded = await doc.embedPng(bytes);
    } else if (mime.includes('jpeg') || mime.includes('jpg')) {
      embedded = await doc.embedJpg(bytes);
    } else if (typeof document !== 'undefined') {
      // Normalize WebP/BMP/GIF/SVG onto Canvas -> JPEG
      const url = URL.createObjectURL(imgBlob);
      try {
        const jpgBytes = await new Promise<Uint8Array>((resolve, reject) => {
          const img = new Image();
          img.onload = () => {
            const canvas = document.createElement('canvas');
            canvas.width = img.naturalWidth || img.width || 800;
            canvas.height = img.naturalHeight || img.height || 600;
            const ctx = canvas.getContext('2d');
            if (!ctx) {
              reject(new Error('2D context unavailable'));
              return;
            }
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            ctx.drawImage(img, 0, 0);
            canvas.toBlob(async (b) => {
              if (!b) {
                reject(new Error('Image conversion failed'));
                return;
              }
              resolve(new Uint8Array(await b.arrayBuffer()));
            }, 'image/jpeg', 0.92);
          };
          img.onerror = () => reject(new Error('Failed to decode image'));
          img.src = url;
        });
        embedded = await doc.embedJpg(jpgBytes);
      } finally {
        URL.revokeObjectURL(url);
      }
    } else {
      throw new Error(`Unsupported image format for PDF merge: ${mime}`);
    }

    const page = doc.addPage([embedded.width, embedded.height]);
    page.drawImage(embedded, {
      x: 0,
      y: 0,
      width: embedded.width,
      height: embedded.height,
    });
  };

  for (const item of items) {
    if (item.kind === 'pdf') {
      const srcBytes = await item.blob.arrayBuffer();
      const srcPdf = await PDFDocument.load(srcBytes, { ignoreEncryption: true });
      const copiedPages = await merged.copyPages(srcPdf, srcPdf.getPageIndices());
      copiedPages.forEach((p) => merged.addPage(p));
    } else {
      await copyImageToPdf(merged, item.blob);
    }
  }

  const outBytes = await merged.save();
  return {
    blob: new Blob([outBytes as unknown as BlobPart], { type: 'application/pdf' }),
    pageCount: merged.getPageCount(),
  };
}

/**
 * Parses a page range expression like "1-3, 5, 7-9" into sorted 0-based page indices.
 */
export function parsePageRangeExpression(expr: string, totalPages: number): number[] {
  const indices = new Set<number>();
  const parts = expr
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);

  for (const part of parts) {
    if (part.includes('-')) {
      const [rawStart, rawEnd] = part.split('-').map((n) => parseInt(n.trim(), 10));
      if (!isNaN(rawStart) && !isNaN(rawEnd)) {
        const start = Math.max(1, Math.min(rawStart, rawEnd));
        const end = Math.min(totalPages, Math.max(rawStart, rawEnd));
        for (let p = start; p <= end; p++) {
          indices.add(p - 1);
        }
      }
    } else {
      const pageNum = parseInt(part, 10);
      if (!isNaN(pageNum) && pageNum >= 1 && pageNum <= totalPages) {
        indices.add(pageNum - 1);
      }
    }
  }

  return Array.from(indices).sort((a, b) => a - b);
}

/**
 * Splits a PDF document either into single-page PDFs or extracts a specific page range into one PDF.
 */
export async function splitPdf(
  blob: Blob,
  baseFilename: string,
  mode: 'each-page' | 'extract-range',
  rangeExpr = ''
): Promise<{ filename: string; blob: Blob; pageLabel: string }[]> {
  const { PDFDocument } = await import('pdf-lib');
  const srcBytes = await blob.arrayBuffer();
  const srcDoc = await PDFDocument.load(srcBytes, { ignoreEncryption: true });
  const totalPages = srcDoc.getPageCount();
  const cleanBase = baseFilename.replace(/\.pdf$/i, '') || 'document';

  if (mode === 'extract-range') {
    const indices = parsePageRangeExpression(rangeExpr, totalPages);
    if (indices.length === 0) {
      throw new Error(`No valid page numbers found (document has ${totalPages} pages).`);
    }
    const subDoc = await PDFDocument.create();
    const pages = await subDoc.copyPages(srcDoc, indices);
    pages.forEach((p) => subDoc.addPage(p));
    const saved = await subDoc.save();
    return [
      {
        filename: `${cleanBase}-pages-${rangeExpr.replace(/[^0-9,-]/g, '').replace(/,/g, '_') || 'extracted'}.pdf`,
        blob: new Blob([saved as unknown as BlobPart], { type: 'application/pdf' }),
        pageLabel: `Pages ${indices.map((i) => i + 1).join(', ')}`,
      },
    ];
  }

  const outputs: { filename: string; blob: Blob; pageLabel: string }[] = [];
  for (let i = 0; i < totalPages; i++) {
    const subDoc = await PDFDocument.create();
    const [copied] = await subDoc.copyPages(srcDoc, [i]);
    subDoc.addPage(copied);
    const saved = await subDoc.save();
    outputs.push({
      filename: `${cleanBase}-page-${String(i + 1).padStart(3, '0')}.pdf`,
      blob: new Blob([saved as unknown as BlobPart], { type: 'application/pdf' }),
      pageLabel: `Page ${i + 1}`,
    });
  }

  return outputs;
}
