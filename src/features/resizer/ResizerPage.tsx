import React, { useState, useEffect } from 'react';
import {
  Maximize2,
  Lock,
  Unlock,
  Play,
  Sparkles,
  Sliders,
  Crop,
  Layers,
  Square,
  Expand,
  Percent,
} from 'lucide-react';
import { ToolLayout } from '@/components/layout/ToolLayout';
import { ProcessingResultPanel } from '@/components/common/ProcessingResultPanel';
import { canvasProcessor, ResizeFitMode } from '@/services/image-processing/canvasProcessor';
import { ImageAsset } from '@/types';
import { toast } from 'sonner';

interface Preset {
  label: string;
  width: number;
  height: number;
}

const PRESETS: Preset[] = [
  { label: 'Instagram Square (1080×1080)', width: 1080, height: 1080 },
  { label: 'Instagram Story / Reel (1080×1920)', width: 1080, height: 1920 },
  { label: 'YouTube Thumbnail (1280×720)', width: 1280, height: 720 },
  { label: 'Twitter / X Header (1500×500)', width: 1500, height: 500 },
  { label: 'OpenGraph Banner (1200×630)', width: 1200, height: 630 },
  { label: 'Full HD 1080p (1920×1080)', width: 1920, height: 1080 },
  { label: '4K Ultra HD (3840×2160)', width: 3840, height: 2160 },
  { label: 'Profile Avatar (400×400)', width: 400, height: 400 },
];

const PERCENTAGE_PRESETS = [25, 50, 75, 100, 150, 200];

interface ResizerPreviewProps {
  selectedAsset: ImageAsset;
  blob: Blob;
  targetWidth: number;
  targetHeight: number;
  fitMode: ResizeFitMode;
  bgColor: string;
}

