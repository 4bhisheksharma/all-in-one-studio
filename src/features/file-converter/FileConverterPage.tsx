import React, { useState, useRef, useEffect, useMemo } from 'react';
import {
  FileText,
  FileType,
  UploadCloud,
  Download,
  Sparkles,
  Copy,
  Check,
  X,
  ArrowRight,
  Layers,
  Scissors,
  ShieldCheck,
  ArrowUp,
  ArrowDown,
  Trash2,
  FolderOpen,
  FileSpreadsheet,
  Image as ImageIcon,
  Eye,
  Info,
  Play,
} from 'lucide-react';
import { PageHeader } from '@/components/layout/PageHeader';
import { AssetPickerDialog } from '@/components/image-picker/AssetPickerDialog';
import { assetService } from '@/services/storage/assetService';
import { downloadService } from '@/services/export/downloadService';
import { formatBytes } from '@/utils/cn';
import { toast } from 'sonner';
import { ImageAsset } from '@/types';
import {
  ACCEPTED_FILE_EXTENSIONS,
  FILE_FORMATS,
  FileFormatId,
  FileFormatMeta,
  POPULAR_CONVERSIONS,
  detectFormatFromFile,
  getSupportedTargetFormats,
} from '@/services/file-converter/conversionRegistry';
import {
  ConversionOutput,
  convertFile,
} from '@/services/file-converter/fileConverterService';
import { PdfExtractMode, getPdfPageCount } from '@/services/file-converter/pdfReader';
import { mergeFilesToPdf, splitPdf } from '@/services/file-converter/pdfWriter';

type WorkspaceTab = 'convert' | 'merge' | 'split';

interface QueuedFileItem {
  id: string;
  file: Blob;
  name: string;
  size: number;
  sourceFormat: FileFormatId;
}

interface MergeQueueItem {
  id: string;
  file: Blob;
  name: string;
  size: number;
  kind: 'pdf' | 'image';
  pageCount?: number;
}

