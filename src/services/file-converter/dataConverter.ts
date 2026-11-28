import type { DocBlock } from './documentAst';

export interface DataSheet {
  name: string;
  headers: string[];
  rows: string[][];
}

export interface ParsedDataPayload {
  sheets: DataSheet[];
  rawObject?: unknown;
}

/**
 * Auto-detects delimiter (comma, tab, or semicolon) from CSV/TSV text sample.
 */
function detectDelimiter(sample: string): ',' | '\t' | ';' {
  const firstLines = sample.split(/\r?\n/).slice(0, 5).join('\n');
  const tabCount = (firstLines.match(/\t/g) || []).length;
  const semiCount = (firstLines.match(/;/g) || []).length;
  const commaCount = (firstLines.match(/,/g) || []).length;

  if (tabCount > commaCount && tabCount >= semiCount) return '\t';
  if (semiCount > commaCount && semiCount > tabCount) return ';';
  return ',';
}

/**
 * RFC 4180 compliant CSV/TSV parser supporting quoted fields, embedded delimiters & newlines.
 */
export function parseDelimitedText(text: string, forcedDelimiter?: ',' | '\t' | ';'): string[][] {
  const clean = text.replace(/^\uFEFF/, '');
  if (!clean.trim()) return [];

  const delimiter = forcedDelimiter || detectDelimiter(clean);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];

    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (clean[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows.filter((r) => !(r.length === 1 && r[0] === ''));
}

/**
 * Serializes headers and rows to CSV or TSV string with proper quoting.
 */
export function serializeDelimited(
  headers: string[],
  rows: string[][],
  delimiter: ',' | '\t' = ','
): string {
  const escapeCell = (val: string) => {
    const needsQuote =
      val.includes(delimiter) || val.includes('"') || val.includes('\n') || val.includes('\r');
    return needsQuote ? `"${val.replace(/"/g, '""')}"` : val;
  };

  const lines = [
    headers.map(escapeCell).join(delimiter),
    ...rows.map((r) => headers.map((_, idx) => escapeCell(r[idx] ?? '')).join(delimiter)),
  ];
  return lines.join('\n');
}

function matrixToSheet(name: string, matrix: string[][]): DataSheet {
  if (matrix.length === 0) {
    return { name, headers: [], rows: [] };
  }
  const colCount = Math.max(...matrix.map((r) => r.length));
  const headers = Array.from({ length: colCount }, (_, i) => matrix[0][i] ?? `Col ${i + 1}`);
  const rows = matrix
    .slice(1)
    .map((r) => Array.from({ length: colCount }, (_, i) => r[i] ?? ''));
  return { name, headers, rows };
}

function sheetToObjects(sheet: DataSheet): Record<string, string | number | boolean | null>[] {
  return sheet.rows.map((row) => {
    const obj: Record<string, string | number | boolean | null> = {};
    sheet.headers.forEach((h, i) => {
      const key = h || `column_${i + 1}`;
      const val = row[i] ?? '';
      if (val === '') {
        obj[key] = '';
      } else if (/^-?\d+(\.\d+)?$/.test(val)) {
        obj[key] = Number(val);
      } else if (val.toLowerCase() === 'true') {
        obj[key] = true;
      } else if (val.toLowerCase() === 'false') {
        obj[key] = false;
      } else {
        obj[key] = val;
      }
    });
    return obj;
  });
}

function objectsToSheet(name: string, input: unknown): DataSheet {
  if (Array.isArray(input)) {
    if (input.length === 0) return { name, headers: [], rows: [] };

    // Array of arrays
    if (Array.isArray(input[0])) {
      const matrix = input.map((r) =>
        Array.isArray(r) ? r.map((v) => (v === null || v === undefined ? '' : String(v))) : [String(r)]
      );
      return matrixToSheet(name, matrix);
    }

    // Array of objects
    if (typeof input[0] === 'object' && input[0] !== null) {
      const keySet = new Set<string>();
      for (const item of input) {
        if (item && typeof item === 'object' && !Array.isArray(item)) {
          Object.keys(item as Record<string, unknown>).forEach((k) => keySet.add(k));
        }
      }
      const headers = Array.from(keySet);
      const rows = input.map((item) => {
        const rec = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
        return headers.map((h) => {
          const val = rec[h];
          if (val === null || val === undefined) return '';
          return typeof val === 'object' ? JSON.stringify(val) : String(val);
        });
      });
      return { name, headers, rows };
    }

    // Array of primitives
    return {
      name,
      headers: ['Value'],
      rows: input.map((v) => [v === null || v === undefined ? '' : String(v)]),
    };
  }

  if (typeof input === 'object' && input !== null) {
    const entries = Object.entries(input as Record<string, unknown>);
    return {
      name,
      headers: ['Key', 'Value'],
      rows: entries.map(([k, v]) => [
        k,
        v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v),
      ]),
    };
  }

  return {
    name,
    headers: ['Value'],
    rows: [[String(input ?? '')]],
  };
}