const ResizerPreview: React.FC<ResizerPreviewProps> = ({
  selectedAsset,
  blob,
  targetWidth,
  targetHeight,
  fitMode,
  bgColor,
}) => {
  const [blobUrl, setBlobUrl] = useState<string>('');

  useEffect(() => {
    const url = URL.createObjectURL(blob);
    setBlobUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [blob, selectedAsset.id]);

  const targetRatio = targetWidth > 0 && targetHeight > 0 ? targetWidth / targetHeight : 1;

  return (
    <div className="w-full h-full flex flex-col items-center justify-center relative p-4">
      {/* Target Canvas Representation */}
      <div
        className="relative max-h-[440px] max-w-full flex items-center justify-center rounded-xl overflow-hidden shadow-2xl border border-zinc-300 dark:border-zinc-700/60"
        style={{
          aspectRatio: `${targetRatio}`,
          backgroundColor: bgColor === 'transparent' ? 'transparent' : bgColor,
          backgroundImage:
            bgColor === 'transparent'
              ? 'linear-gradient(45deg, #222 25%, transparent 25%), linear-gradient(-45deg, #222 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #222 75%), linear-gradient(-45deg, transparent 75%, #222 75%)'
              : undefined,
          backgroundSize: '16px 16px',
          backgroundPosition: '0 0, 0 8px, 8px -8px, -8px 0px',
        }}
      >
        {blobUrl && (
          <img
            src={blobUrl}
            alt="Source preview"
            className="w-full h-full"
            style={{
              objectFit:
                fitMode === 'contain'
                  ? 'contain'
                  : fitMode === 'cover'
                  ? 'cover'
                  : fitMode === 'canvas'
                  ? 'none'
                  : 'fill',
            }}
          />
        )}
      </div>

      {/* Floating Info Pill */}
      <div className="absolute bottom-4 left-4 right-4 flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 rounded-xl bg-zinc-900/90 dark:bg-black/85 backdrop-blur-md border border-zinc-700/50 dark:border-white/10 text-xs font-mono">
        <span className="text-zinc-400">
          Source: <strong className="text-zinc-200">{selectedAsset.width} × {selectedAsset.height}</strong> px
        </span>
        <span className="text-zinc-400">
          Mode: <strong className="uppercase text-emerald-400 font-semibold">{fitMode}</strong>
        </span>
        <span className="text-zinc-100 font-semibold">
          Target: <strong className="text-white font-bold">{targetWidth} × {targetHeight}</strong> px
        </span>
      </div>
    </div>
  );
};

export const ResizerPage: React.FC = () => {
  const [targetWidth, setTargetWidth] = useState<number>(0);
  const [targetHeight, setTargetHeight] = useState<number>(0);
  const [lockAspect, setLockAspect] = useState<boolean>(true);
  const [fitMode, setFitMode] = useState<ResizeFitMode>('contain');
  const [bgColor, setBgColor] = useState<string>('transparent');
  const [preventEnlarge, setPreventEnlarge] = useState<boolean>(false);
  const [aspectRatio, setAspectRatio] = useState<number>(1);

  const [processing, setProcessing] = useState(false);
  const [result, setResult] = useState<{
    blob: Blob;
    width: number;
    height: number;
  } | null>(null);

  const handleAssetLoaded = (asset: ImageAsset | null) => {
    if (asset) {
      setTargetWidth(asset.width);
      setTargetHeight(asset.height);
      setAspectRatio(asset.width / asset.height);
      setResult(null);
    }
  };

  const handleWidthChange = (val: number) => {
    const w = Math.max(1, val);
    setTargetWidth(w);
    if (lockAspect && aspectRatio > 0) {
      setTargetHeight(Math.max(1, Math.round(w / aspectRatio)));
    }
  };

  const handleHeightChange = (val: number) => {
    const h = Math.max(1, val);
    setTargetHeight(h);
    if (lockAspect && aspectRatio > 0) {
      setTargetWidth(Math.max(1, Math.round(h * aspectRatio)));
    }
  };

  const handlePercentageScale = (pct: number, asset: ImageAsset | null) => {
    if (!asset) return;
    setLockAspect(true);
    const w = Math.max(1, Math.round(asset.width * (pct / 100)));
    const h = Math.max(1, Math.round(asset.height * (pct / 100)));
    setTargetWidth(w);
    setTargetHeight(h);
    toast.info(`Scaled to ${pct}% (${w} × ${h} px)`);
  };

  const handlePresetSelect = (preset: Preset) => {
    setLockAspect(false);
    setTargetWidth(preset.width);
    setTargetHeight(preset.height);
  };

  const handleProcess = async (asset: ImageAsset | null, blob: Blob | null) => {
    if (!asset || !blob) {
      toast.error('Please select an image first');
      return;
    }

    if (preventEnlarge && (targetWidth > asset.width || targetHeight > asset.height)) {
      toast.error('Output exceeds original dimensions with enlargement prevention enabled');
      return;
    }

    setProcessing(true);
    try {
      const output = await canvasProcessor.resizeImage(
        blob,
        targetWidth,
        targetHeight,
        asset.mimeType,
        0.92,
        fitMode,
        bgColor
      );
      setResult(output);
      toast.success('Resize complete');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Resize failed');
    } finally {
      setProcessing(false);
    }
  };

  return (
    <ToolLayout
      title="Image Resizer"
      description="Scale dimensions, fit with letterbox padding, crop to fill, or change canvas size without distortion."
      icon={Maximize2}
      onAssetChange={handleAssetLoaded}
      onClear={() => setResult(null)}
      previewContent={(selectedAsset, blob) => {
        if (!selectedAsset || !blob) return null;
        return (
          <ResizerPreview
            selectedAsset={selectedAsset}
            blob={blob}
            targetWidth={targetWidth || selectedAsset.width}
            targetHeight={targetHeight || selectedAsset.height}
            fitMode={fitMode}
            bgColor={bgColor}
          />
        );
      }}
    >
      {(selectedAsset, blob) => (
        <div className="space-y-5 p-5 rounded-2xl bg-white dark:bg-[#0e0e11] border border-zinc-200 dark:border-zinc-800 shadow-sm">
          {/* Header */}
          <div className="flex items-center justify-between pb-3 border-b border-zinc-100 dark:border-zinc-800/80">
            <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
              <Sliders className="w-4 h-4 text-zinc-500 dark:text-zinc-400" />
              Resize Dimensions
            </h3>
            <button
              onClick={() => setLockAspect(!lockAspect)}
              className={`p-1.5 rounded-lg border text-xs flex items-center gap-1 transition-colors cursor-pointer ${
                lockAspect
                  ? 'bg-zinc-900 dark:bg-zinc-100 border-zinc-900 dark:border-zinc-100 text-white dark:text-zinc-900 shadow-sm'
                  : 'bg-zinc-100 dark:bg-zinc-800 border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-400'
              }`}
              title={lockAspect ? 'Aspect ratio locked' : 'Aspect ratio free'}
            >
              {lockAspect ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
              <span>{lockAspect ? 'Locked' : 'Free'}</span>
            </button>
          </div>

          {/* Quick Percentage Scaling */}
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300 flex items-center gap-1.5">
              <Percent className="w-3.5 h-3.5 text-zinc-500" />
              Scale by Percentage
            </label>
            <div className="grid grid-cols-6 gap-1.5">
              {PERCENTAGE_PRESETS.map((pct) => (
                <button
                  key={pct}
                  type="button"
                  onClick={() => handlePercentageScale(pct, selectedAsset)}
                  className="py-1.5 px-1 rounded-lg text-xs font-semibold bg-zinc-100 dark:bg-[#141418] border border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-700 transition-colors cursor-pointer"
                >
                  {pct}%
                </button>
              ))}
            </div>
          </div>

          {/* Width & Height Inputs */}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Width (pixels)</label>
              <input
                type="number"
                min="1"
                max="16000"
                value={targetWidth || ''}
                onChange={(e) => handleWidthChange(Number(e.target.value))}
                className="w-full px-3 py-2 rounded-lg bg-white dark:bg-[#141418] border border-zinc-200 dark:border-zinc-800 text-xs font-mono text-zinc-900 dark:text-zinc-100 focus:outline-hidden focus:ring-1 focus:ring-zinc-400 dark:focus:ring-zinc-600"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Height (pixels)</label>
              <input
                type="number"
                min="1"
                max="16000"
                value={targetHeight || ''}
                onChange={(e) => handleHeightChange(Number(e.target.value))}
                className="w-full px-3 py-2 rounded-lg bg-white dark:bg-[#141418] border border-zinc-200 dark:border-zinc-800 text-xs font-mono text-zinc-900 dark:text-zinc-100 focus:outline-hidden focus:ring-1 focus:ring-zinc-400 dark:focus:ring-zinc-600"
              />
            </div>
          </div>

          {/* Fit Strategy Mode (Fixes "rescaling instead of resize") */}
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300 flex items-center justify-between">
              <span>Resize Mode (Fit Strategy)</span>
              <span className="text-[11px] text-zinc-500">Prevents distortion</span>
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setFitMode('contain')}
                className={`p-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
                  fitMode === 'contain'
                    ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-400'
                    : 'bg-zinc-50 dark:bg-[#141418] border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                }`}
              >
                <div className="flex items-center gap-1.5 text-xs font-semibold">
                  <Square className="w-3.5 h-3.5" />
                  <span>Fit / Pad (Contain)</span>
                </div>
                <p className="text-[10px] text-zinc-500 mt-1">Keeps whole image intact with clean padding.</p>
              </button>

              <button
                type="button"
                onClick={() => setFitMode('cover')}
                className={`p-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
                  fitMode === 'cover'
                    ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-400'
                    : 'bg-zinc-50 dark:bg-[#141418] border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                }`}
              >
                <div className="flex items-center gap-1.5 text-xs font-semibold">
                  <Crop className="w-3.5 h-3.5" />
                  <span>Fill / Crop (Cover)</span>
                </div>
                <p className="text-[10px] text-zinc-500 mt-1">Fills canvas without distortion; crops edges.</p>
              </button>

              <button
                type="button"
                onClick={() => setFitMode('stretch')}
                className={`p-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
                  fitMode === 'stretch'
                    ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-400'
                    : 'bg-zinc-50 dark:bg-[#141418] border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                }`}
              >
                <div className="flex items-center gap-1.5 text-xs font-semibold">
                  <Expand className="w-3.5 h-3.5" />
                  <span>Stretch / Exact</span>
                </div>
                <p className="text-[10px] text-zinc-500 mt-1">Stretches image to exact dimensions.</p>
              </button>

              <button
                type="button"
                onClick={() => setFitMode('canvas')}
                className={`p-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
                  fitMode === 'canvas'
                    ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-400'
                    : 'bg-zinc-50 dark:bg-[#141418] border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                }`}
              >
                <div className="flex items-center gap-1.5 text-xs font-semibold">
                  <Layers className="w-3.5 h-3.5" />
                  <span>Canvas Resize</span>
                </div>
                <p className="text-[10px] text-zinc-500 mt-1">Expands or trims canvas border around image.</p>
              </button>
            </div>
          </div>

          {/* Padding Background Color (for 'contain' and 'canvas') */}
          {(fitMode === 'contain' || fitMode === 'canvas') && (
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Padding Background</label>
              <div className="flex items-center gap-2">
                {[
                  { label: 'Transparent', value: 'transparent' },
                  { label: 'White', value: '#ffffff' },
                  { label: 'Black', value: '#000000' },
                ].map((bg) => (
                  <button
                    key={bg.value}
                    type="button"
                    onClick={() => setBgColor(bg.value)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                      bgColor === bg.value
                        ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900 border-zinc-900 dark:border-zinc-100'
                        : 'bg-zinc-50 dark:bg-[#141418] border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400'
                    }`}
                  >
                    {bg.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Presets Select */}
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Social Media & Web Presets</label>
            <select
              onChange={(e) => {
                const p = PRESETS.find((item) => item.label === e.target.value);
                if (p) handlePresetSelect(p);
              }}
              className="w-full px-3 py-2 rounded-lg bg-white dark:bg-[#141418] border border-zinc-200 dark:border-zinc-800 text-xs text-zinc-900 dark:text-zinc-100 focus:outline-hidden focus:ring-1 focus:ring-zinc-400 dark:focus:ring-zinc-600"
              defaultValue=""
            >
              <option value="" disabled>Select a preset dimension...</option>
              {PRESETS.map((p) => (
                <option key={p.label} value={p.label}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>

          {/* Prevent Enlargement Toggle */}
          <div className="pt-2 border-t border-zinc-100 dark:border-zinc-800/80 flex items-center justify-between">
            <div className="space-y-0.5">
              <label className="text-xs font-medium text-zinc-700 dark:text-zinc-200">Prevent Accidental Upscaling</label>
              <p className="text-[11px] text-zinc-500">Stops output from exceeding source resolution</p>
            </div>
            <input
              type="checkbox"
              checked={preventEnlarge}
              onChange={(e) => setPreventEnlarge(e.target.checked)}
              className="w-4 h-4 accent-zinc-900 dark:accent-zinc-100 cursor-pointer"
            />
          </div>

          {/* Process Button */}
          <button
            disabled={!selectedAsset || processing}
            onClick={() => handleProcess(selectedAsset, blob)}
            className="w-full flex items-center justify-center gap-2 py-3 rounded-xl bg-zinc-900 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-zinc-200 text-white dark:text-zinc-900 font-semibold text-xs shadow-sm transition-all active:scale-[0.98] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
          >
            {processing ? (
              <>
                <Sparkles className="w-4 h-4 animate-spin text-white dark:text-zinc-900" />
                <span>Resizing Image...</span>
              </>
            ) : (
              <>
                <Play className="w-4 h-4 fill-current" />
                <span>Apply Resize & Preview</span>
              </>
            )}
          </button>

          {/* Result Panel Modal Trigger */}
          {result && (
            <ProcessingResultPanel
              sourceAsset={selectedAsset}
              resultBlob={result.blob}
              outputWidth={result.width}
              outputHeight={result.height}
              variantType="resized"
              metadata={{
                targetWidth,
                targetHeight,
                fitMode,
              }}
              onClose={() => setResult(null)}
            />
          )}
        </div>
      )}
    </ToolLayout>
  );
};
