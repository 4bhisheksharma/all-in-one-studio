import type { DocBlock } from './documentAst';
import { plainTextToBlocks } from './documentAst';

export type PdfExtractMode = 'smart-text' | 'hybrid' | 'layout-images' | 'ocr';

export interface PdfExtractResult {
  blocks: DocBlock[];
  pageCount: number;
  extractedCharCount: number;
  usedOcr: boolean;
}

export interface RenderedPdfPageImage {
  pageNumber: number;
  blob: Blob;
  width: number;
  height: number;
  filename: string;
}

async function getPdfJs() {
  const pdfjs = await import('pdfjs-dist');
  const isJsdom = typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent);
  if (typeof window !== 'undefined' && !isJsdom && !pdfjs.GlobalWorkerOptions.workerSrc) {
    pdfjs.GlobalWorkerOptions.workerSrc = new URL(
      'pdfjs-dist/build/pdf.worker.min.mjs',
      import.meta.url
    ).toString();
  }
  return pdfjs;
}

interface PositionedItem {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

interface ReconstructedLine {
  y: number;
  minX: number;
  fontSize: number;
  text: string;
}

/**
 * Groups positioned PDF text runs into ordered visual lines and semantic paragraphs/headings.
 */
function reconstructPageLines(items: PositionedItem[]): ReconstructedLine[] {
  const filtered = items.filter((item) => item.str.length > 0);
  if (filtered.length === 0) return [];

  // Cluster by baseline Y proximity
  const linesRaw: { y: number; items: PositionedItem[] }[] = [];
  for (const item of filtered) {
    const tol = Math.max(item.height * 0.45, 3);
    const target = linesRaw.find((l) => Math.abs(l.y - item.y) <= tol);
    if (target) {
      target.items.push(item);
    } else {
      linesRaw.push({ y: item.y, items: [item] });
    }
  }

  // Sort top-to-bottom (higher PDF Y coordinate is higher on page)
  linesRaw.sort((a, b) => b.y - a.y);

  const lines: ReconstructedLine[] = [];
  for (const raw of linesRaw) {
    raw.items.sort((a, b) => a.x - b.x);

    let lineText = '';
    let prevEnd = 0;
    let totalHeight = 0;
    let count = 0;

    for (let i = 0; i < raw.items.length; i++) {
      const it = raw.items[i];
      if (i > 0) {
        const gap = it.x - prevEnd;
        const spaceThreshold = Math.max(it.height * 0.16, 1.5);
        if (gap > spaceThreshold && !lineText.endsWith(' ') && !it.str.startsWith(' ')) {
          lineText += ' ';
        }
      }
      lineText += it.str;
      prevEnd = it.x + it.width;
      if (it.height > 0) {
        totalHeight += it.height;
        count++;
      }
    }

    const cleaned = lineText.replace(/\s+/g, ' ').trim();
    if (cleaned) {
      lines.push({
        y: raw.y,
        minX: raw.items[0].x,
        fontSize: count > 0 ? totalHeight / count : 11,
        text: cleaned,
      });
    }
  }

  return lines;
}

function linesToBlocks(lines: ReconstructedLine[], bodyFontSize: number): DocBlock[] {
  if (lines.length === 0) return [];
  const blocks: DocBlock[] = [];

  let paraBuffer = '';
  let prevLine: ReconstructedLine | null = null;

  const flushParagraph = () => {
    const trimmed = paraBuffer.trim();
    if (trimmed) {
      blocks.push({ type: 'paragraph', runs: [{ text: trimmed }] });
    }
    paraBuffer = '';
  };

  for (const line of lines) {
    const isLargeHeading = line.fontSize >= bodyFontSize * 1.4 && line.text.length < 140;
    const isMediumHeading =
      line.fontSize >= bodyFontSize * 1.18 && line.fontSize < bodyFontSize * 1.4 && line.text.length < 160;
    const bulletMatch = line.text.match(/^([•\-*▪◦○]|\d+[.)])\s+(.*)$/);

    if (isLargeHeading || isMediumHeading) {
      flushParagraph();
      blocks.push({
        type: 'heading',
        level: isLargeHeading ? 1 : 2,
        runs: [{ text: line.text }],
      });
      prevLine = null;
      continue;
    }

    if (bulletMatch) {
      flushParagraph();
      const ordered = /^\d+[.)]$/.test(bulletMatch[1]);
      blocks.push({
        type: 'listItem',
        ordered,
        index: ordered ? parseInt(bulletMatch[1], 10) || undefined : undefined,
        runs: [{ text: bulletMatch[2] }],
      });
      prevLine = line;
      continue;
    }