export const FileConverterPage: React.FC = () => {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('convert');
  const [isDragging, setIsDragging] = useState(false);

  // =====================================================
  // TAB 1: UNIVERSAL FILE CONVERTER STATE
  // =====================================================
  const [queuedFiles, setQueuedFiles] = useState<QueuedFileItem[]>([]);
  const [targetFormat, setTargetFormat] = useState<FileFormatId | null>(null);

  // Contextual options
  const [pdfExtractMode, setPdfExtractMode] = useState<PdfExtractMode>('smart-text');
  const [imageScale, setImageScale] = useState<number>(2);
  const [imageQuality, setImageQuality] = useState<number>(90);
  const [pdfPageSize, setPdfPageSize] = useState<'A4' | 'Letter'>('A4');
  const [pdfOrientation, setPdfOrientation] = useState<'portrait' | 'landscape' | 'auto'>('auto');

  const [converting, setConverting] = useState(false);
  const [progress, setProgress] = useState(0);
  const [statusMsg, setStatusMsg] = useState('');

  const [singleResult, setSingleResult] = useState<ConversionOutput | null>(null);
  const [batchResults, setBatchResults] = useState<ConversionOutput[]>([]);
  const [copiedText, setCopiedText] = useState(false);

  // Preview Object URLs managed safely with cleanup
  const [previewImgUrl, setPreviewImgUrl] = useState<string | null>(null);
  const [pageThumbUrls, setPageThumbUrls] = useState<string[]>([]);

  // Studio Library Asset Picker
  const [libraryPickerOpen, setLibraryPickerOpen] = useState(false);

  // =====================================================
  // TAB 2: PDF MERGE STATE
  // =====================================================
  const [mergeItems, setMergeItems] = useState<MergeQueueItem[]>([]);
  const [merging, setMerging] = useState(false);
  const [mergedPdf, setMergedPdf] = useState<{ blob: Blob; pageCount: number; filename: string } | null>(null);

  // =====================================================
  // TAB 3: PDF SPLIT STATE
  // =====================================================
  const [splitSource, setSplitSource] = useState<{ file: Blob; name: string; pageCount: number } | null>(null);
  const [splitMode, setSplitMode] = useState<'each-page' | 'extract-range'>('extract-range');
  const [rangeExpr, setRangeExpr] = useState('1-2');
  const [splitting, setSplitting] = useState(false);
  const [splitOutputs, setSplitOutputs] = useState<{ filename: string; blob: Blob; pageLabel: string }[]>([]);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const mergeInputRef = useRef<HTMLInputElement>(null);
  const splitInputRef = useRef<HTMLInputElement>(null);

  // Revoke single image / page thumbnail URLs cleanly whenever result changes
  useEffect(() => {
    let createdSingle: string | null = null;
    const createdThumbs: string[] = [];

    if (singleResult) {
      if (singleResult.mimeType.startsWith('image/')) {
        createdSingle = URL.createObjectURL(singleResult.blob);
        setPreviewImgUrl(createdSingle);
      } else {
        setPreviewImgUrl(null);
      }

      if (singleResult.pageImages && singleResult.pageImages.length > 0) {
        for (const p of singleResult.pageImages) {
          createdThumbs.push(URL.createObjectURL(p.blob));
        }
        setPageThumbUrls(createdThumbs);
      } else {
        setPageThumbUrls([]);
      }
    } else {
      setPreviewImgUrl(null);
      setPageThumbUrls([]);
    }

    return () => {
      if (createdSingle) URL.revokeObjectURL(createdSingle);
      for (const u of createdThumbs) URL.revokeObjectURL(u);
    };
  }, [singleResult]);

  // Compute valid targets shared across all currently queued files (intersection for batch, full list for single)
  const availableTargets: FileFormatMeta[] = useMemo(() => {
    if (queuedFiles.length === 0) return [];
    const firstTargets = getSupportedTargetFormats(queuedFiles[0].sourceFormat);
    if (queuedFiles.length === 1) return firstTargets;

    return firstTargets.filter((candidate) =>
      queuedFiles.every((qf) =>
        getSupportedTargetFormats(qf.sourceFormat).some((t) => t.id === candidate.id)
      )
    );
  }, [queuedFiles]);

  // Auto-select sensible default target whenever availableTargets change
  useEffect(() => {
    if (availableTargets.length === 0) {
      setTargetFormat(null);
      return;
    }
    if (!targetFormat || !availableTargets.some((t) => t.id === targetFormat)) {
      const firstFmt = queuedFiles[0]?.sourceFormat;
      if (firstFmt === 'pdf' && availableTargets.some((t) => t.id === 'docx')) {
        setTargetFormat('docx');
      } else if (firstFmt === 'docx' && availableTargets.some((t) => t.id === 'pdf')) {
        setTargetFormat('pdf');
      } else {
        setTargetFormat(availableTargets[0].id);
      }
    }
  }, [availableTargets, queuedFiles, targetFormat]);

  const handleFilesAdded = (fileList: FileList | File[]) => {
    const incoming = Array.from(fileList);
    if (incoming.length === 0) return;

    const accepted: QueuedFileItem[] = [];
    const rejected: string[] = [];

    for (const f of incoming) {
      const fmt = detectFormatFromFile(f);
      if (!fmt || getSupportedTargetFormats(fmt).length === 0) {
        rejected.push(f.name);
        continue;
      }
      accepted.push({
        id: `${f.name}-${f.size}-${Date.now()}-${Math.random()}`,
        file: f,
        name: f.name,
        size: f.size,
        sourceFormat: fmt,
      });
    }

    if (rejected.length > 0) {
      toast.error(`Unsupported file type: ${rejected.join(', ')}`);
    }

    if (accepted.length > 0) {
      setQueuedFiles(accepted);
      setSingleResult(null);
      setBatchResults([]);
      setProgress(0);
      setStatusMsg('');
    }
  };

  const handleLibraryImagesSelected = async (assets: ImageAsset[]) => {
    if (assets.length === 0) return;
    const loaded: QueuedFileItem[] = [];
    for (const a of assets) {
      const blob = await assetService.getAssetBlob(a.id);
      if (!blob) continue;
      const fmt = detectFormatFromFile({ name: a.filename, type: a.mimeType });
      if (!fmt) continue;
      loaded.push({
        id: `${a.id}-${Date.now()}`,
        file: blob,
        name: a.filename,
        size: blob.size,
        sourceFormat: fmt,
      });
    }
    if (loaded.length > 0) {
      setQueuedFiles(loaded);
      setSingleResult(null);
      setBatchResults([]);
      toast.success(`Loaded ${loaded.length} image(s) from Studio Library`);
    }
  };

  const handleConvert = async () => {
    if (queuedFiles.length === 0 || !targetFormat) {
      toast.error('Please upload a file and select a target format.');
      return;
    }

    setConverting(true);
    setProgress(2);
    setStatusMsg('Starting conversion...');
    setSingleResult(null);
    setBatchResults([]);

    try {
      if (queuedFiles.length === 1) {
        const item = queuedFiles[0];
        const output = await convertFile(item.file, item.name, item.sourceFormat, targetFormat, {
          pdfExtractMode,
          imageScale,
          imageQuality,
          pdfPageSize,
          pdfOrientation,
          onProgress: (pct, msg) => {
            setProgress(pct);
            setStatusMsg(msg);
          },
        });
        setSingleResult(output);
        toast.success(`Converted ${item.name} to ${FILE_FORMATS[targetFormat].shortLabel}`);
      } else {
        const outputs: ConversionOutput[] = [];
        for (let i = 0; i < queuedFiles.length; i++) {
          const item = queuedFiles[i];
          setStatusMsg(`Converting (${i + 1}/${queuedFiles.length}): ${item.name}...`);
          setProgress(Math.round((i / queuedFiles.length) * 95));

          const output = await convertFile(item.file, item.name, item.sourceFormat, targetFormat, {
            pdfExtractMode,
            imageScale,
            imageQuality,
            pdfPageSize,
            pdfOrientation,
          });
          outputs.push(output);
        }
        setProgress(100);
        setStatusMsg(`Converted ${outputs.length} files`);
        setBatchResults(outputs);
        toast.success(`Successfully converted ${outputs.length} files!`);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'File conversion failed');
      setProgress(0);
      setStatusMsg('');
    } finally {
      setConverting(false);
    }
  };

  const handleDownloadBatchZip = async () => {
    if (batchResults.length === 0) return;
    try {
      const { zipSync } = await import('fflate');
      const entries: Record<string, Uint8Array> = {};
      for (const item of batchResults) {
        let name = item.filename;
        let idx = 1;
        while (entries[name]) {
          const dot = item.filename.lastIndexOf('.');
          const base = dot > -1 ? item.filename.slice(0, dot) : item.filename;
          const ext = dot > -1 ? item.filename.slice(dot) : '';
          name = `${base} (${idx++})${ext}`;
        }
        entries[name] = new Uint8Array(await item.blob.arrayBuffer());
      }
      const zipped = zipSync(entries);
      const zipBlob = new Blob([zipped as unknown as BlobPart], { type: 'application/zip' });
      downloadService.downloadBlob(zipBlob, `converted-${targetFormat || 'files'}-${Date.now()}.zip`);
      toast.success('Downloaded ZIP archive');
    } catch {
      toast.error('Failed to build ZIP archive');
    }
  };

  const handleCopyPreview = async () => {
    if (!singleResult?.previewText) return;
    try {
      await navigator.clipboard.writeText(singleResult.previewText);
      setCopiedText(true);
      toast.success('Copied output text to clipboard');
      setTimeout(() => setCopiedText(false), 2000);
    } catch {
      toast.error('Failed to copy text');
    }
  };

  // =====================================================
  // MERGE HANDLERS
  // =====================================================
  const handleAddMergeFiles = async (fileList: FileList | File[]) => {
    const incoming = Array.from(fileList);
    const items: MergeQueueItem[] = [];

    for (const f of incoming) {
      const fmt = detectFormatFromFile(f);
      if (fmt === 'pdf') {
        let pageCount: number | undefined;
        try {
          pageCount = await getPdfPageCount(f);
        } catch {
          pageCount = undefined;
        }
        items.push({
          id: `${f.name}-${Date.now()}-${Math.random()}`,
          file: f,
          name: f.name,
          size: f.size,
          kind: 'pdf',
          pageCount,
        });
      } else if (fmt && FILE_FORMATS[fmt].category === 'image') {
        items.push({
          id: `${f.name}-${Date.now()}-${Math.random()}`,
          file: f,
          name: f.name,
          size: f.size,
          kind: 'image',
          pageCount: 1,
        });
      } else {
        toast.error(`Skipped "${f.name}" — only PDF & images can be merged into PDF.`);
      }
    }

    if (items.length > 0) {
      setMergeItems((prev) => [...prev, ...items]);
      setMergedPdf(null);
    }
  };

  const moveMergeItem = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= mergeItems.length) return;
    const copy = [...mergeItems];
    const [moved] = copy.splice(index, 1);
    copy.splice(target, 0, moved);
    setMergeItems(copy);
    setMergedPdf(null);
  };

  const handleExecuteMerge = async () => {
    if (mergeItems.length === 0) {
      toast.error('Add at least one PDF or image to merge.');
      return;
    }
    setMerging(true);
    try {
      const res = await mergeFilesToPdf(
        mergeItems.map((item) => ({
          blob: item.file,
          kind: item.kind,
          name: item.name,
        }))
      );
      setMergedPdf({
        blob: res.blob,
        pageCount: res.pageCount,
        filename: `merged-document-${Date.now()}.pdf`,
      });
      toast.success(`Merged into ${res.pageCount}-page PDF!`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'PDF merge failed');
    } finally {
      setMerging(false);
    }
  };

  // =====================================================
  // SPLIT HANDLERS
  // =====================================================
  const handleSelectSplitPdf = async (fileList: FileList | File[]) => {
    const f = Array.from(fileList)[0];
    if (!f) return;
    if (detectFormatFromFile(f) !== 'pdf') {
      toast.error('Please upload a PDF file to split.');
      return;
    }
    try {
      const count = await getPdfPageCount(f);
      setSplitSource({ file: f, name: f.name, pageCount: count });
      setRangeExpr(count > 1 ? `1-${Math.min(2, count)}` : '1');
      setSplitOutputs([]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not read PDF');
    }
  };

  const handleExecuteSplit = async () => {
    if (!splitSource) return;
    setSplitting(true);
    setSplitOutputs([]);
    try {
      const parts = await splitPdf(splitSource.file, splitSource.name, splitMode, rangeExpr);
      setSplitOutputs(parts);
      toast.success(
        splitMode === 'extract-range'
          ? 'Extracted selected PDF pages!'
          : `Split into ${parts.length} single-page PDFs!`
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'PDF split failed');
    } finally {
      setSplitting(false);
    }
  };

  const handleDownloadSplitZip = async () => {
    if (splitOutputs.length === 0) return;
    const { zipSync } = await import('fflate');
    const entries: Record<string, Uint8Array> = {};
    for (const part of splitOutputs) {
      entries[part.filename] = new Uint8Array(await part.blob.arrayBuffer());
    }
    const zipped = zipSync(entries);
    const zipBlob = new Blob([zipped as unknown as BlobPart], { type: 'application/zip' });
    const cleanBase = splitSource?.name.replace(/\.pdf$/i, '') || 'split-pdf';
    downloadService.downloadBlob(zipBlob, `${cleanBase}-split-pages.zip`);
    toast.success('Downloaded split pages ZIP');
  };

  // Grouping targets cleanly for display
  const groupedTargets = useMemo(() => {
    const docs = availableTargets.filter((t) => t.category === 'document');
    const data = availableTargets.filter((t) => t.category === 'data');
    const images = availableTargets.filter((t) => t.category === 'image');
    return { docs, data, images };
  }, [availableTargets]);

  const primarySource = queuedFiles[0]?.sourceFormat || null;
  const showsPdfExtractOptions =
    primarySource === 'pdf' &&
    targetFormat &&
    ['docx', 'txt', 'md', 'html'].includes(targetFormat);
  const showsPdfImageOptions =
    primarySource === 'pdf' &&
    targetFormat &&
    ['png', 'jpg', 'webp'].includes(targetFormat);
  const showsPdfPageOptions =
    targetFormat === 'pdf' && primarySource && FILE_FORMATS[primarySource].category !== 'image';

  return (
    <div className="space-y-6 pb-16">
      <PageHeader
        title="Universal File & Document Converter"
        description="Convert PDF to Word, Word to PDF, Excel/CSV/JSON/YAML/XML, Markdown/HTML, and merge or split PDFs 100% inside your browser."
        actions={
          <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-emerald-700 dark:text-emerald-400 text-[11px] font-semibold">
            <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
            <span>100% Offline &amp; Local • Zero Server Uploads</span>
          </div>
        }
      />

      {/* Mode Switcher Tabs */}
      <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-xl bg-zinc-100 dark:bg-[#121217] border border-zinc-200 dark:border-zinc-800 max-w-xl">
        <button
          type="button"
          onClick={() => setActiveTab('convert')}
          className={`flex-1 flex items-center justify-center gap-2 py-2 px-3 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
            activeTab === 'convert'
              ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-sm'
              : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
          }`}
        >
          <FileType className="w-3.5 h-3.5" />
          <span>File Converter</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('merge')}
          className={`flex-1 flex items-center justify-center gap-2 py-2 px-3 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
            activeTab === 'merge'
              ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-sm'
              : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
          }`}
        >
          <Layers className="w-3.5 h-3.5" />
          <span>Merge PDF &amp; Images</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('split')}
          className={`flex-1 flex items-center justify-center gap-2 py-2 px-3 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
            activeTab === 'split'
              ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-sm'
              : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
          }`}
        >
          <Scissors className="w-3.5 h-3.5" />
          <span>Split / Extract PDF</span>
        </button>
      </div>

      {/* ================================================================ */}
      {/* TAB 1: UNIVERSAL FILE CONVERTER                                  */}
      {/* ================================================================ */}
      {activeTab === 'convert' && (
        <div className="space-y-6">
          {/* Popular Conversion Matrix Quick Chips (Shown before upload) */}
          {queuedFiles.length === 0 && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              {POPULAR_CONVERSIONS.map((pair) => (
                <button
                  key={`${pair.from}-${pair.to}`}
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="p-3 rounded-xl bg-white dark:bg-[#0e0e11] border border-zinc-200 dark:border-zinc-800 hover:border-zinc-400 dark:hover:border-zinc-600 text-left transition-all cursor-pointer group"
                >
                  <div className="flex items-center justify-between gap-1 mb-1">
                    <span className="text-[10px] uppercase tracking-wider font-mono px-1.5 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400">
                      {pair.tag}
                    </span>
                    <ArrowRight className="w-3 h-3 text-zinc-400 group-hover:translate-x-0.5 transition-transform" />
                  </div>
                  <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                    {pair.label}
                  </div>
                </button>
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Left Column: File Dropzone / Source Info + Output Preview */}
            <div className="lg:col-span-7 space-y-4">
              {/* Dropzone */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragging(false);
                  if (e.dataTransfer.files.length > 0) {
                    handleFilesAdded(e.dataTransfer.files);
                  }
                }}
                className={`relative rounded-2xl border-2 border-dashed p-6 sm:p-8 text-center transition-all ${
                  isDragging
                    ? 'border-emerald-500 bg-emerald-500/5'
                    : queuedFiles.length > 0
                    ? 'border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#0e0e11]'
                    : 'border-zinc-300 dark:border-zinc-800 bg-white dark:bg-[#0e0e11] hover:border-zinc-400 dark:hover:border-zinc-700'
                }`}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept={ACCEPTED_FILE_EXTENSIONS}
                  onChange={(e) => {
                    if (e.target.files) handleFilesAdded(e.target.files);
                    e.target.value = '';
                  }}
                  className="hidden"
                />

                {queuedFiles.length === 0 ? (
                  <div className="space-y-4 max-w-md mx-auto">
                    <div className="w-12 h-12 rounded-2xl bg-zinc-100 dark:bg-zinc-800/80 border border-zinc-200 dark:border-zinc-700/60 flex items-center justify-center mx-auto text-zinc-700 dark:text-zinc-200">
                      <UploadCloud className="w-6 h-6" />
                    </div>
                    <div className="space-y-1">
                      <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                        Drop any document, spreadsheet, data, or image file
                      </h3>
                      <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
                        Supports <strong>PDF, Word (.docx), Excel (.xlsx), CSV, TSV, JSON, YAML, XML, Markdown, HTML, TXT, RTF</strong>, and <strong>PNG/JPG/WebP/SVG</strong>. Select multiple files for batch ZIP export.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="px-4 py-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-zinc-200 text-white dark:text-zinc-900 text-xs font-semibold shadow-sm transition-all cursor-pointer"
                      >
                        Browse Computer Files
                      </button>
                      <button
                        type="button"
                        onClick={() => setLibraryPickerOpen(true)}
                        className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-800 dark:text-zinc-200 text-xs font-medium border border-zinc-200 dark:border-zinc-700 transition-colors cursor-pointer"
                      >
                        <FolderOpen className="w-3.5 h-3.5" />
                        <span>Pick Image from Library</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3 text-left">
                    <div className="flex items-center justify-between pb-2 border-b border-zinc-100 dark:border-zinc-800/80">
                      <span className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                        Selected Input ({queuedFiles.length} file{queuedFiles.length === 1 ? '' : 's'})
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          className="text-xs text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200 underline cursor-pointer"
                        >
                          Change File(s)
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setQueuedFiles([]);
                            setSingleResult(null);
                            setBatchResults([]);
                            setProgress(0);
                          }}
                          className="p-1 rounded hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-500 hover:text-rose-500 transition-colors cursor-pointer"
                          title="Clear selection"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    <div className="space-y-2 max-h-52 overflow-y-auto pr-1">
                      {queuedFiles.map((qf) => {
                        const meta = FILE_FORMATS[qf.sourceFormat];
                        return (
                          <div
                            key={qf.id}
                            className="flex items-center justify-between p-2.5 rounded-xl bg-zinc-50 dark:bg-[#141418] border border-zinc-200 dark:border-zinc-800"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <span className="px-2 py-1 rounded-md bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 font-mono text-[10px] font-bold shrink-0">
                                {meta.shortLabel}
                              </span>
                              <div className="min-w-0">
                                <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                                  {qf.name}
                                </div>
                                <div className="text-[11px] text-zinc-500 font-mono">
                                  {formatBytes(qf.size)} • {meta.label}
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Progress Indicator */}
              {converting && (
                <div className="p-4 rounded-2xl bg-white dark:bg-[#0e0e11] border border-zinc-200 dark:border-zinc-800 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-zinc-700 dark:text-zinc-300 flex items-center gap-2">
                      <Sparkles className="w-3.5 h-3.5 animate-spin text-emerald-500" />
                      {statusMsg || 'Converting...'}
                    </span>
                    <span className="font-mono font-semibold text-zinc-900 dark:text-zinc-100">
                      {progress}%
                    </span>
                  </div>
                  <div className="w-full h-1.5 bg-zinc-200 dark:bg-zinc-800 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-emerald-500 transition-all duration-200 rounded-full"
                      style={{ width: `${Math.max(4, progress)}%` }}
                    />
                  </div>
                </div>
              )}

              {/* Single Conversion Output & Preview Card */}
              {singleResult && (
                <div className="p-5 rounded-2xl bg-white dark:bg-[#0e0e11] border border-emerald-500/30 space-y-4 shadow-sm">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-zinc-100 dark:border-zinc-800/80">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 text-[10px] font-bold uppercase">
                          Ready
                        </span>
                        <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 truncate max-w-xs sm:max-w-sm">
                          {singleResult.filename}
                        </h3>
                      </div>
                      <p className="text-[11px] font-mono text-zinc-500 mt-0.5">
                        Output size: {formatBytes(singleResult.blob.size)}
                        {singleResult.pageCount ? ` • ${singleResult.pageCount} page(s)` : ''}
                      </p>
                    </div>

                    <div className="flex items-center gap-2">
                      {singleResult.previewText && (
                        <button
                          type="button"
                          onClick={handleCopyPreview}
                          className="flex items-center gap-1.5 px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-800 text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-700 transition-colors cursor-pointer"
                        >
                          {copiedText ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                          <span>Copy</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          downloadService.downloadBlob(singleResult.blob, singleResult.filename)
                        }
                        className="flex items-center gap-2 px-4 py-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-zinc-200 text-white dark:text-zinc-900 text-xs font-semibold shadow-sm transition-all cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Download</span>
                      </button>
                    </div>
                  </div>

                  {/* Notes / Warnings */}
                  {singleResult.notes && singleResult.notes.length > 0 && (
                    <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/20 text-xs text-amber-800 dark:text-amber-300 flex items-start gap-2">
                      <Info className="w-4 h-4 shrink-0 mt-0.5" />
                      <div className="space-y-0.5 text-[11px]">
                        {singleResult.notes.map((n, idx) => (
                          <div key={idx}>{n}</div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Multi-page PDF -> Images grid */}
                  {pageThumbUrls.length > 1 && singleResult.pageImages && (
                    <div className="space-y-2">
                      <div className="text-xs font-medium text-zinc-700 dark:text-zinc-300 flex items-center gap-1.5">
                        <ImageIcon className="w-3.5 h-3.5" />
                        <span>Rendered Pages ({pageThumbUrls.length}) — Packaged inside ZIP above or download individually:</span>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 max-h-80 overflow-y-auto pr-1">
                        {pageThumbUrls.map((url, idx) => {
                          const pInfo = singleResult.pageImages?.[idx];
                          return (
                            <div
                              key={url}
                              className="group relative rounded-lg border border-zinc-200 dark:border-zinc-800 overflow-hidden bg-zinc-100 dark:bg-zinc-900"
                            >
                              <img src={url} alt={`Page ${idx + 1}`} className="w-full h-36 object-contain" />
                              {pInfo && (
                                <button
                                  type="button"
                                  onClick={() => downloadService.downloadBlob(pInfo.blob, pInfo.filename)}
                                  className="w-full py-1.5 px-2 bg-zinc-900/90 text-white text-[10px] font-mono flex items-center justify-between hover:bg-zinc-800 cursor-pointer"
                                >
                                  <span>Page {pInfo.pageNumber}</span>
                                  <Download className="w-3 h-3" />
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Single Image Output Preview */}
                  {previewImgUrl && (
                    <div className="rounded-xl bg-zinc-100 dark:bg-[#141418] border border-zinc-200 dark:border-zinc-800 p-3 flex items-center justify-center">
                      <img
                        src={previewImgUrl}
                        alt="Converted output preview"
                        className="max-h-72 max-w-full object-contain rounded"
                      />
                    </div>
                  )}

                  {/* Rendered HTML Preview */}
                  {singleResult.previewHtml && (
                    <div className="space-y-1.5">
                      <div className="text-xs font-medium text-zinc-600 dark:text-zinc-400 flex items-center gap-1.5">
                        <Eye className="w-3.5 h-3.5" />
                        <span>Rendered HTML Preview</span>
                      </div>
                      <iframe
                        title="HTML Output Preview"
                        sandbox=""
                        srcDoc={singleResult.previewHtml}
                        className="w-full h-64 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white"
                      />
                    </div>
                  )}

                  {/* Text / Markdown / Data Code Preview */}
                  {singleResult.previewText && !singleResult.previewHtml && (
                    <div className="space-y-1.5">
                      <div className="text-xs font-medium text-zinc-600 dark:text-zinc-400 flex items-center gap-1.5">
                        <FileText className="w-3.5 h-3.5" />
                        <span>Content Preview</span>
                      </div>
                      <pre className="p-3.5 rounded-xl bg-zinc-50 dark:bg-[#141418] border border-zinc-200 dark:border-zinc-800 text-[11px] font-mono text-zinc-800 dark:text-zinc-200 max-h-64 overflow-auto whitespace-pre-wrap wrap-break-word">
                        {singleResult.previewText}
                      </pre>
                    </div>
                  )}
                </div>
              )}

              {/* Batch Output Card */}
              {batchResults.length > 0 && (
                <div className="p-5 rounded-2xl bg-emerald-500/5 border border-emerald-500/25 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                        {batchResults.length} Files Converted Successfully
                      </h3>
                      <p className="text-xs text-zinc-500 dark:text-zinc-400">
                        Download all converted files together as a ZIP or pick individual items below.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={handleDownloadBatchZip}
                      className="flex items-center gap-2 px-4 py-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-zinc-200 text-white dark:text-zinc-900 text-xs font-semibold shadow-sm cursor-pointer"
                    >
                      <Download className="w-4 h-4" />
                      <span>Download All (.ZIP)</span>
                    </button>
                  </div>

                  <div className="space-y-1.5 max-h-60 overflow-y-auto">
                    {batchResults.map((res, idx) => (
                      <div
                        key={`${res.filename}-${idx}`}
                        className="flex items-center justify-between p-2.5 rounded-lg bg-white dark:bg-[#0e0e11] border border-zinc-200 dark:border-zinc-800 text-xs"
                      >
                        <div className="min-w-0">
                          <span className="font-medium text-zinc-900 dark:text-zinc-100 truncate block">
                            {res.filename}
                          </span>
                          <span className="text-[10px] font-mono text-zinc-500">
                            {formatBytes(res.blob.size)}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => downloadService.downloadBlob(res.blob, res.filename)}
                          className="p-1.5 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-600 dark:text-zinc-300 cursor-pointer"
                          title="Download file"
                        >
                          <Download className="w-4 h-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Right Column: Target Format & Options Panel */}
            <div className="lg:col-span-5 p-5 rounded-2xl bg-white dark:bg-[#0e0e11] border border-zinc-200 dark:border-zinc-800 space-y-5 shadow-sm">
              <div className="flex items-center justify-between pb-3 border-b border-zinc-100 dark:border-zinc-800/80">
                <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
                  <FileSpreadsheet className="w-4 h-4 text-emerald-500" />
                  Target Output Format
                </h3>
                {availableTargets.length > 0 && (
                  <span className="text-[11px] font-mono text-zinc-500">
                    {availableTargets.length} option{availableTargets.length === 1 ? '' : 's'}
                  </span>
                )}
              </div>

              {queuedFiles.length === 0 ? (
                <div className="py-10 text-center space-y-2 text-xs text-zinc-500 dark:text-zinc-400">
                  <p>Upload a file on the left to see every supported target format and conversion option.</p>
                </div>
              ) : availableTargets.length === 0 ? (
                <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/20 text-xs text-amber-700 dark:text-amber-300">
                  Mixed batch files have no common target format. Try uploading files of the same type together.
                </div>
              ) : (
                <div className="space-y-4">
                  {/* Grouped Format Grid */}
                  {[
                    { label: 'Documents', items: groupedTargets.docs },
                    { label: 'Spreadsheets & Data', items: groupedTargets.data },
                    { label: 'Images', items: groupedTargets.images },
                  ]
                    .filter((g) => g.items.length > 0)
                    .map((group) => (
                      <div key={group.label} className="space-y-1.5">
                        <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                          {group.label}
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          {group.items.map((fmt) => {
                            const selected = targetFormat === fmt.id;
                            return (
                              <button
                                key={fmt.id}
                                type="button"
                                onClick={() => setTargetFormat(fmt.id)}
                                className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                                  selected
                                    ? 'bg-zinc-900 dark:bg-zinc-100 border-zinc-900 dark:border-zinc-100 text-white dark:text-zinc-900 shadow-xs'
                                    : 'bg-zinc-50 dark:bg-[#141418] border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300 hover:border-zinc-400 dark:hover:border-zinc-600'
                                }`}
                              >
                                <div className="flex items-center justify-between gap-1">
                                  <span className="text-xs font-bold">{fmt.shortLabel}</span>
                                  <span className="text-[10px] font-mono opacity-75">
                                    {fmt.primaryExtension}
                                  </span>
                                </div>
                                <div className="text-[10px] opacity-80 truncate mt-0.5">
                                  {fmt.label}
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))}

                  {/* Contextual Options: PDF -> Word/Text Extraction Mode */}
                  {showsPdfExtractOptions && (
                    <div className="pt-3 border-t border-zinc-100 dark:border-zinc-800/80 space-y-2">
                      <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300 block">
                        PDF Content Extraction Mode
                      </label>
                      <select
                        value={pdfExtractMode}
                        onChange={(e) => setPdfExtractMode(e.target.value as PdfExtractMode)}
                        className="w-full px-3 py-2 rounded-lg bg-zinc-50 dark:bg-[#141418] border border-zinc-200 dark:border-zinc-800 text-xs text-zinc-900 dark:text-zinc-100"
                      >
                        <option value="smart-text">Smart Editable Text (Headings &amp; Paragraphs)</option>
                        <option value="hybrid">Hybrid (Editable Text + Visual Snapshots)</option>
                        <option value="layout-images">Preserve Exact Layout (Page Images in Doc)</option>
                        <option value="ocr">Scanned PDF OCR (Extract Text via Tesseract)</option>
                      </select>
                      <p className="text-[10px] text-zinc-500 leading-relaxed">
                        Smart mode automatically falls back to visual page snapshots if a page is scanned without selectable text, or choose OCR to recognize scanned text locally.
                      </p>
                    </div>
                  )}

                  {/* Contextual Options: PDF -> Image Scale & Quality */}
                  {showsPdfImageOptions && (
                    <div className="pt-3 border-t border-zinc-100 dark:border-zinc-800/80 space-y-3">
                      <div className="space-y-1.5">
                        <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300 block">
                          Render Resolution (DPI Scale)
                        </label>
                        <div className="grid grid-cols-3 gap-2">
                          {[
                            { val: 1, label: '1× (72 DPI)' },
                            { val: 2, label: '2× (144 DPI)' },
                            { val: 3, label: '3× (216 DPI)' },
                          ].map((opt) => (
                            <button
                              key={opt.val}
                              type="button"
                              onClick={() => setImageScale(opt.val)}
                              className={`py-1.5 px-2 rounded-lg text-[11px] font-medium border cursor-pointer ${
                                imageScale === opt.val
                                  ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 border-zinc-900 dark:border-zinc-100'
                                  : 'bg-zinc-50 dark:bg-[#141418] border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400'
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>
                      {targetFormat !== 'png' && (
                        <div className="space-y-1">
                          <div className="flex justify-between text-xs">
                            <span className="text-zinc-600 dark:text-zinc-400">Image Quality</span>
                            <span className="font-mono font-semibold">{imageQuality}%</span>
                          </div>
                          <input
                            type="range"
                            min={20}
                            max={100}
                            value={imageQuality}
                            onChange={(e) => setImageQuality(Number(e.target.value))}
                            className="w-full accent-zinc-900 dark:accent-zinc-100"
                          />
                        </div>
                      )}
                    </div>
                  )}

                  {/* Contextual Options: Document / Data -> PDF Page Setup */}
                  {showsPdfPageOptions && (
                    <div className="pt-3 border-t border-zinc-100 dark:border-zinc-800/80 grid grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                          Page Size
                        </label>
                        <select
                          value={pdfPageSize}
                          onChange={(e) => setPdfPageSize(e.target.value as 'A4' | 'Letter')}
                          className="w-full px-2.5 py-1.5 rounded-lg bg-zinc-50 dark:bg-[#141418] border border-zinc-200 dark:border-zinc-800 text-xs"
                        >
                          <option value="A4">A4</option>
                          <option value="Letter">US Letter</option>
                        </select>
                      </div>
                      <div className="space-y-1">
                        <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                          Orientation
                        </label>
                        <select
                          value={pdfOrientation}
                          onChange={(e) =>
                            setPdfOrientation(e.target.value as 'portrait' | 'landscape' | 'auto')
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg bg-zinc-50 dark:bg-[#141418] border border-zinc-200 dark:border-zinc-800 text-xs"
                        >
                          <option value="auto">Auto (Wide Tables ➔ Landscape)</option>
                          <option value="portrait">Portrait</option>
                          <option value="landscape">Landscape</option>
                        </select>
                      </div>
                    </div>
                  )}

                  {/* Convert Action Button */}
                  <button
                    type="button"
                    disabled={converting || !targetFormat}
                    onClick={handleConvert}
                    className="w-full flex items-center justify-center gap-2 py-3 rounded-xl bg-zinc-900 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-zinc-200 text-white dark:text-zinc-900 font-semibold text-xs shadow-sm transition-all active:scale-[0.98] disabled:opacity-40 cursor-pointer"
                  >
                    {converting ? (
                      <>
                        <Sparkles className="w-4 h-4 animate-spin" />
                        <span>Converting...</span>
                      </>
                    ) : (
                      <>
                        <Play className="w-4 h-4 fill-current" />
                        <span>
                          Convert {queuedFiles.length > 1 ? `${queuedFiles.length} Files ` : ''}to{' '}
                          {targetFormat ? FILE_FORMATS[targetFormat].shortLabel : ''}
                        </span>
                      </>
                    )}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ================================================================ */}
      {/* TAB 2: MERGE PDF & IMAGES                                        */}
      {/* ================================================================ */}
      {activeTab === 'merge' && (
        <div className="p-6 rounded-2xl bg-white dark:bg-[#0e0e11] border border-zinc-200 dark:border-zinc-800 space-y-5 shadow-sm">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-zinc-100 dark:border-zinc-800/80">
            <div>
              <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                Combine PDFs &amp; Images into One PDF
              </h3>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Add PDF documents and PNG/JPG/WebP images, arrange page order, and compile a unified PDF client-side.
              </p>
            </div>

            <div>
              <input
                ref={mergeInputRef}
                type="file"
                multiple
                accept=".pdf,.png,.jpg,.jpeg,.webp,.bmp,.gif,.svg"
                onChange={(e) => {
                  if (e.target.files) handleAddMergeFiles(e.target.files);
                  e.target.value = '';
                }}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => mergeInputRef.current?.click()}
                className="px-4 py-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-zinc-200 text-white dark:text-zinc-900 text-xs font-semibold cursor-pointer"
              >
                + Add PDFs or Images
              </button>
            </div>
          </div>

          {mergeItems.length === 0 ? (
            <div className="py-12 text-center border-2 border-dashed border-zinc-200 dark:border-zinc-800 rounded-xl text-xs text-zinc-500">
              Click <strong>+ Add PDFs or Images</strong> above to queue documents for merging.
            </div>
          ) : (
            <div className="space-y-4">
              <div className="space-y-2">
                {mergeItems.map((item, idx) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between p-3 rounded-xl bg-zinc-50 dark:bg-[#141418] border border-zinc-200 dark:border-zinc-800"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="font-mono text-xs text-zinc-400 w-5">{idx + 1}.</span>
                      <span className="px-2 py-0.5 rounded bg-zinc-200 dark:bg-zinc-800 font-mono text-[10px] font-bold uppercase text-zinc-700 dark:text-zinc-300">
                        {item.kind}
                      </span>
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                          {item.name}
                        </div>
                        <div className="text-[11px] font-mono text-zinc-500">
                          {formatBytes(item.size)}
                          {item.pageCount !== undefined ? ` • ${item.pageCount} page(s)` : ''}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => moveMergeItem(idx, -1)}
                        className="p-1.5 rounded hover:bg-zinc-200 dark:hover:bg-zinc-700 disabled:opacity-30 cursor-pointer"
                        title="Move up"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === mergeItems.length - 1}
                        onClick={() => moveMergeItem(idx, 1)}
                        className="p-1.5 rounded hover:bg-zinc-200 dark:hover:bg-zinc-700 disabled:opacity-30 cursor-pointer"
                        title="Move down"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setMergeItems((prev) => prev.filter((x) => x.id !== item.id))}
                        className="p-1.5 rounded hover:bg-rose-500/10 text-zinc-500 hover:text-rose-500 cursor-pointer"
                        title="Remove"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setMergeItems([]);
                    setMergedPdf(null);
                  }}
                  className="text-xs text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 cursor-pointer"
                >
                  Clear All
                </button>
                <button
                  type="button"
                  disabled={merging}
                  onClick={handleExecuteMerge}
                  className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-zinc-200 text-white dark:text-zinc-900 text-xs font-semibold cursor-pointer disabled:opacity-40"
                >
                  {merging ? <Sparkles className="w-4 h-4 animate-spin" /> : <Layers className="w-4 h-4" />}
                  <span>{merging ? 'Merging...' : 'Merge into Single PDF'}</span>
                </button>
              </div>

              {mergedPdf && (
                <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/25 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                      {mergedPdf.filename}
                    </div>
                    <div className="text-xs font-mono text-zinc-500">
                      {mergedPdf.pageCount} pages • {formatBytes(mergedPdf.blob.size)}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => downloadService.downloadBlob(mergedPdf.blob, mergedPdf.filename)}
                    className="flex items-center gap-2 px-4 py-2 rounded-lg bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 text-xs font-semibold cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                    <span>Download Merged PDF</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ================================================================ */}
      {/* TAB 3: SPLIT / EXTRACT PDF PAGES                                 */}
      {/* ================================================================ */}
      {activeTab === 'split' && (
        <div className="p-6 rounded-2xl bg-white dark:bg-[#0e0e11] border border-zinc-200 dark:border-zinc-800 space-y-5 shadow-sm">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-zinc-100 dark:border-zinc-800/80">
            <div>
              <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                Split PDF or Extract Specific Pages
              </h3>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Break a multi-page PDF into single pages (ZIP) or pull out exact page ranges cleanly.
              </p>
            </div>

            <div>
              <input
                ref={splitInputRef}
                type="file"
                accept=".pdf"
                onChange={(e) => {
                  if (e.target.files) handleSelectSplitPdf(e.target.files);
                  e.target.value = '';
                }}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => splitInputRef.current?.click()}
                className="px-4 py-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-zinc-200 text-white dark:text-zinc-900 text-xs font-semibold cursor-pointer"
              >
                {splitSource ? 'Choose Different PDF' : 'Select PDF File'}
              </button>
            </div>
          </div>

          {!splitSource ? (
            <div className="py-12 text-center border-2 border-dashed border-zinc-200 dark:border-zinc-800 rounded-xl text-xs text-zinc-500">
              Upload any PDF file to inspect its page count and split or extract pages.
            </div>
          ) : (
            <div className="space-y-4">
              <div className="p-3.5 rounded-xl bg-zinc-50 dark:bg-[#141418] border border-zinc-200 dark:border-zinc-800 flex items-center justify-between">
                <div>
                  <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                    {splitSource.name}
                  </div>
                  <div className="text-[11px] font-mono text-zinc-500">
                    {splitSource.pageCount} pages • {formatBytes(splitSource.file.size)}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setSplitMode('extract-range')}
                  className={`p-3.5 rounded-xl border text-left cursor-pointer ${
                    splitMode === 'extract-range'
                      ? 'bg-zinc-900 dark:bg-zinc-100 border-zinc-900 dark:border-zinc-100 text-white dark:text-zinc-900'
                      : 'bg-zinc-50 dark:bg-[#141418] border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300'
                  }`}
                >
                  <div className="text-xs font-bold">Extract Custom Page Range</div>
                  <div className="text-[11px] opacity-80 mt-0.5">
                    Creates a single PDF containing only specified pages (e.g. 1-3, 5).
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setSplitMode('each-page')}
                  className={`p-3.5 rounded-xl border text-left cursor-pointer ${
                    splitMode === 'each-page'
                      ? 'bg-zinc-900 dark:bg-zinc-100 border-zinc-900 dark:border-zinc-100 text-white dark:text-zinc-900'
                      : 'bg-zinc-50 dark:bg-[#141418] border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300'
                  }`}
                >
                  <div className="text-xs font-bold">Split Into Individual Pages</div>
                  <div className="text-[11px] opacity-80 mt-0.5">
                    Breaks every page into separate single-page PDFs (download as ZIP).
                  </div>
                </button>
              </div>

              {splitMode === 'extract-range' && (
                <div className="space-y-1.5 max-w-sm">
                  <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    Page Numbers / Ranges (1 to {splitSource.pageCount})
                  </label>
                  <input
                    type="text"
                    value={rangeExpr}
                    onChange={(e) => setRangeExpr(e.target.value)}
                    placeholder="e.g. 1-3, 5, 8-10"
                    className="w-full px-3 py-2 rounded-lg bg-zinc-50 dark:bg-[#141418] border border-zinc-200 dark:border-zinc-800 text-xs font-mono"
                  />
                </div>
              )}

              <button
                type="button"
                disabled={splitting}
                onClick={handleExecuteSplit}
                className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-zinc-200 text-white dark:text-zinc-900 text-xs font-semibold cursor-pointer disabled:opacity-40"
              >
                {splitting ? <Sparkles className="w-4 h-4 animate-spin" /> : <Scissors className="w-4 h-4" />}
                <span>{splitting ? 'Splitting PDF...' : 'Split PDF'}</span>
              </button>

              {splitOutputs.length > 0 && (
                <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/25 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                      Generated {splitOutputs.length} PDF file{splitOutputs.length === 1 ? '' : 's'}
                    </span>
                    {splitOutputs.length > 1 && (
                      <button
                        type="button"
                        onClick={handleDownloadSplitZip}
                        className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 text-xs font-semibold cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Download All (.ZIP)</span>
                      </button>
                    )}
                  </div>

                  <div className="space-y-1.5 max-h-56 overflow-y-auto">
                    {splitOutputs.map((out) => (
                      <div
                        key={out.filename}
                        className="flex items-center justify-between p-2.5 rounded-lg bg-white dark:bg-[#0e0e11] border border-zinc-200 dark:border-zinc-800 text-xs"
                      >
                        <div>
                          <div className="font-medium text-zinc-900 dark:text-zinc-100">{out.filename}</div>
                          <div className="text-[10px] font-mono text-zinc-500">
                            {out.pageLabel} • {formatBytes(out.blob.size)}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => downloadService.downloadBlob(out.blob, out.filename)}
                          className="p-1.5 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                          title="Download PDF"
                        >
                          <Download className="w-4 h-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Library Asset Picker Modal */}
      <AssetPickerDialog
        open={libraryPickerOpen}
        onClose={() => setLibraryPickerOpen(false)}
        multiSelect
        title="Pick Image(s) for File Conversion"
        description="Select images from your Studio Library to convert into PDF, Word (.docx), ICO, or other image formats."
        onSelect={handleLibraryImagesSelected}
      />
    </div>
  );
};
