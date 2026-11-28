import { canvasProcessor } from '@/services/image-processing/canvasProcessor';
import {
  FILE_FORMATS,
  FileFormatId,
  buildOutputFilename,
  getSupportedTargetFormats,
} from './conversionRegistry';
import {
  DocBlock,
  blocksToHtml,
  blocksToMarkdown,
  blocksToPlainText,
  htmlToBlocks,
  htmlToMarkdown,
  markdownToHtml,
  plainTextToBlocks,
  rtfToPlainText,
} from './documentAst';
import { blocksToDocx } from './docxWriter';
import { blocksToPdf } from './pdfWriter';
import {
  PdfExtractMode,
  RenderedPdfPageImage,
  extractPdfToBlocks,
  renderPdfPagesToImages,
} from './pdfReader';
import { dataPayloadToBlocks, parseDataInput, serializeDataPayload } from './dataConverter';

export interface ConversionOptions {
  pdfExtractMode?: PdfExtractMode;
  imageScale?: number; // 1, 2, 3
  imageQuality?: number; // 10-100
  pdfPageSize?: 'A4' | 'Letter';
  pdfOrientation?: 'portrait' | 'landscape' | 'auto';
  onProgress?: (percent: number, message: string) => void;
}

export interface ConversionOutput {
  blob: Blob;
  filename: string;
  mimeType: string;
  targetFormat: FileFormatId;
  previewText?: string;
  previewHtml?: string;
  pageImages?: RenderedPdfPageImage[];
  pageCount?: number;
  notes?: string[];
}

function isDataFormat(fmt: FileFormatId): fmt is 'xlsx' | 'csv' | 'tsv' | 'json' | 'yaml' | 'xml' {
  return ['xlsx', 'csv', 'tsv', 'json', 'yaml', 'xml'].includes(fmt);
}

