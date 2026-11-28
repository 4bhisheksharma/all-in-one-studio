export type FileFormatId =
  | 'pdf'
  | 'docx'
  | 'md'
  | 'html'
  | 'txt'
  | 'rtf'
  | 'xlsx'
  | 'csv'
  | 'tsv'
  | 'json'
  | 'yaml'
  | 'xml'
  | 'png'
  | 'jpg'
  | 'webp'
  | 'bmp'
  | 'gif'
  | 'svg'
  | 'ico';

export type FormatCategory = 'document' | 'data' | 'image';

export interface FileFormatMeta {
  id: FileFormatId;
  label: string;
  shortLabel: string;
  extensions: string[];
  primaryExtension: string;
  mimeType: string;
  mimeAliases?: string[];
  category: FormatCategory;
  badge: string;
  description: string;
}

export const FILE_FORMATS: Record<FileFormatId, FileFormatMeta> = {
  pdf: {
    id: 'pdf',
    label: 'PDF Document',
    shortLabel: 'PDF',
    extensions: ['.pdf'],
    primaryExtension: '.pdf',
    mimeType: 'application/pdf',
    category: 'document',
    badge: 'PDF',
    description: 'Portable Document Format with paginated layout and embedded assets.',
  },
  docx: {
    id: 'docx',
    label: 'Word Document (.docx)',
    shortLabel: 'DOCX',
    extensions: ['.docx'],
    primaryExtension: '.docx',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    category: 'document',
    badge: 'Word',
    description: 'Microsoft Word OpenXML document with headings, tables, and styled text.',
  },
  md: {
    id: 'md',
    label: 'Markdown',
    shortLabel: 'MD',
    extensions: ['.md', '.markdown'],
    primaryExtension: '.md',
    mimeType: 'text/markdown',
    mimeAliases: ['text/x-markdown'],
    category: 'document',
    badge: 'Docs',
    description: 'Lightweight structured text formatting with headings, lists, and tables.',
  },
  html: {
    id: 'html',
    label: 'HTML Web Page',
    shortLabel: 'HTML',
    extensions: ['.html', '.htm'],
    primaryExtension: '.html',
    mimeType: 'text/html',
    category: 'document',
    badge: 'Web',
    description: 'Self-contained formatted HTML5 document ready for browsers.',
  },
  txt: {
    id: 'txt',
    label: 'Plain Text',
    shortLabel: 'TXT',
    extensions: ['.txt', '.log'],
    primaryExtension: '.txt',
    mimeType: 'text/plain',
    category: 'document',
    badge: 'Text',
    description: 'Clean UTF-8 unformatted text compatible with any editor.',
  },
  rtf: {
    id: 'rtf',
    label: 'Rich Text Format',
    shortLabel: 'RTF',
    extensions: ['.rtf'],
    primaryExtension: '.rtf',
    mimeType: 'application/rtf',
    mimeAliases: ['text/rtf'],
    category: 'document',
    badge: 'Text',
    description: 'Legacy rich-text document readable across word processors.',
  },
  xlsx: {
    id: 'xlsx',
    label: 'Excel Workbook (.xlsx)',
    shortLabel: 'XLSX',
    extensions: ['.xlsx'],
    primaryExtension: '.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    category: 'data',
    badge: 'Excel',
    description: 'Microsoft Excel OpenXML spreadsheet supporting multi-sheet tables.',
  },
  csv: {
    id: 'csv',
    label: 'CSV Spreadsheet',
    shortLabel: 'CSV',
    extensions: ['.csv'],
    primaryExtension: '.csv',
    mimeType: 'text/csv',
    category: 'data',
    badge: 'Table',
    description: 'Comma-separated values compatible with Excel, Sheets, and Python.',
  },
  tsv: {
    id: 'tsv',
    label: 'TSV (Tab-Separated)',
    shortLabel: 'TSV',
    extensions: ['.tsv'],
    primaryExtension: '.tsv',
    mimeType: 'text/tab-separated-values',
    category: 'data',
    badge: 'Table',
    description: 'Tab-delimited flat file for structured tabular data.',
  },
  json: {
    id: 'json',
    label: 'JSON Data',
    shortLabel: 'JSON',
    extensions: ['.json'],
    primaryExtension: '.json',
    mimeType: 'application/json',
    category: 'data',
    badge: 'Data',
    description: 'JavaScript Object Notation for APIs, configs, and structured datasets.',
  },
  yaml: {
    id: 'yaml',
    label: 'YAML Config',
    shortLabel: 'YAML',
    extensions: ['.yaml', '.yml'],
    primaryExtension: '.yaml',
    mimeType: 'application/x-yaml',
    mimeAliases: ['text/yaml', 'text/x-yaml'],
    category: 'data',
    badge: 'Config',
    description: 'Human-readable structured serialization commonly used in DevOps.',
  },
  xml: {
    id: 'xml',
    label: 'XML Document',
    shortLabel: 'XML',
    extensions: ['.xml'],
    primaryExtension: '.xml',
    mimeType: 'application/xml',
    mimeAliases: ['text/xml'],
    category: 'data',
    badge: 'Markup',
    description: 'Extensible Markup Language structured tree.',
  },
  png: {
    id: 'png',
    label: 'PNG Image',
    shortLabel: 'PNG',
    extensions: ['.png'],
    primaryExtension: '.png',
    mimeType: 'image/png',
    category: 'image',
    badge: 'Lossless',
    description: 'Lossless raster image preserving crisp details and transparency.',
  },
  jpg: {
    id: 'jpg',
    label: 'JPEG Image',
    shortLabel: 'JPG',
    extensions: ['.jpg', '.jpeg'],
    primaryExtension: '.jpg',
    mimeType: 'image/jpeg',
    category: 'image',
    badge: 'Photo',
    description: 'Compact lossy raster format ideal for photos and page scans.',
  },
  webp: {
    id: 'webp',
    label: 'WebP Image',
    shortLabel: 'WEBP',
    extensions: ['.webp'],
    primaryExtension: '.webp',
    mimeType: 'image/webp',
    category: 'image',
    badge: 'Web',
    description: 'High-efficiency modern web raster image with alpha support.',
  },
  bmp: {
    id: 'bmp',
    label: 'BMP Bitmap',
    shortLabel: 'BMP',
    extensions: ['.bmp'],
    primaryExtension: '.bmp',
    mimeType: 'image/bmp',
    category: 'image',
    badge: 'Raw',
    description: 'Uncompressed 32-bit Windows bitmap image.',
  },
  gif: {
    id: 'gif',
    label: 'GIF Image',
    shortLabel: 'GIF',
    extensions: ['.gif'],
    primaryExtension: '.gif',
    mimeType: 'image/gif',
    category: 'image',
    badge: 'Legacy',
    description: 'Graphics Interchange Format raster image.',
  },
  svg: {
    id: 'svg',
    label: 'SVG Vector',
    shortLabel: 'SVG',
    extensions: ['.svg'],
    primaryExtension: '.svg',
    mimeType: 'image/svg+xml',
    category: 'image',
    badge: 'Vector',
    description: 'Scalable Vector Graphics XML format.',
  },
  ico: {
    id: 'ico',
    label: 'ICO Favicon',
    shortLabel: 'ICO',
    extensions: ['.ico'],
    primaryExtension: '.ico',
    mimeType: 'image/x-icon',
    mimeAliases: ['image/vnd.microsoft.icon'],
    category: 'image',
    badge: 'Icon',
    description: 'Multi-resolution 16–64px Windows & browser icon bundle.',
  },
};