function xmlElementToJs(el: Element): unknown {
  const childElements = Array.from(el.children);
  if (childElements.length === 0) {
    const text = (el.textContent || '').trim();
    if (el.attributes.length === 0) return text;
    const attrObj: Record<string, unknown> = {};
    Array.from(el.attributes).forEach((a) => {
      attrObj[`@${a.name}`] = a.value;
    });
    if (text) attrObj['#text'] = text;
    return attrObj;
  }

  const out: Record<string, unknown> = {};
  Array.from(el.attributes).forEach((a) => {
    out[`@${a.name}`] = a.value;
  });

  for (const child of childElements) {
    const tag = child.tagName;
    const val = xmlElementToJs(child);
    if (tag in out) {
      if (Array.isArray(out[tag])) {
        (out[tag] as unknown[]).push(val);
      } else {
        out[tag] = [out[tag], val];
      }
    } else {
      out[tag] = val;
    }
  }
  return out;
}

function jsToXml(data: unknown, rootName = 'root', indent = 0): string {
  const pad = '  '.repeat(indent);
  const sanitizeTag = (t: string) => t.replace(/[^a-zA-Z0-9_-]/g, '_') || 'item';
  const escapeXml = (s: string) =>
    s
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');

  const tag = sanitizeTag(rootName);

  if (data === null || data === undefined) {
    return `${pad}<${tag} />`;
  }

  if (Array.isArray(data)) {
    const items = data.map((item) => jsToXml(item, 'item', indent + 1)).join('\n');
    return `${pad}<${tag}>\n${items}\n${pad}</${tag}>`;
  }

  if (typeof data === 'object') {
    const entries = Object.entries(data as Record<string, unknown>);
    if (entries.length === 0) return `${pad}<${tag} />`;
    const inner = entries
      .map(([k, v]) => {
        if (Array.isArray(v)) {
          return v.map((item) => jsToXml(item, k, indent + 1)).join('\n');
        }
        return jsToXml(v, k, indent + 1);
      })
      .join('\n');
    return `${pad}<${tag}>\n${inner}\n${pad}</${tag}>`;
  }

  return `${pad}<${tag}>${escapeXml(String(data))}</${tag}>`;
}

/**
 * Parses XLSX, CSV, TSV, JSON, YAML, or XML input Blobs into uniform sheets + raw JS object.
 */
export async function parseDataInput(
  blob: Blob,
  format: 'xlsx' | 'csv' | 'tsv' | 'json' | 'yaml' | 'xml'
): Promise<ParsedDataPayload> {
  if (format === 'xlsx') {
    const readXlsxFile = (await import('read-excel-file/universal')).default;
    const buffer = await blob.arrayBuffer();
    const rawSheets = await readXlsxFile(buffer);

    const sheets: DataSheet[] = rawSheets.map((s) => {
      const matrix = s.data.map((row) =>
        row.map((cell) => {
          if (cell === null || cell === undefined) return '';
          if (cell instanceof Date) return cell.toISOString();
          return String(cell);
        })
      );
      return matrixToSheet(s.sheet || 'Sheet1', matrix);
    });

    const rawObject =
      sheets.length === 1
        ? sheetToObjects(sheets[0])
        : Object.fromEntries(sheets.map((s) => [s.name, sheetToObjects(s)]));

    return { sheets, rawObject };
  }

  const text = await blob.text();

  if (format === 'csv' || format === 'tsv') {
    const matrix = parseDelimitedText(text, format === 'tsv' ? '\t' : undefined);
    const sheet = matrixToSheet('Sheet1', matrix);
    return {
      sheets: [sheet],
      rawObject: sheetToObjects(sheet),
    };
  }

  if (format === 'json') {
    const parsed = JSON.parse(text);
    return {
      sheets: [objectsToSheet('Data', parsed)],
      rawObject: parsed,
    };
  }

  if (format === 'yaml') {
    const yaml = await import('js-yaml');
    const parsed = yaml.load(text);
    return {
      sheets: [objectsToSheet('Data', parsed)],
      rawObject: parsed,
    };
  }

  if (format === 'xml') {
    if (typeof DOMParser === 'undefined') {
      throw new Error('XML parsing requires DOMParser support');
    }
    const parser = new DOMParser();
    const doc = parser.parseFromString(text, 'application/xml');
    const parseErr = doc.querySelector('parsererror');
    if (parseErr) {
      throw new Error('Invalid XML syntax in uploaded file');
    }
    const rootEl = doc.documentElement;
    const parsedObj = xmlElementToJs(rootEl);

    // If root directly wraps repeated child elements, build table directly from them
    let tableSource: unknown = parsedObj;
    if (parsedObj && typeof parsedObj === 'object' && !Array.isArray(parsedObj)) {
      const vals = Object.values(parsedObj as Record<string, unknown>);
      if (vals.length === 1 && Array.isArray(vals[0])) {
        tableSource = vals[0];
      }
    }

    return {
      sheets: [objectsToSheet(rootEl.tagName || 'XMLData', tableSource)],
      rawObject: { [rootEl.tagName]: parsedObj },
    };
  }

  throw new Error(`Unsupported structured data source format: ${format}`);
}

