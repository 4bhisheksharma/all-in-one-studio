import type { DocBlock, DocInlineRun } from './documentAst';

function dataUrlToUint8Array(dataUrl: string): {
  bytes: Uint8Array;
  type: 'png' | 'jpg' | 'gif' | 'bmp';
} | null {
  const match = dataUrl.match(/^data:image\/([a-zA-Z0-9+.-]+);base64,(.*)$/);
  if (!match) return null;
  const sub = match[1].toLowerCase();
  const base64 = match[2];

  let type: 'png' | 'jpg' | 'gif' | 'bmp' = 'png';
  if (sub === 'jpeg' || sub === 'jpg') type = 'jpg';
  else if (sub === 'gif') type = 'gif';
  else if (sub === 'bmp') type = 'bmp';
  else if (sub !== 'png') return null;

  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return { bytes, type };
}

async function normalizeImageForDocx(
  dataUrl: string,
  hintWidth?: number,
  hintHeight?: number
): Promise<{
  bytes: Uint8Array;
  type: 'png' | 'jpg' | 'gif' | 'bmp';
  width: number;
  height: number;
} | null> {
  let parsed = dataUrlToUint8Array(dataUrl);

  // Convert SVG/WebP or discover dimensions via Image + Canvas in browser
  let naturalW = hintWidth || 560;
  let naturalH = hintHeight || 360;

  if (typeof Image !== 'undefined' && typeof document !== 'undefined') {
    try {
      const dims = await new Promise<{ w: number; h: number; pngDataUrl?: string }>(
        (resolve, reject) => {
          const img = new Image();
          img.onload = () => {
            const w = img.naturalWidth || img.width || naturalW;
            const h = img.naturalHeight || img.height || naturalH;
            if (!parsed) {
              const canvas = document.createElement('canvas');
              canvas.width = w;
              canvas.height = h;
              const ctx = canvas.getContext('2d');
              if (ctx) {
                ctx.drawImage(img, 0, 0, w, h);
                resolve({ w, h, pngDataUrl: canvas.toDataURL('image/png') });
                return;
              }
            }
            resolve({ w, h });
          };
          img.onerror = () => reject(new Error('Image load failed'));
          img.src = dataUrl;
        }
      );

      if (!hintWidth) naturalW = dims.w;
      if (!hintHeight) naturalH = dims.h;
      if (!parsed && dims.pngDataUrl) {
        parsed = dataUrlToUint8Array(dims.pngDataUrl);
      }
    } catch {
      // Ignore dimension failure in headless test environments
    }
  }

  if (!parsed) return null;

  // Constrain to standard Word printable page width (~580px at 96dpi)
  const maxWidthPx = 580;
  const maxHeightPx = 780;
  let width = naturalW;
  let height = naturalH;

  if (width > maxWidthPx) {
    const ratio = maxWidthPx / width;
    width = maxWidthPx;
    height = Math.round(height * ratio);
  }
  if (height > maxHeightPx) {
    const ratio = maxHeightPx / height;
    height = maxHeightPx;
    width = Math.round(width * ratio);
  }

  return {
    bytes: parsed.bytes,
    type: parsed.type,
    width: Math.max(16, width),
    height: Math.max(16, height),
  };
}

/**
 * Converts structured DocBlocks into a formatted Word (.docx) Blob client-side.
 */