export const CONVERSION_MATRIX: Record<FileFormatId, FileFormatId[]> = {
  pdf: ['docx', 'txt', 'md', 'html', 'png', 'jpg', 'webp'],
  docx: ['pdf', 'html', 'md', 'txt'],
  md: ['pdf', 'docx', 'html', 'txt'],
  html: ['pdf', 'docx', 'md', 'txt'],
  txt: ['pdf', 'docx', 'md', 'html'],
  rtf: ['pdf', 'docx', 'txt', 'md', 'html'],
  xlsx: ['csv', 'tsv', 'json', 'yaml', 'xml', 'html', 'md', 'pdf', 'docx', 'txt'],
  csv: ['xlsx', 'tsv', 'json', 'yaml', 'xml', 'html', 'md', 'pdf', 'docx', 'txt'],
  tsv: ['csv', 'xlsx', 'json', 'yaml', 'xml', 'html', 'md', 'pdf', 'docx', 'txt'],
  json: ['csv', 'tsv', 'xlsx', 'yaml', 'xml', 'html', 'md', 'pdf', 'docx', 'txt'],
  yaml: ['json', 'csv', 'tsv', 'xlsx', 'xml', 'html', 'md', 'pdf', 'docx', 'txt'],
  xml: ['json', 'yaml', 'csv', 'tsv', 'xlsx', 'html', 'md', 'pdf', 'docx', 'txt'],
  png: ['pdf', 'docx', 'jpg', 'webp', 'bmp', 'ico'],
  jpg: ['pdf', 'docx', 'png', 'webp', 'bmp', 'ico'],
  webp: ['pdf', 'docx', 'png', 'jpg', 'bmp', 'ico'],
  bmp: ['pdf', 'docx', 'png', 'jpg', 'webp', 'ico'],
  gif: ['pdf', 'docx', 'png', 'jpg', 'webp'],
  svg: ['pdf', 'docx', 'png', 'jpg', 'webp', 'ico'],
  ico: ['png', 'jpg', 'webp'],
};