    if (prevLine) {
      const verticalGap = prevLine.y - line.y;
      const isParagraphBreak = verticalGap > line.fontSize * 1.65;
      if (isParagraphBreak) {
        flushParagraph();
      }
    }

    if (paraBuffer) {
      if (paraBuffer.endsWith('-') && !paraBuffer.endsWith(' -')) {
        paraBuffer = paraBuffer.slice(0, -1) + line.text;
      } else {
        paraBuffer += ` ${line.text}`;
      }
    } else {
      paraBuffer = line.text;
    }

    prevLine = line;
  }

  flushParagraph();
  return blocks;
}

async function renderPageToCanvas(
  pdfPage: { getViewport: (opts: { scale: number }) => { width: number; height: number }; render: (ctx: unknown) => { promise: Promise<void> } },
  scale: number
): Promise<HTMLCanvasElement | null> {
  if (typeof document === 'undefined') return null;
  const viewport = pdfPage.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(viewport.height));
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  await pdfPage.render({
    canvasContext: ctx,
    viewport,
  }).promise;

  return canvas;
}

/**
 * Parses a PDF file to inspect its page count cleanly.
 */
export async function getPdfPageCount(blob: Blob): Promise<number> {
  const pdfjs = await getPdfJs();
  const data = new Uint8Array(await blob.arrayBuffer());
  const doc = await pdfjs.getDocument({ data }).promise;
  return doc.numPages;
}

/**
 * Extracts PDF content into structured DocBlocks (supporting text reconstruction,
 * full-page layout image embedding, hybrid mode, and optional Tesseract OCR fallback).
 */