export async function blocksToDocx(
  blocks: DocBlock[],
  options?: { title?: string }
): Promise<Blob> {
  const {
    Document,
    Packer,
    Paragraph,
    TextRun,
    HeadingLevel,
    Table,
    TableRow,
    TableCell,
    ImageRun,
    BorderStyle,
    ShadingType,
    WidthType,
    ExternalHyperlink,
    PageBreak,
  } = await import('docx');

  const buildRuns = (runs: DocInlineRun[]) => {
    const children: (InstanceType<typeof TextRun> | InstanceType<typeof ExternalHyperlink>)[] = [];

    for (const r of runs) {
      // Split explicit newlines into Word break runs
      const parts = r.text.split('\n');
      const runChildren: InstanceType<typeof TextRun>[] = parts.map(
        (part, idx) =>
          new TextRun({
            text: part,
            bold: r.bold,
            italics: r.italic,
            underline: r.underline ? {} : undefined,
            font: r.code ? 'Courier New' : 'Calibri',
            color: r.link ? '1D4ED8' : undefined,
            break: idx > 0 ? 1 : 0,
          })
      );

      if (r.link) {
        children.push(
          new ExternalHyperlink({
            link: r.link,
            children: runChildren,
          })
        );
      } else {
        children.push(...runChildren);
      }
    }

    return children;
  };

  const docChildren: (InstanceType<typeof Paragraph> | InstanceType<typeof Table>)[] = [];

  for (const block of blocks) {
    switch (block.type) {
      case 'heading': {
        const headingMap = {
          1: HeadingLevel.HEADING_1,
          2: HeadingLevel.HEADING_2,
          3: HeadingLevel.HEADING_3,
          4: HeadingLevel.HEADING_4,
        } as const;
        docChildren.push(
          new Paragraph({
            heading: headingMap[block.level],
            spacing: { before: 240, after: 120 },
            children: buildRuns(block.runs),
          })
        );
        break;
      }

      case 'paragraph': {
        docChildren.push(
          new Paragraph({
            spacing: { after: 140, line: 276 },
            children: buildRuns(block.runs),
          })
        );
        break;
      }

      case 'listItem': {
        if (block.ordered) {
          docChildren.push(
            new Paragraph({
              spacing: { after: 80, line: 260 },
              indent: { left: 360 },
              children: [
                new TextRun({ text: `${block.index || 1}. `, bold: true }),
                ...buildRuns(block.runs),
              ],
            })
          );
        } else {
          docChildren.push(
            new Paragraph({
              bullet: { level: 0 },
              spacing: { after: 80, line: 260 },
              children: buildRuns(block.runs),
            })
          );
        }
        break;
      }

      case 'blockquote': {
        docChildren.push(
          new Paragraph({
            indent: { left: 420 },
            border: {
              left: { style: BorderStyle.SINGLE, size: 12, color: '71717A', space: 10 },
            },
            spacing: { before: 120, after: 120 },
            children: buildRuns(block.runs.map((r) => ({ ...r, italic: true }))),
          })
        );
        break;
      }

      case 'codeBlock': {
        const codeLines = block.text.split('\n');
        docChildren.push(
          new Paragraph({
            shading: { type: ShadingType.SOLID, color: 'F4F4F5', fill: 'F4F4F5' },
            spacing: { before: 120, after: 160, line: 240 },
            indent: { left: 180, right: 180 },
            children: codeLines.map(
              (line, idx) =>
                new TextRun({
                  text: line,
                  font: 'Courier New',
                  size: 20, // 10pt
                  break: idx > 0 ? 1 : 0,
                })
            ),
          })
        );
        break;
      }

      case 'table': {
        const colCount = Math.max(block.headers.length, ...block.rows.map((r) => r.length), 1);
        const colPct = Math.floor(100 / colCount);

        const makeCell = (text: string, isHeader: boolean) =>
          new TableCell({
            width: { size: colPct, type: WidthType.PERCENTAGE },
            shading: isHeader
              ? { type: ShadingType.SOLID, color: 'E4E4E7', fill: 'E4E4E7' }
              : undefined,
            margins: { top: 80, bottom: 80, left: 120, right: 120 },
            children: [
              new Paragraph({
                children: [
                  new TextRun({
                    text,
                    bold: isHeader,
                    font: 'Calibri',
                    size: 21,
                  }),
                ],
              }),
            ],
          });

        const tableRows: InstanceType<typeof TableRow>[] = [];
        if (block.headers.length > 0) {
          tableRows.push(
            new TableRow({
              tableHeader: true,
              children: Array.from({ length: colCount }, (_, i) =>
                makeCell(block.headers[i] ?? '', true)
              ),
            })
          );
        }

        for (const r of block.rows) {
          tableRows.push(
            new TableRow({
              children: Array.from({ length: colCount }, (_, i) => makeCell(r[i] ?? '', false)),
            })
          );
        }

        docChildren.push(
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            borders: {
              top: { style: BorderStyle.SINGLE, size: 4, color: 'D4D4D8' },
              bottom: { style: BorderStyle.SINGLE, size: 4, color: 'D4D4D8' },
              left: { style: BorderStyle.SINGLE, size: 4, color: 'D4D4D8' },
              right: { style: BorderStyle.SINGLE, size: 4, color: 'D4D4D8' },
              insideHorizontal: { style: BorderStyle.SINGLE, size: 4, color: 'E4E4E7' },
              insideVertical: { style: BorderStyle.SINGLE, size: 4, color: 'E4E4E7' },
            },
            rows: tableRows,
          })
        );
        docChildren.push(new Paragraph({ spacing: { after: 120 }, children: [] }));
        break;
      }

      case 'image': {
        const normalized = await normalizeImageForDocx(block.dataUrl, block.width, block.height);
        if (normalized) {
          docChildren.push(
            new Paragraph({
              spacing: { before: 120, after: block.caption ? 60 : 140 },
              children: [
                new ImageRun({
                  type: normalized.type,
                  data: normalized.bytes,
                  transformation: {
                    width: normalized.width,
                    height: normalized.height,
                  },
                }),
              ],
            })
          );
          if (block.caption) {
            docChildren.push(
              new Paragraph({
                spacing: { after: 140 },
                children: [new TextRun({ text: block.caption, italics: true, size: 18, color: '71717A' })],
              })
            );
          }
        }
        break;
      }

      case 'hr': {
        docChildren.push(
          new Paragraph({
            border: {
              bottom: { style: BorderStyle.SINGLE, size: 6, color: 'D4D4D8', space: 4 },
            },
            spacing: { before: 120, after: 120 },
            children: [],
          })
        );
        break;
      }

      case 'pageBreak': {
        docChildren.push(
          new Paragraph({
            children: [new PageBreak()],
          })
        );
        break;
      }
    }
  }

  if (docChildren.length === 0) {
    docChildren.push(new Paragraph({ children: [new TextRun('')] }));
  }

  const doc = new Document({
    title: options?.title || 'Converted Document',
    creator: 'Imago Studio',
    sections: [
      {
        properties: {
          page: {
            margin: { top: 1080, right: 1080, bottom: 1080, left: 1080 }, // 0.75 in
          },
        },
        children: docChildren,
      },
    ],
  });

  return Packer.toBlob(doc);
}
