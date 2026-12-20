import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  ScanLine,
  UploadCloud,
  Camera,
  FolderOpen,
  Download,
  FileText,
  Sparkles,
  RotateCw,
  RotateCcw,
  Maximize2,
  RefreshCw,
  Sliders,
  Trash2,
  ChevronLeft,
  ChevronRight,
  Plus,
  Check,
  Wand2,
  Contrast,
  Image as ImageIcon,
  Archive,
  X,
  FolderPlus,
} from 'lucide-react';
import { PageHeader } from '@/components/layout/PageHeader';
import { AssetPickerDialog } from '@/components/image-picker/AssetPickerDialog';
import { assetService } from '@/services/storage/assetService';
import { downloadService } from '@/services/export/downloadService';
import { formatBytes } from '@/utils/cn';
import { ImageAsset } from '@/types';
import { toast } from 'sonner';
import {
  DEFAULT_SCAN_QUAD,
  FULL_IMAGE_QUAD,
  Point2D,
  ScanAdjustments,
  ScanFilterPreset,
  ScanPdfPageSize,
  ScanQuad,
  buildPdfFromScannedPages,
  detectDocumentQuadFromSource,
  renderFilteredScanBlob,
  warpDocumentToCanvas,
} from '@/services/image-processing/documentScannerService';

type DragTarget =
  | 'topLeft'
  | 'topRight'
  | 'bottomRight'
  | 'bottomLeft'
  | 'edgeTop'
  | 'edgeRight'
  | 'edgeBottom'
  | 'edgeLeft';

interface ScannedPageItem {
  id: string;
  filename: string;
  sourceBlob: Blob;
  sourceUrl: string;
  sourceWidth: number;
  sourceHeight: number;
  quad: ScanQuad;
  confidence: 'detected' | 'fallback';
  filter: ScanFilterPreset;
  adjustments: ScanAdjustments;
  warpedCanvas: HTMLCanvasElement | null;
  scannedBlob: Blob | null;
  scannedUrl: string | null;
  scannedWidth: number;
  scannedHeight: number;
  stage: 'adjust' | 'preview';
}

const FILTER_OPTIONS: { id: ScanFilterPreset; label: string; desc: string }[] = [
  { id: 'magic-color', label: 'Magic Color', desc: 'Bright paper + vivid ink' },
  { id: 'bw-document', label: 'B&W Print', desc: 'Crisp shadow-free text' },
  { id: 'grayscale', label: 'Grayscale', desc: 'Smooth monochrome scan' },
  { id: 'original', label: 'Original', desc: 'True color unwarped crop' },
];

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

function lerpPoint(a: Point2D, b: Point2D, t: number): Point2D {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

function loadImageElement(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to load image'));
    img.src = url;
  });
}