export const ACCEPTED_SOURCE_FORMATS: FileFormatId[] = Object.keys(FILE_FORMATS).filter(
  (id) => (CONVERSION_MATRIX[id as FileFormatId] || []).length > 0
) as FileFormatId[];

export const ACCEPTED_FILE_EXTENSIONS = Array.from(
  new Set(ACCEPTED_SOURCE_FORMATS.flatMap((id) => FILE_FORMATS[id].extensions))
).join(',');

export const POPULAR_CONVERSIONS: {
  from: FileFormatId;
  to: FileFormatId;
  label: string;
  tag: string;
}[] = [
  { from: 'pdf', to: 'docx', label: 'PDF ➔ Word (.docx)', tag: 'Most Popular' },
  { from: 'docx', to: 'pdf', label: 'Word ➔ PDF', tag: 'Most Popular' },
  { from: 'pdf', to: 'png', label: 'PDF ➔ PNG Images', tag: 'Pages' },
  { from: 'png', to: 'pdf', label: 'Image ➔ PDF', tag: 'Instant' },
  { from: 'xlsx', to: 'csv', label: 'Excel ➔ CSV / JSON', tag: 'Data' },
  { from: 'csv', to: 'xlsx', label: 'CSV ➔ Excel (.xlsx)', tag: 'Data' },
  { from: 'md', to: 'pdf', label: 'Markdown ➔ PDF / Word', tag: 'Docs' },
  { from: 'json', to: 'yaml', label: 'JSON ↔ YAML', tag: 'Config' },
];

/**
 * Detects a FileFormatId from a File object or { name, type } descriptor.
 */
export function detectFormatFromFile(file: { name: string; type?: string }): FileFormatId | null {
  const lowerName = (file.name || '').toLowerCase();
  const dotIdx = lowerName.lastIndexOf('.');
  if (dotIdx !== -1) {
    const ext = lowerName.slice(dotIdx);
    for (const meta of Object.values(FILE_FORMATS)) {
      if (meta.extensions.includes(ext)) {
        return meta.id;
      }
    }
  }

  const mime = (file.type || '').toLowerCase().split(';')[0].trim();
  if (mime) {
    for (const meta of Object.values(FILE_FORMATS)) {
      if (meta.mimeType === mime || meta.mimeAliases?.includes(mime)) {
        return meta.id;
      }
    }
  }

  return null;
}

/**
 * Returns supported target formats for a given source format.
 */
export function getSupportedTargetFormats(source: FileFormatId): FileFormatMeta[] {
  const ids = CONVERSION_MATRIX[source] || [];
  return ids.map((id) => FILE_FORMATS[id]).filter(Boolean);
}

/**
 * Replaces file extension cleanly for output filenames.
 */
export function buildOutputFilename(originalName: string, targetFormat: FileFormatId, customExt?: string): string {
  const base = originalName.replace(/\.[^/.]+$/, '') || 'converted';
  const ext = customExt ?? FILE_FORMATS[targetFormat].primaryExtension;
  return `${base}${ext}`;
}