export async function extractPdfToBlocks(
  blob: Blob,
  options: {
    mode?: PdfExtractMode;
    renderScale?: number;
    onProgress?: (percent: number, message: string) => void;
  } = {}
): Promise<PdfExtractResult> {
  const mode = options.mode || 'smart-text';
  const renderScale = options.renderScale || 1.75;
  const onProgress = options.onProgress;

  onProgress?.(5, 'Loading PDF document...');
  const pdfjs = await getPdfJs();
  const data = new Uint8Array(await blob.arrayBuffer());
  const doc = await pdfjs.getDocument({ data }).promise;
  const numPages = doc.numPages;

  const pageLinesList: ReconstructedLine[][] = [];
  const allFontSizes: number[] = [];

  if (mode !== 'layout-images' && mode !== 'ocr') {
    for (let p = 1; p <= numPages; p++) {
      onProgress?.(
        Math.round(5 + (p / numPages) * 40),
        `Analyzing PDF page ${p} of ${numPages}...`
      );
      const page = await doc.getPage(p);
      const textContent = await page.getTextContent();

      const positioned: PositionedItem[] = [];
      for (const rawItem of textContent.items) {
        if (!('str' in rawItem) || typeof rawItem.str !== 'string') continue;
        const transform = Array.isArray(rawItem.transform) ? rawItem.transform : [1, 0, 0, 1, 0, 0];
        const height =
          rawItem.height && rawItem.height > 0
            ? rawItem.height
            : Math.hypot(Number(transform[0]) || 0, Number(transform[1]) || 0) || 11;
        positioned.push({
          str: rawItem.str,
          x: Number(transform[4]) || 0,
          y: Number(transform[5]) || 0,
          width: Number(rawItem.width) || 0,
          height,
        });
      }

      const lines = reconstructPageLines(positioned);
      pageLinesList.push(lines);
      for (const l of lines) {
        allFontSizes.push(l.fontSize);
      }
    }
  }

  // Median font size for reliable heading detection
  let bodyFontSize = 11;
  if (allFontSizes.length > 0) {
    const sortedSizes = [...allFontSizes].sort((a, b) => a - b);
    bodyFontSize = sortedSizes[Math.floor(sortedSizes.length * 0.5)] || 11;
  }

  const blocks: DocBlock[] = [];
  let extractedCharCount = 0;
  let usedOcr = false;

  // Lazy OCR helper only if needed
  let ocrRecognizeFn: ((canvas: HTMLCanvasElement) => Promise<string>) | null = null;
  const runPageOcr = async (canvas: HTMLCanvasElement) => {
    if (!ocrRecognizeFn) {
      const { ocrService } = await import('@/services/image-processing/ocrService');
      ocrRecognizeFn = async (c) => {
        const res = await ocrService.recognizeText(c, 'eng');
        return res.text;
      };
    }
    return ocrRecognizeFn(canvas);
  };

  for (let p = 1; p <= numPages; p++) {
    if (p > 1) {
      blocks.push({ type: 'pageBreak' });
    }

    if (mode === 'layout-images') {
      onProgress?.(
        Math.round(15 + (p / numPages) * 80),
        `Rendering PDF page ${p} of ${numPages}...`
      );
      const page = await doc.getPage(p);
      const canvas = await renderPageToCanvas(page as unknown as Parameters<typeof renderPageToCanvas>[0], renderScale);
      if (canvas) {
        blocks.push({
          type: 'image',
          dataUrl: canvas.toDataURL('image/png'),
          width: canvas.width,
          height: canvas.height,
        });
      }
      continue;
    }

    if (mode === 'ocr') {
      onProgress?.(
        Math.round(15 + (p / numPages) * 80),
        `Running OCR on PDF page ${p} of ${numPages}...`
      );
      const page = await doc.getPage(p);
      const canvas = await renderPageToCanvas(page as unknown as Parameters<typeof renderPageToCanvas>[0], renderScale);
      if (canvas) {
        usedOcr = true;
        const ocrText = await runPageOcr(canvas);
        extractedCharCount += ocrText.trim().length;
        blocks.push(...plainTextToBlocks(ocrText));
      }
      continue;
    }

    const lines = pageLinesList[p - 1] || [];
    const pageBlocks = linesToBlocks(lines, bodyFontSize);
    const pageChars = lines.reduce((acc, l) => acc + l.text.length, 0);
    extractedCharCount += pageChars;

    if (pageBlocks.length > 0) {
      blocks.push(...pageBlocks);
    }

    // In hybrid mode OR when a page has zero selectable text (scanned page fallback), embed visual render
    if (mode === 'hybrid' || pageChars === 0) {
      onProgress?.(
        Math.round(45 + (p / numPages) * 50),
        pageChars === 0
          ? `Page ${p} has scanned content; embedding visual snapshot...`
          : `Capturing page ${p} visual preview...`
      );
      const page = await doc.getPage(p);
      const canvas = await renderPageToCanvas(page as unknown as Parameters<typeof renderPageToCanvas>[0], renderScale);
      if (canvas) {
        blocks.push({
          type: 'image',
          dataUrl: canvas.toDataURL('image/png'),
          width: canvas.width,
          height: canvas.height,
        });
      }
    }
  }

  onProgress?.(100, 'PDF parsing complete');
  return {
    blocks,
    pageCount: numPages,
    extractedCharCount,
    usedOcr,
  };
}

/**
 * Renders every page of a PDF document into individual raster image Blobs (PNG/JPEG/WebP).
 */
export async function renderPdfPagesToImages(
  blob: Blob,
  baseFilename: string,
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp' = 'image/png',
  scale = 2,
  quality = 0.92,
  onProgress?: (percent: number, message: string) => void
): Promise<RenderedPdfPageImage[]> {
  const pdfjs = await getPdfJs();
  const data = new Uint8Array(await blob.arrayBuffer());
  const doc = await pdfjs.getDocument({ data }).promise;
  const numPages = doc.numPages;

  const cleanBase = baseFilename.replace(/\.pdf$/i, '') || 'document';
  const ext = mimeType === 'image/jpeg' ? '.jpg' : mimeType === 'image/webp' ? '.webp' : '.png';
  const results: RenderedPdfPageImage[] = [];

  for (let p = 1; p <= numPages; p++) {
    onProgress?.(
      Math.round((p / numPages) * 95),
      `Rendering page ${p} of ${numPages} to ${ext.slice(1).toUpperCase()}...`
    );
    const page = await doc.getPage(p);
    const canvas = await renderPageToCanvas(page as unknown as Parameters<typeof renderPageToCanvas>[0], scale);
    if (!canvas) continue;

    const outBlob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Failed to encode PDF page image'))),
        mimeType,
        quality
      );
    });

    results.push({
      pageNumber: p,
      blob: outBlob,
      width: canvas.width,
      height: canvas.height,
      filename: `${cleanBase}-page-${String(p).padStart(3, '0')}${ext}`,
    });
  }

  onProgress?.(100, 'All pages rendered');
  return results;
}