async function rotateBlob90(blob: Blob, degrees: 90 | -90): Promise<Blob> {
  const url = URL.createObjectURL(blob);
  try {
    const img = await loadImageElement(url);
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    const canvas = document.createElement('canvas');
    canvas.width = h;
    canvas.height = w;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D context unavailable');
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate((degrees * Math.PI) / 180);
    ctx.drawImage(img, -w / 2, -h / 2);

    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Rotation failed'))),
        blob.type === 'image/jpeg' ? 'image/jpeg' : 'image/png',
        0.95
      );
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

export const DocumentScannerPage: React.FC = () => {
  const [pages, setPages] = useState<ScannedPageItem[]>([]);
  const [activeIndex, setActiveIndex] = useState<number>(0);

  // Global defaults & export controls
  const [defaultFilter, setDefaultFilter] = useState<ScanFilterPreset>('magic-color');
  const [imageFormat, setImageFormat] = useState<'image/jpeg' | 'image/png'>('image/jpeg');
  const [pdfPageSize, setPdfPageSize] = useState<ScanPdfPageSize>('a4-fit');
  const [pdfFilename, setPdfFilename] = useState<string>('scanned-document');

  // Processing & status
  const [processingPage, setProcessingPage] = useState<boolean>(false);
  const [exportingPdf, setExportingPdf] = useState<boolean>(false);
  const [savingLibrary, setSavingLibrary] = useState<boolean>(false);
  const [isDraggingFile, setIsDraggingFile] = useState<boolean>(false);

  // Library modal & Camera modal
  const [libraryOpen, setLibraryOpen] = useState<boolean>(false);
  const [cameraOpen, setCameraOpen] = useState<boolean>(false);
  const [cameraError, setCameraError] = useState<string | null>(null);

  // Corner Drag State
  const [draggingHandle, setDraggingHandle] = useState<DragTarget | null>(null);
  const [dragStartPt, setDragStartPt] = useState<{ x: number; y: number } | null>(null);
  const [dragStartQuad, setDragStartQuad] = useState<ScanQuad | null>(null);
  const [loupeCoords, setLoupeCoords] = useState<Point2D | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const sourceImgRef = useRef<HTMLImageElement | null>(null);
  const loupeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const pagesRef = useRef<ScannedPageItem[]>([]);
  pagesRef.current = pages;

  // Revoke all remaining URLs on unmount
  useEffect(() => {
    return () => {
      for (const p of pagesRef.current) {
        URL.revokeObjectURL(p.sourceUrl);
        if (p.scannedUrl) URL.revokeObjectURL(p.scannedUrl);
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, []);

  const activePage = pages[activeIndex] || null;

  /**
   * Warps a source blob using a quad, applies filter, and updates scanned result.
   */
  const runWarpAndEnhance = async (
    item: ScannedPageItem,
    nextQuad: ScanQuad = item.quad,
    nextFilter: ScanFilterPreset = item.filter,
    nextAdjust: ScanAdjustments = item.adjustments,
    fmt: 'image/jpeg' | 'image/png' = imageFormat
  ): Promise<Partial<ScannedPageItem>> => {
    const img = await loadImageElement(item.sourceUrl);
    const warpedCanvas = warpDocumentToCanvas(img, nextQuad, 0, 2200);
    const { blob } = await renderFilteredScanBlob(
      warpedCanvas,
      nextFilter,
      nextAdjust,
      fmt,
      0.92
    );
    const scannedUrl = URL.createObjectURL(blob);
    return {
      quad: nextQuad,
      filter: nextFilter,
      adjustments: nextAdjust,
      warpedCanvas,
      scannedBlob: blob,
      scannedUrl,
      scannedWidth: warpedCanvas.width,
      scannedHeight: warpedCanvas.height,
    };
  };

  /**
   * Imports one or more image Blobs: auto-detects 4 document corners and auto-scans.
   */
  const addScannedBlobs = async (
    inputs: { blob: Blob; name: string }[],
    openMode: 'auto-detect-then-preview' | 'adjust-first' = 'auto-detect-then-preview'
  ) => {
    if (inputs.length === 0) return;
    setProcessingPage(true);

    try {
      const created: ScannedPageItem[] = [];

      for (const { blob, name } of inputs) {
        const sourceUrl = URL.createObjectURL(blob);
        const img = await loadImageElement(sourceUrl);
        const detection = detectDocumentQuadFromSource(img);

        const baseItem: ScannedPageItem = {
          id: `${Date.now()}-${Math.random()}`,
          filename: name,
          sourceBlob: blob,
          sourceUrl,
          sourceWidth: img.naturalWidth || img.width || 800,
          sourceHeight: img.naturalHeight || img.height || 1000,
          quad: detection.quad,
          confidence: detection.confidence,
          filter: defaultFilter,
          adjustments: { brightness: 0, contrast: 0 },
          warpedCanvas: null,
          scannedBlob: null,
          scannedUrl: null,
          scannedWidth: 0,
          scannedHeight: 0,
          stage: openMode === 'adjust-first' && inputs.length === 1 ? 'adjust' : 'preview',
        };

        const rendered = await runWarpAndEnhance(baseItem);
        created.push({ ...baseItem, ...rendered });
      }

      setPages((prev) => {
        const next = [...prev, ...created];
        setActiveIndex(prev.length);
        return next;
      });

      if (created.length === 1) {
        const c = created[0];
        toast.success(
          c.confidence === 'detected'
            ? 'Document edges auto-detected & cropped!'
            : 'Loaded photo (adjust 4 corners if needed)'
        );
      } else {
        toast.success(`Auto-scanned & cropped ${created.length} document pages!`);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to process scanned image');
    } finally {
      setProcessingPage(false);
    }
  };

  const handleFileInput = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const valid = Array.from(fileList)
      .filter((f) => f.type.startsWith('image/') || /\.(png|jpe?g|webp|bmp)$/i.test(f.name))
      .map((f) => ({ blob: f, name: f.name }));

    if (valid.length === 0) {
      toast.error('Please upload image files (JPG, PNG, WebP, BMP).');
      return;
    }
    addScannedBlobs(valid);
  };

  const handleLibraryPick = async (assets: ImageAsset[]) => {
    if (assets.length === 0) return;
    const inputs: { blob: Blob; name: string }[] = [];
    for (const asset of assets) {
      const blob = await assetService.getAssetBlob(asset.id);
      if (blob) inputs.push({ blob, name: asset.filename });
    }
    addScannedBlobs(inputs);
  };

  // Re-enhance non-destructively when filter / adjustments / output format changes
  const updateActiveEnhancement = async (
    nextFilter: ScanFilterPreset,
    nextAdjust: ScanAdjustments,
    nextFormat: 'image/jpeg' | 'image/png' = imageFormat
  ) => {
    if (!activePage || !activePage.warpedCanvas) return;
    setProcessingPage(true);
    try {
      const { blob } = await renderFilteredScanBlob(
        activePage.warpedCanvas,
        nextFilter,
        nextAdjust,
        nextFormat,
        0.92
      );
      const nextUrl = URL.createObjectURL(blob);
      setPages((prev) =>
        prev.map((p, idx) => {
          if (idx !== activeIndex) return p;
          if (p.scannedUrl) URL.revokeObjectURL(p.scannedUrl);
          return {
            ...p,
            filter: nextFilter,
            adjustments: nextAdjust,
            scannedBlob: blob,
            scannedUrl: nextUrl,
          };
        })
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Filter failed');
    } finally {
      setProcessingPage(false);
    }
  };

  // Apply corner changes & switch to scanned result preview
  const handleApplyCropAndScan = async (targetIdx = activeIndex) => {
    const target = pages[targetIdx];
    if (!target) return;
    setProcessingPage(true);
    try {
      const patch = await runWarpAndEnhance(target);
      setPages((prev) =>
        prev.map((p, idx) => {
          if (idx !== targetIdx) return p;
          if (p.scannedUrl) URL.revokeObjectURL(p.scannedUrl);
          return { ...p, ...patch, stage: 'preview' };
        })
      );
      toast.success('Perspective crop & enhancement applied');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Perspective crop failed');
    } finally {
      setProcessingPage(false);
    }
  };

  // Auto re-detect corners on active page
  const handleReDetectCorners = async () => {
    if (!activePage) return;
    try {
      const img = await loadImageElement(activePage.sourceUrl);
      const res = detectDocumentQuadFromSource(img);
      setPages((prev) =>
        prev.map((p, idx) =>
          idx === activeIndex
            ? { ...p, quad: res.quad, confidence: res.confidence }
            : p
        )
      );
      toast.success(
        res.confidence === 'detected'
          ? 'Re-detected document corners!'
          : 'No sharp outer edge found; placed inset frame.'
      );
    } catch {
      toast.error('Auto-detection failed');
    }
  };

  // Rotate active source image 90 degrees CW or CCW and re-detect/warp
  const handleRotateActive = async (degrees: 90 | -90) => {
    if (!activePage) return;
    setProcessingPage(true);
    try {
      const rotatedBlob = await rotateBlob90(activePage.sourceBlob, degrees);
      const nextSourceUrl = URL.createObjectURL(rotatedBlob);
      const img = await loadImageElement(nextSourceUrl);
      const detection = detectDocumentQuadFromSource(img);

      const updatedBase: ScannedPageItem = {
        ...activePage,
        sourceBlob: rotatedBlob,
        sourceUrl: nextSourceUrl,
        sourceWidth: img.naturalWidth || img.width,
        sourceHeight: img.naturalHeight || img.height,
        quad: detection.quad,
        confidence: detection.confidence,
      };
      const patch = await runWarpAndEnhance(updatedBase);

      setPages((prev) =>
        prev.map((p, idx) => {
          if (idx !== activeIndex) return p;
          URL.revokeObjectURL(p.sourceUrl);
          if (p.scannedUrl) URL.revokeObjectURL(p.scannedUrl);
          return { ...updatedBase, ...patch };
        })
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Rotation failed');
    } finally {
      setProcessingPage(false);
    }
  };

  // =====================================================
  // INTERACTIVE 4-CORNER / 4-EDGE DRAG & MAGNIFIER LOUPE
  // =====================================================
  useEffect(() => {
    const canvas = loupeCanvasRef.current;
    const img = sourceImgRef.current;
    if (!loupeCoords || !canvas || !img) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const natW = img.naturalWidth || img.width;
    const natH = img.naturalHeight || img.height;
    const patchSize = Math.max(40, Math.min(natW, natH) * 0.14);
    const cx = loupeCoords.x * natW;
    const cy = loupeCoords.y * natH;

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#09090b';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(
      img,
      cx - patchSize / 2,
      cy - patchSize / 2,
      patchSize,
      patchSize,
      0,
      0,
      canvas.width,
      canvas.height
    );

    ctx.strokeStyle = '#10b981';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(canvas.width / 2, 0);
    ctx.lineTo(canvas.width / 2, canvas.height);
    ctx.moveTo(0, canvas.height / 2);
    ctx.lineTo(canvas.width, canvas.height / 2);
    ctx.stroke();
  }, [loupeCoords]);

  const updateLoupePreview = useCallback((normPt: Point2D | null) => {
    setLoupeCoords(normPt);
  }, []);

  const handleStartDrag = (
    e: React.PointerEvent | React.MouseEvent,
    target: DragTarget
  ) => {
    if (!activePage) return;
    e.stopPropagation();
    e.preventDefault();
    setDraggingHandle(target);
    setDragStartPt({ x: e.clientX, y: e.clientY });
    setDragStartQuad({
      topLeft: { ...activePage.quad.topLeft },
      topRight: { ...activePage.quad.topRight },
      bottomRight: { ...activePage.quad.bottomRight },
      bottomLeft: { ...activePage.quad.bottomLeft },
    });

    if (
      target === 'topLeft' ||
      target === 'topRight' ||
      target === 'bottomRight' ||
      target === 'bottomLeft'
    ) {
      updateLoupePreview(activePage.quad[target]);
    }
  };

  const handleDragMove = useCallback(
    (e: PointerEvent | MouseEvent) => {
      if (!draggingHandle || !dragStartPt || !dragStartQuad || !sourceImgRef.current) return;

      const rect = sourceImgRef.current.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const dx = (e.clientX - dragStartPt.x) / rect.width;
      const dy = (e.clientY - dragStartPt.y) / rect.height;

      const next: ScanQuad = {
        topLeft: { ...dragStartQuad.topLeft },
        topRight: { ...dragStartQuad.topRight },
        bottomRight: { ...dragStartQuad.bottomRight },
        bottomLeft: { ...dragStartQuad.bottomLeft },
      };

      if (draggingHandle === 'topLeft') {
        next.topLeft = { x: clamp01(dragStartQuad.topLeft.x + dx), y: clamp01(dragStartQuad.topLeft.y + dy) };
        updateLoupePreview(next.topLeft);
      } else if (draggingHandle === 'topRight') {
        next.topRight = { x: clamp01(dragStartQuad.topRight.x + dx), y: clamp01(dragStartQuad.topRight.y + dy) };
        updateLoupePreview(next.topRight);
      } else if (draggingHandle === 'bottomRight') {
        next.bottomRight = { x: clamp01(dragStartQuad.bottomRight.x + dx), y: clamp01(dragStartQuad.bottomRight.y + dy) };
        updateLoupePreview(next.bottomRight);
      } else if (draggingHandle === 'bottomLeft') {
        next.bottomLeft = { x: clamp01(dragStartQuad.bottomLeft.x + dx), y: clamp01(dragStartQuad.bottomLeft.y + dy) };
        updateLoupePreview(next.bottomLeft);
      } else if (draggingHandle === 'edgeTop') {
        next.topLeft = { x: clamp01(dragStartQuad.topLeft.x + dx), y: clamp01(dragStartQuad.topLeft.y + dy) };
        next.topRight = { x: clamp01(dragStartQuad.topRight.x + dx), y: clamp01(dragStartQuad.topRight.y + dy) };
      } else if (draggingHandle === 'edgeBottom') {
        next.bottomLeft = { x: clamp01(dragStartQuad.bottomLeft.x + dx), y: clamp01(dragStartQuad.bottomLeft.y + dy) };
        next.bottomRight = { x: clamp01(dragStartQuad.bottomRight.x + dx), y: clamp01(dragStartQuad.bottomRight.y + dy) };
      } else if (draggingHandle === 'edgeLeft') {
        next.topLeft = { x: clamp01(dragStartQuad.topLeft.x + dx), y: clamp01(dragStartQuad.topLeft.y + dy) };
        next.bottomLeft = { x: clamp01(dragStartQuad.bottomLeft.x + dx), y: clamp01(dragStartQuad.bottomLeft.y + dy) };
      } else if (draggingHandle === 'edgeRight') {
        next.topRight = { x: clamp01(dragStartQuad.topRight.x + dx), y: clamp01(dragStartQuad.topRight.y + dy) };
        next.bottomRight = { x: clamp01(dragStartQuad.bottomRight.x + dx), y: clamp01(dragStartQuad.bottomRight.y + dy) };
      }

      setPages((prev) =>
        prev.map((p, idx) => (idx === activeIndex ? { ...p, quad: next } : p))
      );
    },
    [draggingHandle, dragStartPt, dragStartQuad, activeIndex, updateLoupePreview]
  );

  const handleDragEnd = useCallback(() => {
    setDraggingHandle(null);
    setDragStartPt(null);
    setDragStartQuad(null);
    setLoupeCoords(null);
  }, []);

  useEffect(() => {
    if (!draggingHandle) return;
    window.addEventListener('pointermove', handleDragMove);
    window.addEventListener('pointerup', handleDragEnd);
    window.addEventListener('mousemove', handleDragMove);
    window.addEventListener('mouseup', handleDragEnd);
    return () => {
      window.removeEventListener('pointermove', handleDragMove);
      window.removeEventListener('pointerup', handleDragEnd);
      window.removeEventListener('mousemove', handleDragMove);
      window.removeEventListener('mouseup', handleDragEnd);
    };
  }, [draggingHandle, handleDragMove, handleDragEnd]);

  // =====================================================
  // LIVE CAMERA CAPTURE MODAL
  // =====================================================
  const openCamera = async () => {
    setCameraError(null);
    setCameraOpen(true);
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraError('Camera API is unavailable in this browser. Please upload a photo instead.');
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } },
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
      }
    } catch (err) {
      setCameraError(
        err instanceof Error
          ? `Camera access denied or unavailable: ${err.message}`
          : 'Could not start camera'
      );
    }
  };

  const closeCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraOpen(false);
  };

  const captureFromCamera = async () => {
    const video = videoRef.current;
    if (!video || video.videoWidth <= 0) return;

    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', 0.94)
    );
    closeCamera();
    if (blob) {
      await addScannedBlobs([
        { blob, name: `camera-scan-${Date.now()}.jpg` },
      ]);
    }
  };

  // =====================================================
  // PAGE QUEUE & EXPORTS (IMAGES / ZIP / PDF / LIBRARY)
  // =====================================================
  const removePage = (idx: number) => {
    const removed = pages[idx];
    if (removed) {
      URL.revokeObjectURL(removed.sourceUrl);
      if (removed.scannedUrl) URL.revokeObjectURL(removed.scannedUrl);
    }
    const next = pages.filter((_, i) => i !== idx);
    setPages(next);
    setActiveIndex((cur) => Math.max(0, Math.min(cur, next.length - 1)));
  };

  const movePage = (idx: number, delta: -1 | 1) => {
    const target = idx + delta;
    if (target < 0 || target >= pages.length) return;
    const next = [...pages];
    const [moved] = next.splice(idx, 1);
    next.splice(target, 0, moved);
    setPages(next);
    setActiveIndex(target);
  };

  const handleDownloadSingleImage = (page: ScannedPageItem) => {
    if (!page.scannedBlob) return;
    const ext = imageFormat === 'image/png' ? '.png' : '.jpg';
    const base = page.filename.replace(/\.[^/.]+$/, '') || 'scan';
    downloadService.downloadBlob(page.scannedBlob, `${base}-scanned${ext}`);
    toast.success('Downloaded scanned image');
  };

  const handleDownloadAllZip = async () => {
    const ready = pages.filter((p) => p.scannedBlob);
    if (ready.length === 0) return;
    try {
      const { zipSync } = await import('fflate');
      const entries: Record<string, Uint8Array> = {};
      const ext = imageFormat === 'image/png' ? '.png' : '.jpg';
      for (let i = 0; i < ready.length; i++) {
        const p = ready[i];
        if (!p.scannedBlob) continue;
        const base = p.filename.replace(/\.[^/.]+$/, '') || `page-${i + 1}`;
        entries[`${String(i + 1).padStart(2, '0')}-${base}-scanned${ext}`] = new Uint8Array(
          await p.scannedBlob.arrayBuffer()
        );
      }
      const zipped = zipSync(entries);
      const zipBlob = new Blob([zipped as unknown as BlobPart], { type: 'application/zip' });
      downloadService.downloadBlob(zipBlob, `${pdfFilename || 'scanned-pages'}-images.zip`);
      toast.success(`Downloaded ${ready.length} scanned images as ZIP`);
    } catch {
      toast.error('Failed to bundle ZIP');
    }
  };

  const handleExportPdf = async () => {
    const scanBlobs = pages
      .map((p) => p.scannedBlob)
      .filter((b): b is Blob => b !== null);
    if (scanBlobs.length === 0) {
      toast.error('Scan at least one page before creating a PDF');
      return;
    }

    setExportingPdf(true);
    try {
      const res = await buildPdfFromScannedPages(scanBlobs, pdfPageSize);
      const safeName = (pdfFilename.trim() || 'scanned-document').replace(/\.pdf$/i, '');
      downloadService.downloadBlob(res.blob, `${safeName}.pdf`);
      toast.success(`Created & downloaded ${res.pageCount}-page PDF!`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'PDF export failed');
    } finally {
      setExportingPdf(false);
    }
  };

  const handleSaveToLibrary = async () => {
    if (!activePage || !activePage.scannedBlob) return;
    setSavingLibrary(true);
    try {
      const ext = imageFormat === 'image/png' ? '.png' : '.jpg';
      const base = activePage.filename.replace(/\.[^/.]+$/, '') || 'scan';
      const file = new File([activePage.scannedBlob], `${base}-scanned${ext}`, {
        type: activePage.scannedBlob.type || imageFormat,
      });
      await assetService.createAsset(file);
      toast.success('Saved scanned page to Studio Library');
    } catch {
      toast.error('Failed to save scan to library');
    } finally {
      setSavingLibrary(false);
    }
  };

  const handleDownloadActivePdfSingle = async () => {
    if (!activePage || !activePage.scannedBlob) return;
    setExportingPdf(true);
    try {
      const res = await buildPdfFromScannedPages([activePage.scannedBlob], pdfPageSize);
      const base = activePage.filename.replace(/\.[^/.]+$/, '') || 'scanned-page';
      downloadService.downloadBlob(res.blob, `${base}.pdf`);
      toast.success('Downloaded single-page PDF');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'PDF export failed');
    } finally {
      setExportingPdf(false);
    }
  };

  const quad = activePage?.quad || DEFAULT_SCAN_QUAD;
  const edgeTopMid = lerpPoint(quad.topLeft, quad.topRight, 0.5);
  const edgeRightMid = lerpPoint(quad.topRight, quad.bottomRight, 0.5);
  const edgeBottomMid = lerpPoint(quad.bottomRight, quad.bottomLeft, 0.5);
  const edgeLeftMid = lerpPoint(quad.bottomLeft, quad.topLeft, 0.5);

  const scannedCount = pages.filter((p) => p.scannedBlob !== null).length;

  return (
    <div className="space-y-6 pb-16">
      <PageHeader
        title="Smart Document Scanner"
        description="Auto-detect document edges, fix perspective tilt like CamScanner, enhance readability, and export crisp scans or multi-page PDFs 100% locally."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept="image/*"
              onChange={(e) => {
                handleFileInput(e.target.files);
                e.target.value = '';
              }}
              className="hidden"
            />
            <button
              type="button"
              onClick={openCamera}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#141418] text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-xs font-medium cursor-pointer"
            >
              <Camera className="w-3.5 h-3.5" />
              <span>Camera</span>
            </button>
            <button
              type="button"
              onClick={() => setLibraryOpen(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#141418] text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-xs font-medium cursor-pointer"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              <span>Library</span>
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-zinc-200 text-white dark:text-zinc-900 text-xs font-semibold shadow-sm cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{pages.length > 0 ? 'Add Page(s)' : 'Upload Photo(s)'}</span>
            </button>
          </div>
        }
      />

      {/* Empty Upload Dropzone */}
      {pages.length === 0 ? (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDraggingFile(true);
          }}
          onDragLeave={() => setIsDraggingFile(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDraggingFile(false);
            handleFileInput(e.dataTransfer.files);
          }}
          className={`rounded-2xl border-2 border-dashed p-10 sm:p-14 text-center transition-all ${
            isDraggingFile
              ? 'border-emerald-500 bg-emerald-500/5'
              : 'border-zinc-300 dark:border-zinc-800 bg-white dark:bg-[#0e0e11] hover:border-zinc-400 dark:hover:border-zinc-700'
          }`}
        >
          <div className="max-w-md mx-auto space-y-4">
            <div className="w-14 h-14 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center mx-auto text-emerald-500">
              <ScanLine className="w-7 h-7" />
            </div>
            <div className="space-y-1.5">
              <h2 className="text-base font-bold text-zinc-900 dark:text-zinc-100">
                Drop document photos or receipts to auto-scan
              </h2>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
                Automatically detects page corners, straightens tilted perspectives, removes desk shadows with Magic Color / B&amp;W Print filters, and builds multi-page PDFs locally.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-zinc-200 text-white dark:text-zinc-900 text-xs font-semibold shadow-sm cursor-pointer"
              >
                <UploadCloud className="w-4 h-4" />
                <span>Upload Photo(s)</span>
              </button>
              <button
                type="button"
                onClick={openCamera}
                className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-800 dark:text-zinc-200 text-xs font-medium border border-zinc-200 dark:border-zinc-700 cursor-pointer"
              >
                <Camera className="w-4 h-4" />
                <span>Take Photo</span>
              </button>
              <button
                type="button"
                onClick={() => setLibraryOpen(true)}
                className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-800 dark:text-zinc-200 text-xs font-medium border border-zinc-200 dark:border-zinc-700 cursor-pointer"
              >
                <FolderOpen className="w-4 h-4" />
                <span>Pick from Library</span>
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* LEFT: Main Interactive Scanner Viewport */}
            <div className="lg:col-span-7 xl:col-span-8 rounded-2xl bg-white dark:bg-[#0e0e11] border border-zinc-200 dark:border-zinc-800 overflow-hidden shadow-sm">
              {/* Viewport Toolbar */}
              <div className="px-4 py-2.5 border-b border-zinc-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2 bg-zinc-50/70 dark:bg-[#121217]">
                <div className="flex items-center gap-1 p-0.5 rounded-lg bg-zinc-200/80 dark:bg-zinc-800/80">
                  <button
                    type="button"
                    onClick={() =>
                      setPages((prev) =>
                        prev.map((p, idx) =>
                          idx === activeIndex ? { ...p, stage: 'adjust' } : p
                        )
                      )
                    }
                    className={`px-3 py-1 rounded-md text-xs font-semibold transition-all cursor-pointer ${
                      activePage?.stage === 'adjust'
                        ? 'bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 shadow-xs'
                        : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                    }`}
                  >
                    Adjust Corners
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (activePage && !activePage.scannedUrl) {
                        handleApplyCropAndScan();
                      } else {
                        setPages((prev) =>
                          prev.map((p, idx) =>
                            idx === activeIndex ? { ...p, stage: 'preview' } : p
                          )
                        );
                      }
                    }}
                    className={`px-3 py-1 rounded-md text-xs font-semibold transition-all cursor-pointer ${
                      activePage?.stage === 'preview'
                        ? 'bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 shadow-xs'
                        : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                    }`}
                  >
                    Scanned Result
                  </button>
                </div>

                <div className="flex items-center gap-1.5">
                  {activePage?.stage === 'adjust' && (
                    <>
                      <button
                        type="button"
                        onClick={handleReDetectCorners}
                        className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-[#141418] text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                        title="Auto-detect document boundaries"
                      >
                        <Wand2 className="w-3 h-3 text-emerald-500" />
                        <span>Auto-Detect</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setPages((prev) =>
                            prev.map((p, idx) =>
                              idx === activeIndex ? { ...p, quad: FULL_IMAGE_QUAD } : p
                            )
                          )
                        }
                        className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-[#141418] text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                        title="Select entire photo"
                      >
                        <Maximize2 className="w-3 h-3" />
                        <span>Full</span>
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => handleRotateActive(-90)}
                    disabled={processingPage}
                    className="p-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-[#141418] text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                    title="Rotate 90° Left"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRotateActive(90)}
                    disabled={processingPage}
                    className="p-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-[#141418] text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                    title="Rotate 90° Right"
                  >
                    <RotateCw className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Main Stage Content */}
              <div className="relative p-4 sm:p-6 min-h-[440px] flex flex-col items-center justify-center bg-zinc-100 dark:bg-[#09090b] select-none overflow-hidden">
                {processingPage && (
                  <div className="absolute inset-0 z-40 bg-black/50 backdrop-blur-xs flex items-center justify-center">
                    <div className="px-4 py-2.5 rounded-xl bg-zinc-900 border border-zinc-700 text-zinc-100 text-xs font-semibold flex items-center gap-2 shadow-xl">
                      <Sparkles className="w-4 h-4 animate-spin text-emerald-400" />
                      <span>Warping perspective &amp; enhancing scan...</span>
                    </div>
                  </div>
                )}

                {activePage && activePage.stage === 'adjust' && (
                  <div className="relative inline-block max-w-full">
                    {/* Floating Magnifier Loupe during corner drag */}
                    {loupeCoords && (
                      <div className="absolute top-3 left-3 z-40 rounded-full border-2 border-emerald-400 shadow-2xl overflow-hidden pointer-events-none bg-black">
                        <canvas ref={loupeCanvasRef} width={110} height={110} className="block" />
                      </div>
                    )}

                    <img
                      ref={sourceImgRef}
                      src={activePage.sourceUrl}
                      alt={activePage.filename}
                      draggable={false}
                      className="max-h-[540px] max-w-full block rounded shadow-lg pointer-events-none"
                    />

                    {/* Interactive Perspective Quad Overlay */}
                    <svg
                      viewBox="0 0 100 100"
                      preserveAspectRatio="none"
                      className="absolute inset-0 w-full h-full pointer-events-none z-10"
                    >
                      {/* Outer dimmed mask */}
                      <path
                        fillRule="evenodd"
                        fill="rgba(0, 0, 0, 0.56)"
                        d={`M 0 0 H 100 V 100 H 0 Z M ${quad.topLeft.x * 100} ${quad.topLeft.y * 100} L ${quad.topRight.x * 100} ${quad.topRight.y * 100} L ${quad.bottomRight.x * 100} ${quad.bottomRight.y * 100} L ${quad.bottomLeft.x * 100} ${quad.bottomLeft.y * 100} Z`}
                      />
                      {/* Quad Border */}
                      <polygon
                        points={`${quad.topLeft.x * 100},${quad.topLeft.y * 100} ${quad.topRight.x * 100},${quad.topRight.y * 100} ${quad.bottomRight.x * 100},${quad.bottomRight.y * 100} ${quad.bottomLeft.x * 100},${quad.bottomLeft.y * 100}`}
                        fill="rgba(16, 185, 129, 0.08)"
                        stroke="#10b981"
                        strokeWidth={0.7}
                        vectorEffect="non-scaling-stroke"
                      />
                      {/* Internal Perspective Grid Lines */}
                      {[0.333, 0.667].map((t) => {
                        const topP = lerpPoint(quad.topLeft, quad.topRight, t);
                        const botP = lerpPoint(quad.bottomLeft, quad.bottomRight, t);
                        const leftP = lerpPoint(quad.topLeft, quad.bottomLeft, t);
                        const rightP = lerpPoint(quad.topRight, quad.bottomRight, t);
                        return (
                          <g key={t} opacity={0.35}>
                            <line
                              x1={topP.x * 100}
                              y1={topP.y * 100}
                              x2={botP.x * 100}
                              y2={botP.y * 100}
                              stroke="#ffffff"
                              strokeWidth={0.4}
                              vectorEffect="non-scaling-stroke"
                            />
                            <line
                              x1={leftP.x * 100}
                              y1={leftP.y * 100}
                              x2={rightP.x * 100}
                              y2={rightP.y * 100}
                              stroke="#ffffff"
                              strokeWidth={0.4}
                              vectorEffect="non-scaling-stroke"
                            />
                          </g>
                        );
                      })}
                    </svg>

                    {/* 4 Edge Mid-Handles */}
                    {(
                      [
                        { key: 'edgeTop', pt: edgeTopMid, title: 'Drag top edge' },
                        { key: 'edgeRight', pt: edgeRightMid, title: 'Drag right edge' },
                        { key: 'edgeBottom', pt: edgeBottomMid, title: 'Drag bottom edge' },
                        { key: 'edgeLeft', pt: edgeLeftMid, title: 'Drag left edge' },
                      ] as { key: DragTarget; pt: Point2D; title: string }[]
                    ).map(({ key, pt, title }) => (
                      <div
                        key={key}
                        onPointerDown={(e) => handleStartDrag(e, key)}
                        onMouseDown={(e) => handleStartDrag(e, key)}
                        title={title}
                        style={{ left: `${pt.x * 100}%`, top: `${pt.y * 100}%` }}
                        className="absolute -translate-x-1/2 -translate-y-1/2 w-5 h-5 flex items-center justify-center z-20 cursor-move touch-none"
                      >
                        <div className="w-2.5 h-2.5 rounded-full bg-white border-2 border-emerald-500 shadow" />
                      </div>
                    ))}

                    {/* 4 Corner Perspective Handles */}
                    {(
                      [
                        { key: 'topLeft', pt: quad.topLeft, title: 'Drag Top-Left corner' },
                        { key: 'topRight', pt: quad.topRight, title: 'Drag Top-Right corner' },
                        { key: 'bottomRight', pt: quad.bottomRight, title: 'Drag Bottom-Right corner' },
                        { key: 'bottomLeft', pt: quad.bottomLeft, title: 'Drag Bottom-Left corner' },
                      ] as { key: DragTarget; pt: Point2D; title: string }[]
                    ).map(({ key, pt, title }) => (
                      <div
                        key={key}
                        onPointerDown={(e) => handleStartDrag(e, key)}
                        onMouseDown={(e) => handleStartDrag(e, key)}
                        title={title}
                        style={{ left: `${pt.x * 100}%`, top: `${pt.y * 100}%` }}
                        className="absolute -translate-x-1/2 -translate-y-1/2 w-7 h-7 flex items-center justify-center z-30 cursor-grab active:cursor-grabbing touch-none"
                      >
                        <div className="w-4 h-4 rounded-full bg-emerald-400 border-2 border-white shadow-md ring-2 ring-emerald-500/30" />
                      </div>
                    ))}
                  </div>
                )}

                {activePage && activePage.stage === 'preview' && activePage.scannedUrl && (
                  <div className="relative flex flex-col items-center gap-3">
                    <img
                      src={activePage.scannedUrl}
                      alt={`Scanned ${activePage.filename}`}
                      className="max-h-[540px] max-w-full object-contain rounded shadow-2xl border border-zinc-300 dark:border-zinc-700"
                    />
                    <span className="text-[11px] font-mono text-zinc-500">
                      Flattened scan: {activePage.scannedWidth} × {activePage.scannedHeight} px
                      {activePage.scannedBlob ? ` • ${formatBytes(activePage.scannedBlob.size)}` : ''}
                    </span>
                  </div>
                )}

                {/* Bottom Context Bar */}
                {activePage && activePage.stage === 'adjust' && (
                  <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
                    <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                      {activePage.confidence === 'detected'
                        ? 'Document edges detected automatically — drag any corner to fine-tune.'
                        : 'Drag the 4 green corner circles onto the paper corners.'}
                    </span>
                    <button
                      type="button"
                      disabled={processingPage}
                      onClick={() => handleApplyCropAndScan()}
                      className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black text-xs font-bold shadow-sm transition-all cursor-pointer"
                    >
                      <Check className="w-4 h-4" />
                      <span>Crop &amp; Scan Page</span>
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* RIGHT: Filters, Export Image & Make PDF Sidebar */}
            <div className="lg:col-span-5 xl:col-span-4 space-y-4">
              {/* Enhancement Filters Card */}
              <div className="p-5 rounded-2xl bg-white dark:bg-[#0e0e11] border border-zinc-200 dark:border-zinc-800 space-y-4 shadow-sm">
                <div className="flex items-center justify-between pb-3 border-b border-zinc-100 dark:border-zinc-800/80">
                  <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
                    <Sliders className="w-4 h-4 text-emerald-500" />
                    Scan Enhancement
                  </h3>
                  {activePage?.stage === 'preview' && (
                    <button
                      type="button"
                      onClick={() =>
                        setPages((prev) =>
                          prev.map((p, idx) =>
                            idx === activeIndex ? { ...p, stage: 'adjust' } : p
                          )
                        )
                      }
                      className="text-[11px] text-emerald-600 dark:text-emerald-400 hover:underline font-medium cursor-pointer"
                    >
                      Adjust Corners
                    </button>
                  )}
                </div>

                {/* Preset Grid */}
                <div className="grid grid-cols-2 gap-2">
                  {FILTER_OPTIONS.map((opt) => {
                    const selected = (activePage?.filter || defaultFilter) === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={!activePage || processingPage}
                        onClick={() => {
                          setDefaultFilter(opt.id);
                          if (activePage) {
                            updateActiveEnhancement(opt.id, activePage.adjustments);
                          }
                        }}
                        className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                          selected
                            ? 'bg-zinc-900 dark:bg-zinc-100 border-zinc-900 dark:border-zinc-100 text-white dark:text-zinc-900 shadow-xs'
                            : 'bg-zinc-50 dark:bg-[#141418] border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300 hover:border-zinc-400 dark:hover:border-zinc-600'
                        }`}
                      >
                        <div className="text-xs font-bold">{opt.label}</div>
                        <div className="text-[10px] opacity-75 mt-0.5">{opt.desc}</div>
                      </button>
                    );
                  })}
                </div>

                {/* Fine-Tune Brightness / Contrast */}
                {activePage && (
                  <div className="space-y-3 pt-2 border-t border-zinc-100 dark:border-zinc-800/80">
                    <div className="space-y-1">
                      <div className="flex justify-between text-xs">
                        <span className="text-zinc-600 dark:text-zinc-400 flex items-center gap-1">
                          <Contrast className="w-3.5 h-3.5" /> Brightness
                        </span>
                        <span className="font-mono font-semibold">
                          {activePage.adjustments.brightness}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={-40}
                        max={40}
                        value={activePage.adjustments.brightness}
                        onChange={(e) => {
                          const b = Number(e.target.value);
                          updateActiveEnhancement(activePage.filter, {
                            ...activePage.adjustments,
                            brightness: b,
                          });
                        }}
                        className="w-full accent-zinc-900 dark:accent-zinc-100"
                      />
                    </div>

                    <div className="space-y-1">
                      <div className="flex justify-between text-xs">
                        <span className="text-zinc-600 dark:text-zinc-400">Contrast</span>
                        <span className="font-mono font-semibold">
                          {activePage.adjustments.contrast}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={-40}
                        max={40}
                        value={activePage.adjustments.contrast}
                        onChange={(e) => {
                          const c = Number(e.target.value);
                          updateActiveEnhancement(activePage.filter, {
                            ...activePage.adjustments,
                            contrast: c,
                          });
                        }}
                        className="w-full accent-zinc-900 dark:accent-zinc-100"
                      />
                    </div>
                  </div>
                )}

                {/* Download Scanned Image Actions */}
                {activePage && (
                  <div className="space-y-2.5 pt-3 border-t border-zinc-100 dark:border-zinc-800/80">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-zinc-600 dark:text-zinc-400 font-medium">
                        Image Format
                      </span>
                      <div className="flex rounded-lg border border-zinc-200 dark:border-zinc-700 p-0.5 bg-zinc-50 dark:bg-[#141418]">
                        {(['image/jpeg', 'image/png'] as const).map((fmt) => (
                          <button
                            key={fmt}
                            type="button"
                            onClick={() => {
                              setImageFormat(fmt);
                              if (activePage) {
                                updateActiveEnhancement(
                                  activePage.filter,
                                  activePage.adjustments,
                                  fmt
                                );
                              }
                            }}
                            className={`px-2.5 py-0.5 text-[10px] font-bold rounded cursor-pointer ${
                              imageFormat === fmt
                                ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900'
                                : 'text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200'
                            }`}
                          >
                            {fmt === 'image/jpeg' ? 'JPG' : 'PNG'}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={!activePage.scannedBlob || processingPage}
                        onClick={() => handleDownloadSingleImage(activePage)}
                        className="flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-900 dark:text-zinc-100 text-xs font-semibold border border-zinc-200 dark:border-zinc-700 cursor-pointer disabled:opacity-40"
                      >
                        <ImageIcon className="w-3.5 h-3.5" />
                        <span>Download Image</span>
                      </button>

                      <button
                        type="button"
                        disabled={!activePage.scannedBlob || savingLibrary || processingPage}
                        onClick={handleSaveToLibrary}
                        className="flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-900 dark:text-zinc-100 text-xs font-semibold border border-zinc-200 dark:border-zinc-700 cursor-pointer disabled:opacity-40"
                      >
                        <FolderPlus className="w-3.5 h-3.5" />
                        <span>Save to Library</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Export / Create PDF Document Card */}
              <div className="p-5 rounded-2xl bg-white dark:bg-[#0e0e11] border border-zinc-200 dark:border-zinc-800 space-y-4 shadow-sm">
                <div className="flex items-center justify-between pb-3 border-b border-zinc-100 dark:border-zinc-800/80">
                  <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
                    <FileText className="w-4 h-4 text-emerald-500" />
                    Export PDF Document
                  </h3>
                  <span className="text-[11px] font-mono text-zinc-500">
                    {scannedCount} page{scannedCount === 1 ? '' : 's'} ready
                  </span>
                </div>

                <div className="space-y-3">
                  <div>
                    <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300 block mb-1">
                      PDF Filename
                    </label>
                    <input
                      type="text"
                      value={pdfFilename}
                      onChange={(e) => setPdfFilename(e.target.value)}
                      placeholder="scanned-document"
                      className="w-full px-3 py-2 rounded-lg bg-zinc-50 dark:bg-[#141418] border border-zinc-200 dark:border-zinc-800 text-xs font-mono text-zinc-900 dark:text-zinc-100"
                    />
                  </div>

                  <div>
                    <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300 block mb-1">
                      PDF Page Layout
                    </label>
                    <select
                      value={pdfPageSize}
                      onChange={(e) => setPdfPageSize(e.target.value as ScanPdfPageSize)}
                      className="w-full px-3 py-2 rounded-lg bg-zinc-50 dark:bg-[#141418] border border-zinc-200 dark:border-zinc-800 text-xs text-zinc-900 dark:text-zinc-100"
                    >
                      <option value="a4-fit">A4 Page (Clean Margins, Auto Portrait/Landscape)</option>
                      <option value="a4-full">A4 Full Bleed (Edge to Edge)</option>
                      <option value="letter-fit">US Letter (Clean Margins)</option>
                      <option value="original">Original Scan Pixel Size</option>
                    </select>
                  </div>

                  <button
                    type="button"
                    disabled={scannedCount === 0 || exportingPdf || processingPage}
                    onClick={handleExportPdf}
                    className="w-full flex items-center justify-center gap-2 py-3 rounded-xl bg-zinc-900 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-zinc-200 text-white dark:text-zinc-900 text-xs font-semibold shadow-sm transition-all cursor-pointer disabled:opacity-40"
                  >
                    {exportingPdf ? (
                      <>
                        <RefreshCw className="w-4 h-4 animate-spin" />
                        <span>Compiling PDF...</span>
                      </>
                    ) : (
                      <>
                        <Download className="w-4 h-4" />
                        <span>
                          Make &amp; Download PDF ({scannedCount} Page{scannedCount === 1 ? '' : 's'})
                        </span>
                      </>
                    )}
                  </button>

                  {pages.length > 1 && activePage?.scannedBlob && (
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={handleDownloadActivePdfSingle}
                        disabled={exportingPdf}
                        className="flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-lg border border-zinc-200 dark:border-zinc-800 text-[11px] font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        <span>This Page PDF</span>
                      </button>

                      <button
                        type="button"
                        onClick={handleDownloadAllZip}
                        className="flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-lg border border-zinc-200 dark:border-zinc-800 text-[11px] font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                      >
                        <Archive className="w-3.5 h-3.5" />
                        <span>All Images (.ZIP)</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* BOTTOM: Multi-Page Scan Strip */}
          <div className="p-4 rounded-2xl bg-white dark:bg-[#0e0e11] border border-zinc-200 dark:border-zinc-800 space-y-3 shadow-sm">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                <ScanLine className="w-4 h-4 text-emerald-500" />
                <span>Document Pages ({pages.length})</span>
              </div>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="flex items-center gap-1 text-xs font-semibold text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add More Pages</span>
              </button>
            </div>

            <div className="flex gap-3 overflow-x-auto pb-2">
              {pages.map((p, idx) => {
                const isSelected = idx === activeIndex;
                return (
                  <div
                    key={p.id}
                    onClick={() => setActiveIndex(idx)}
                    className={`group shrink-0 w-32 rounded-xl border p-1.5 transition-all cursor-pointer flex flex-col gap-1.5 ${
                      isSelected
                        ? 'border-emerald-500 bg-emerald-500/5 ring-1 ring-emerald-500/40'
                        : 'border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#141418] hover:border-zinc-400 dark:hover:border-zinc-600'
                    }`}
                  >
                    <div className="relative h-28 w-full rounded-lg bg-zinc-200/70 dark:bg-zinc-900 overflow-hidden flex items-center justify-center">
                      <img
                        src={p.scannedUrl || p.sourceUrl}
                        alt={p.filename}
                        className="max-h-full max-w-full object-contain"
                      />
                      <span className="absolute top-1 left-1 px-1.5 py-0.5 rounded bg-black/75 text-white font-mono text-[9px] font-bold">
                        P{idx + 1}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          removePage(idx);
                        }}
                        className="absolute top-1 right-1 p-1 rounded bg-black/70 text-zinc-300 hover:text-rose-400 opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                        title="Remove page"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>

                    <div className="flex items-center justify-between px-0.5">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={(e) => {
                          e.stopPropagation();
                          movePage(idx, -1);
                        }}
                        className="p-0.5 rounded hover:bg-zinc-200 dark:hover:bg-zinc-800 disabled:opacity-30 cursor-pointer"
                        title="Move left"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                      </button>
                      <span className="text-[10px] text-zinc-500 truncate max-w-[56px]">
                        {p.filter}
                      </span>
                      <button
                        type="button"
                        disabled={idx === pages.length - 1}
                        onClick={(e) => {
                          e.stopPropagation();
                          movePage(idx, 1);
                        }}
                        className="p-0.5 rounded hover:bg-zinc-200 dark:hover:bg-zinc-800 disabled:opacity-30 cursor-pointer"
                        title="Move right"
                      >
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Camera Capture Modal */}
      {cameraOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <div className="w-full max-w-2xl rounded-2xl bg-white dark:bg-[#0e0e11] border border-zinc-200 dark:border-zinc-800 overflow-hidden shadow-2xl">
            <div className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between">
              <span className="text-sm font-semibold flex items-center gap-2">
                <Camera className="w-4 h-4 text-emerald-500" />
                Capture Document Photo
              </span>
              <button
                type="button"
                onClick={closeCamera}
                className="p-1 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 bg-black flex items-center justify-center min-h-[300px]">
              {cameraError ? (
                <p className="text-xs text-rose-400 text-center max-w-sm">{cameraError}</p>
              ) : (
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  className="max-h-[420px] w-full object-contain rounded"
                />
              )}
            </div>
            <div className="px-4 py-3 border-t border-zinc-200 dark:border-zinc-800 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={closeCamera}
                className="px-3.5 py-2 rounded-lg text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={Boolean(cameraError)}
                onClick={captureFromCamera}
                className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-black text-xs font-bold disabled:opacity-40 cursor-pointer"
              >
                <Camera className="w-3.5 h-3.5" />
                <span>Snap &amp; Auto-Scan</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Studio Library Asset Picker */}
      <AssetPickerDialog
        open={libraryOpen}
        onClose={() => setLibraryOpen(false)}
        multiSelect
        title="Pick Photos to Scan"
        description="Choose existing images from your Studio Library to auto-crop, unwarp, and enhance into crisp document scans."
        onSelect={handleLibraryPick}
      />
    </div>
  );
};