function isImageFormat(fmt: FileFormatId): boolean {
  return FILE_FORMATS[fmt]?.category === 'image';
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

async function blobToDataUrl(blob: Blob, fallbackMime = 'image/png'): Promise<string> {
  const ab = await blob.arrayBuffer();
  const mime = blob.type || fallbackMime;
  return `data:${mime};base64,${arrayBufferToBase64(ab)}`;
}

async function parseDocxToHtmlAndText(blob: Blob): Promise<{ html: string; text: string; warnings: string[] }> {
  const mammothMod = await import('mammoth');
  const mammoth = mammothMod.default || mammothMod;
  const arrayBuffer = await blob.arrayBuffer();
  const input: { arrayBuffer: ArrayBuffer; buffer?: unknown } = { arrayBuffer };
  if (typeof Buffer !== 'undefined') {
    input.buffer = Buffer.from(arrayBuffer);
  }

  const htmlRes = await mammoth.convertToHtml(input);
  const textRes = await mammoth.extractRawText(input);
  return {
    html: htmlRes.value || '',
    text: textRes.value || '',
    warnings: (htmlRes.messages || []).map((m) => m.message).filter(Boolean),
  };
}

/**
 * Universal client-side file conversion orchestrator.
 */
export async function convertFile(
  file: Blob,
  filename: string,
  sourceFormat: FileFormatId,
  targetFormat: FileFormatId,
  options: ConversionOptions = {}
): Promise<ConversionOutput> {
  if (sourceFormat === targetFormat) {
    throw new Error('Source and target formats are the same.');
  }

  const supportedTargets = getSupportedTargetFormats(sourceFormat);
  if (!supportedTargets.some((t) => t.id === targetFormat)) {
    throw new Error(
      `Converting ${FILE_FORMATS[sourceFormat].shortLabel} to ${FILE_FORMATS[targetFormat].shortLabel} is not supported.`
    );
  }

  const onProgress = options.onProgress;
  const docTitle = filename.replace(/\.[^/.]+$/, '') || 'Converted Document';
  const quality = (options.imageQuality ?? 90) / 100;
  const scale = options.imageScale ?? 2;

  // =====================================================================
  // 1. IMAGE INPUTS (png, jpg, webp, bmp, gif, svg, ico)
  // =====================================================================
  if (isImageFormat(sourceFormat)) {
    onProgress?.(20, 'Reading image asset...');

    if (targetFormat === 'docx') {
      onProgress?.(45, 'Embedding image into Word document...');
      const dataUrl = await blobToDataUrl(file, FILE_FORMATS[sourceFormat].mimeType);
      const docxBlob = await blocksToDocx(
        [{ type: 'image', dataUrl }],
        { title: docTitle }
      );
      onProgress?.(100, 'Word document ready');
      return {
        blob: docxBlob,
        filename: buildOutputFilename(filename, 'docx'),
        mimeType: FILE_FORMATS.docx.mimeType,
        targetFormat: 'docx',
        pageCount: 1,
      };
    }

    onProgress?.(60, `Encoding to ${FILE_FORMATS[targetFormat].shortLabel}...`);
    const out = await canvasProcessor.convertFormat(
      file,
      FILE_FORMATS[targetFormat].mimeType,
      quality
    );
    onProgress?.(100, 'Image conversion complete');
    return {
      blob: out.blob,
      filename: buildOutputFilename(filename, targetFormat),
      mimeType: FILE_FORMATS[targetFormat].mimeType,
      targetFormat,
    };
  }

  // =====================================================================
  // 2. PDF INPUT
  // =====================================================================
  if (sourceFormat === 'pdf') {
    // PDF -> Raster Images (PNG / JPG / WebP)
    if (targetFormat === 'png' || targetFormat === 'jpg' || targetFormat === 'webp') {
      const rendered = await renderPdfPagesToImages(
        file,
        filename,
        FILE_FORMATS[targetFormat].mimeType as 'image/png' | 'image/jpeg' | 'image/webp',
        scale,
        quality,
        onProgress
      );

      if (rendered.length === 0) {
        throw new Error('Could not render any pages from this PDF.');
      }

      if (rendered.length === 1) {
        return {
          blob: rendered[0].blob,
          filename: rendered[0].filename,
          mimeType: FILE_FORMATS[targetFormat].mimeType,
          targetFormat,
          pageImages: rendered,
          pageCount: 1,
        };
      }

      onProgress?.(96, `Packaging ${rendered.length} page images into ZIP...`);
      const { zipSync } = await import('fflate');
      const zipEntries: Record<string, Uint8Array> = {};
      for (const pageImg of rendered) {
        zipEntries[pageImg.filename] = new Uint8Array(await pageImg.blob.arrayBuffer());
      }
      const zipped = zipSync(zipEntries);
      const zipBlob = new Blob([zipped as unknown as BlobPart], { type: 'application/zip' });
      onProgress?.(100, 'PDF page export complete');

      return {
        blob: zipBlob,
        filename: buildOutputFilename(filename, targetFormat, `-pages-${targetFormat}.zip`),
        mimeType: 'application/zip',
        targetFormat,
        pageImages: rendered,
        pageCount: rendered.length,
        notes: [`Exported all ${rendered.length} PDF pages as ${targetFormat.toUpperCase()} images inside ZIP.`],
      };
    }

    // PDF -> DOCX / TXT / MD / HTML
    const extracted = await extractPdfToBlocks(file, {
      mode: options.pdfExtractMode || 'smart-text',
      renderScale: scale,
      onProgress: (pct, msg) => onProgress?.(Math.min(85, pct), msg),
    });

    const notes: string[] = [];
    if (extracted.usedOcr) {
      notes.push(`Used client-side OCR across ${extracted.pageCount} page(s).`);
    } else if (extracted.extractedCharCount === 0 && options.pdfExtractMode !== 'layout-images') {
      notes.push(
        'No selectable text layer detected (scanned PDF); page visual snapshots were preserved instead.'
      );
    }

    return exportBlocksToTarget(extracted.blocks, filename, docTitle, targetFormat, {
      ...options,
      pageCount: extracted.pageCount,
      notes,
    });
  }

  // =====================================================================
  // 3. DATA & SPREADSHEETS (xlsx, csv, tsv, json, yaml, xml)
  // =====================================================================
  if (isDataFormat(sourceFormat)) {
    onProgress?.(20, `Parsing ${FILE_FORMATS[sourceFormat].shortLabel} dataset...`);
    const payload = await parseDataInput(file, sourceFormat);

    if (isDataFormat(targetFormat)) {
      onProgress?.(70, `Serializing to ${FILE_FORMATS[targetFormat].shortLabel}...`);
      const res = await serializeDataPayload(payload, targetFormat);
      const previewText =
        targetFormat !== 'xlsx' && !res.customExtension
          ? (await res.blob.text()).slice(0, 15000)
          : undefined;
      onProgress?.(100, 'Conversion complete');

      return {
        blob: res.blob,
        filename: buildOutputFilename(filename, targetFormat, res.customExtension),
        mimeType: res.customExtension ? 'application/zip' : FILE_FORMATS[targetFormat].mimeType,
        targetFormat,
        previewText,
        notes: res.customExtension
          ? [`Workbook contained ${payload.sheets.length} sheets; exported all sheets inside a ZIP archive.`]
          : undefined,
      };
    }

    // Data -> Document (PDF, DOCX, HTML, MD, TXT)
    onProgress?.(50, 'Building structured document tables...');
    const blocks = dataPayloadToBlocks(payload, docTitle);
    return exportBlocksToTarget(blocks, filename, docTitle, targetFormat, options);
  }

  // =====================================================================
  // 4. DOCUMENT FORMATS (docx, md, html, txt, rtf)
  // =====================================================================
  let blocks: DocBlock[] = [];
  let rawHtml = '';
  const notes: string[] = [];

  if (sourceFormat === 'docx') {
    onProgress?.(20, 'Parsing Word (.docx) structure & styling...');
    const { html, text, warnings } = await parseDocxToHtmlAndText(file);
    rawHtml = html;
    blocks = html.trim() ? htmlToBlocks(html) : plainTextToBlocks(text);
    if (warnings.length > 0) {
      notes.push(...warnings.slice(0, 3));
    }

    if (targetFormat === 'txt') {
      const plain = text || blocksToPlainText(blocks);
      onProgress?.(100, 'Complete');
      return {
        blob: new Blob([plain], { type: 'text/plain;charset=utf-8' }),
        filename: buildOutputFilename(filename, 'txt'),
        mimeType: 'text/plain',
        targetFormat: 'txt',
        previewText: plain.slice(0, 15000),
        notes,
      };
    }

    if (targetFormat === 'md') {
      onProgress?.(60, 'Converting to Markdown...');
      const md = await htmlToMarkdown(rawHtml);
      onProgress?.(100, 'Complete');
      return {
        blob: new Blob([md], { type: 'text/markdown;charset=utf-8' }),
        filename: buildOutputFilename(filename, 'md'),
        mimeType: 'text/markdown',
        targetFormat: 'md',
        previewText: md.slice(0, 15000),
        notes,
      };
    }
  } else if (sourceFormat === 'md') {
    onProgress?.(25, 'Parsing Markdown...');
    const mdText = await file.text();
    rawHtml = markdownToHtml(mdText);
    blocks = htmlToBlocks(rawHtml);
  } else if (sourceFormat === 'html') {
    onProgress?.(25, 'Parsing HTML DOM...');
    rawHtml = await file.text();
    if (targetFormat === 'md') {
      const md = await htmlToMarkdown(rawHtml);
      onProgress?.(100, 'Complete');
      return {
        blob: new Blob([md], { type: 'text/markdown;charset=utf-8' }),
        filename: buildOutputFilename(filename, 'md'),
        mimeType: 'text/markdown',
        targetFormat: 'md',
        previewText: md.slice(0, 15000),
      };
    }
    blocks = htmlToBlocks(rawHtml);
  } else if (sourceFormat === 'txt') {
    onProgress?.(25, 'Reading plain text...');
    const txt = await file.text();
    blocks = plainTextToBlocks(txt);
  } else if (sourceFormat === 'rtf') {
    onProgress?.(25, 'Extracting text from RTF...');
    const rtf = await file.text();
    const extractedTxt = rtfToPlainText(rtf);
    blocks = plainTextToBlocks(extractedTxt);
  }

  return exportBlocksToTarget(blocks, filename, docTitle, targetFormat, {
    ...options,
    notes,
  });
}

async function exportBlocksToTarget(
  blocks: DocBlock[],
  originalFilename: string,
  title: string,
  targetFormat: FileFormatId,
  options: ConversionOptions & { pageCount?: number; notes?: string[] }
): Promise<ConversionOutput> {
  const onProgress = options.onProgress;

  if (targetFormat === 'docx') {
    onProgress?.(75, 'Generating Word (.docx) package...');
    const blob = await blocksToDocx(blocks, { title });
    const previewText = blocksToPlainText(blocks).slice(0, 6000);
    onProgress?.(100, 'Word document ready');
    return {
      blob,
      filename: buildOutputFilename(originalFilename, 'docx'),
      mimeType: FILE_FORMATS.docx.mimeType,
      targetFormat: 'docx',
      previewText,
      pageCount: options.pageCount,
      notes: options.notes,
    };
  }

  if (targetFormat === 'pdf') {
    onProgress?.(75, 'Typesetting paginated PDF...');
    const blob = await blocksToPdf(blocks, {
      title,
      pageSize: options.pdfPageSize || 'A4',
      orientation: options.pdfOrientation || 'auto',
    });
    const previewText = blocksToPlainText(blocks).slice(0, 4000);
    onProgress?.(100, 'PDF document ready');
    return {
      blob,
      filename: buildOutputFilename(originalFilename, 'pdf'),
      mimeType: FILE_FORMATS.pdf.mimeType,
      targetFormat: 'pdf',
      previewText,
      pageCount: options.pageCount,
      notes: options.notes,
    };
  }

  if (targetFormat === 'html') {
    onProgress?.(85, 'Formatting HTML5 document...');
    const html = blocksToHtml(blocks, title);
    onProgress?.(100, 'HTML ready');
    return {
      blob: new Blob([html], { type: 'text/html;charset=utf-8' }),
      filename: buildOutputFilename(originalFilename, 'html'),
      mimeType: FILE_FORMATS.html.mimeType,
      targetFormat: 'html',
      previewText: html.slice(0, 15000),
      previewHtml: html,
      pageCount: options.pageCount,
      notes: options.notes,
    };
  }

  if (targetFormat === 'md') {
    onProgress?.(85, 'Formatting Markdown...');
    const md = blocksToMarkdown(blocks);
    onProgress?.(100, 'Markdown ready');
    return {
      blob: new Blob([md], { type: 'text/markdown;charset=utf-8' }),
      filename: buildOutputFilename(originalFilename, 'md'),
      mimeType: FILE_FORMATS.md.mimeType,
      targetFormat: 'md',
      previewText: md.slice(0, 15000),
      pageCount: options.pageCount,
      notes: options.notes,
    };
  }

  if (targetFormat === 'txt') {
    onProgress?.(85, 'Formatting Plain Text...');
    const txt = blocksToPlainText(blocks);
    onProgress?.(100, 'Plain text ready');
    return {
      blob: new Blob([txt], { type: 'text/plain;charset=utf-8' }),
      filename: buildOutputFilename(originalFilename, 'txt'),
      mimeType: FILE_FORMATS.txt.mimeType,
      targetFormat: 'txt',
      previewText: txt.slice(0, 15000),
      pageCount: options.pageCount,
      notes: options.notes,
    };
  }

  throw new Error(`Unsupported target export format: ${targetFormat}`);
}