/**
 * Converts sheets + raw data into DocBlocks for HTML, Markdown, PDF, DOCX, or TXT export.
 */
export function dataPayloadToBlocks(payload: ParsedDataPayload, title?: string): DocBlock[] {
  const blocks: DocBlock[] = [];
  if (title) {
    blocks.push({ type: 'heading', level: 1, runs: [{ text: title }] });
  }

  for (let i = 0; i < payload.sheets.length; i++) {
    const sheet = payload.sheets[i];
    if (payload.sheets.length > 1) {
      blocks.push({ type: 'heading', level: 2, runs: [{ text: sheet.name }] });
    }
    if (sheet.headers.length > 0 || sheet.rows.length > 0) {
      blocks.push({ type: 'table', headers: sheet.headers, rows: sheet.rows });
    }
  }

  return blocks;
}

/**
 * Serializes ParsedDataPayload directly into CSV, TSV, XLSX, JSON, YAML, or XML Blobs.
 */
export async function serializeDataPayload(
  payload: ParsedDataPayload,
  targetFormat: 'xlsx' | 'csv' | 'tsv' | 'json' | 'yaml' | 'xml'
): Promise<{ blob: Blob; customExtension?: string }> {
  const primary = payload.sheets[0] || { name: 'Sheet1', headers: [], rows: [] };

  if (targetFormat === 'csv' || targetFormat === 'tsv') {
    const delimiter = targetFormat === 'tsv' ? '\t' : ',';
    const mime = targetFormat === 'tsv' ? 'text/tab-separated-values' : 'text/csv;charset=utf-8';

    // If multi-sheet workbook -> package all sheets cleanly as CSVs inside a ZIP
    if (payload.sheets.length > 1) {
      const { zipSync } = await import('fflate');
      const zipEntries: Record<string, Uint8Array> = {};
      const encoder = new TextEncoder();

      payload.sheets.forEach((s, idx) => {
        const content = serializeDelimited(s.headers, s.rows, delimiter);
        const safeName = (s.name || `sheet_${idx + 1}`).replace(/[/\\?%*:|"<>]/g, '_');
        zipEntries[`${safeName}.${targetFormat}`] = encoder.encode(content);
      });

      const zipped = zipSync(zipEntries);
      return {
        blob: new Blob([zipped as unknown as BlobPart], { type: 'application/zip' }),
        customExtension: `-${targetFormat}-sheets.zip`,
      };
    }

    const content = serializeDelimited(primary.headers, primary.rows, delimiter);
    return { blob: new Blob([content], { type: mime }) };
  }

  if (targetFormat === 'xlsx') {
    const writeXlsxFile = (await import('write-excel-file/universal')).default;

    const toSheetData = (s: DataSheet) => [
      s.headers.map((h) => ({ value: h, fontWeight: 'bold' as const })),
      ...s.rows.map((r) =>
        r.map((cell) => {
          if (cell !== '' && /^-?\d+(\.\d+)?$/.test(cell) && cell.length < 15) {
            return { value: Number(cell), type: Number };
          }
          return { value: cell, type: String };
        })
      ),
    ];

    if (payload.sheets.length > 1) {
      const sheetsPayload = payload.sheets.map((s) => ({
        data: toSheetData(s),
        sheet: s.name.slice(0, 31) || 'Sheet',
      }));
      const blob = await writeXlsxFile(sheetsPayload).toBlob();
      return { blob };
    }

    const blob = await writeXlsxFile(toSheetData(primary), {
      sheet: primary.name.slice(0, 31) || 'Sheet1',
    }).toBlob();
    return { blob };
  }

  if (targetFormat === 'json') {
    const outObj = payload.rawObject !== undefined ? payload.rawObject : sheetToObjects(primary);
    const jsonText = JSON.stringify(outObj, null, 2);
    return { blob: new Blob([jsonText], { type: 'application/json' }) };
  }

  if (targetFormat === 'yaml') {
    const yaml = await import('js-yaml');
    const outObj = payload.rawObject !== undefined ? payload.rawObject : sheetToObjects(primary);
    const yamlText = yaml.dump(outObj, { indent: 2, lineWidth: 100, noRefs: true });
    return { blob: new Blob([yamlText], { type: 'application/x-yaml' }) };
  }

  if (targetFormat === 'xml') {
    const outObj =
      payload.rawObject !== undefined
        ? payload.rawObject
        : { rows: { row: sheetToObjects(primary) } };
    const xmlBody = `<?xml version="1.0" encoding="UTF-8"?>\n${jsToXml(outObj, 'dataset')}`;
    return { blob: new Blob([xmlBody], { type: 'application/xml' }) };
  }

  throw new Error(`Unsupported target data format: ${targetFormat}`);
}
