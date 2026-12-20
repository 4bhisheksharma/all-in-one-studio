/**
 * Client-Side CamScanner-Style Document Scanner Engine
 * - Automatic 4-corner quadrilateral boundary detection
 * - 4-point planar homography perspective unwarping with bilinear sampling
 * - Shadow removal & CamScanner filters (Magic Color, B&W Document, Grayscale, Original)
 * - Multi-page PDF export (A4, US Letter, Fit-to-Scan)
 */

export interface Point2D {
  x: number;
  y: number;
}

export interface ScanQuad {
  topLeft: Point2D;
  topRight: Point2D;
  bottomRight: Point2D;
  bottomLeft: Point2D;
}

export type ScanFilterPreset = 'magic-color' | 'bw-document' | 'grayscale' | 'original';

export type ScanPdfPageSize = 'a4-fit' | 'a4-full' | 'letter-fit' | 'original';

export interface ScanDetectionResult {
  quad: ScanQuad;
  confidence: 'detected' | 'fallback';
  coverage: number;
}

export interface ScanAdjustments {
  brightness: number; // -50 .. +50
  contrast: number; // -50 .. +50
}

export const DEFAULT_SCAN_QUAD: ScanQuad = {
  topLeft: { x: 0.05, y: 0.05 },
  topRight: { x: 0.95, y: 0.05 },
  bottomRight: { x: 0.95, y: 0.95 },
  bottomLeft: { x: 0.05, y: 0.95 },
};

export const FULL_IMAGE_QUAD: ScanQuad = {
  topLeft: { x: 0, y: 0 },
  topRight: { x: 1, y: 0 },
  bottomRight: { x: 1, y: 1 },
  bottomLeft: { x: 0, y: 1 },
};

/**
 * Orders 4 arbitrary corners deterministically into clockwise [TL, TR, BR, BL].
 */
export function orderQuadCorners(points: Point2D[]): ScanQuad {
  if (points.length !== 4) {
    return { ...DEFAULT_SCAN_QUAD };
  }

  const cx = points.reduce((acc, p) => acc + p.x, 0) / 4;
  const cy = points.reduce((acc, p) => acc + p.y, 0) / 4;

  // Sort clockwise in screen coordinates (y points down)
  const cyclic = [...points].sort(
    (a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx)
  );

  // Rotate cyclic array so top-left (minimum x + y) is index 0
  let tlIdx = 0;
  let minSum = Infinity;
  for (let i = 0; i < 4; i++) {
    const s = cyclic[i].x + cyclic[i].y;
    if (s < minSum) {
      minSum = s;
      tlIdx = i;
    }
  }

  const ordered = [0, 1, 2, 3].map((offset) => cyclic[(tlIdx + offset) % 4]);
  return {
    topLeft: ordered[0],
    topRight: ordered[1],
    bottomRight: ordered[2],
    bottomLeft: ordered[3],
  };
}

function clamp01(val: number): number {
  return Math.max(0, Math.min(1, val));
}

export function quadToArray(quad: ScanQuad): [Point2D, Point2D, Point2D, Point2D] {
  return [quad.topLeft, quad.topRight, quad.bottomRight, quad.bottomLeft];
}

export function polygonArea(pts: Point2D[]): number {
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const p1 = pts[i];
    const p2 = pts[(i + 1) % pts.length];
    area += p1.x * p2.y - p2.x * p1.y;
  }
  return Math.abs(area) * 0.5;
}

function angleBetweenDegrees(prev: Point2D, corner: Point2D, next: Point2D): number {
  const v1x = prev.x - corner.x;
  const v1y = prev.y - corner.y;
  const v2x = next.x - corner.x;
  const v2y = next.y - corner.y;
  const mag1 = Math.hypot(v1x, v1y);
  const mag2 = Math.hypot(v2x, v2y);
  if (mag1 < 1e-6 || mag2 < 1e-6) return 0;
  const cosTheta = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (mag1 * mag2)));
  return (Math.acos(cosTheta) * 180) / Math.PI;
}

function isValidDocumentQuad(pts: Point2D[], width: number, height: number): boolean {
  if (pts.length !== 4) return false;
  const area = polygonArea(pts);
  const totalArea = width * height;
  const ratio = area / totalArea;
  if (ratio < 0.1 || ratio > 0.995) return false;

  const minSideThreshold = Math.min(width, height) * 0.18;
  for (let i = 0; i < 4; i++) {
    const pPrev = pts[(i + 3) % 4];
    const pCurr = pts[i];
    const pNext = pts[(i + 1) % 4];

    const sideLen = Math.hypot(pNext.x - pCurr.x, pNext.y - pCurr.y);
    if (sideLen < minSideThreshold) return false;

    const ang = angleBetweenDegrees(pPrev, pCurr, pNext);
    if (ang < 32 || ang > 148) return false;
  }
  return true;
}

/**
 * Andrew's Monotone Chain O(N log N) 2D Convex Hull.
 */
function convexHull(points: Point2D[]): Point2D[] {
  if (points.length <= 3) return points;
  const sorted = [...points].sort((a, b) => (a.x !== b.x ? a.x - b.x : a.y - b.y));
  const cross = (o: Point2D, a: Point2D, b: Point2D) =>
    (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

  const lower: Point2D[] = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }

  const upper: Point2D[] = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }

  lower.pop();
  upper.pop();
  return [...lower, ...upper];
}

/**
 * Reduces a convex polygon loop down to 4 vertices via Visvalingam-Whyatt minimum triangle area pruning.
 */
function simplifyHullToQuad(hull: Point2D[]): Point2D[] | null {
  if (hull.length < 4) return null;
  const pts = [...hull];

  while (pts.length > 4) {
    let minArea = Infinity;
    let removeIdx = 0;

    for (let i = 0; i < pts.length; i++) {
      const a = pts[(i + pts.length - 1) % pts.length];
      const b = pts[i];
      const c = pts[(i + 1) % pts.length];
      const area = Math.abs((a.x - b.x) * (c.y - b.y) - (a.y - b.y) * (c.x - b.x)) * 0.5;
      if (area < minArea) {
        minArea = area;
        removeIdx = i;
      }
    }

    pts.splice(removeIdx, 1);
  }

  return pts;
}

/**
 * Fast separable 1D dilate/erode morphological filter on a Uint8Array channel.
 */
function morphFilter(src: Uint8Array, w: number, h: number, radius: number, mode: 'dilate' | 'erode'): Uint8Array {
  const tmp = new Uint8Array(w * h);
  const dst = new Uint8Array(w * h);
  const isMax = mode === 'dilate';

  // Horizontal pass
  for (let y = 0; y < h; y++) {
    const rowOff = y * w;
    for (let x = 0; x < w; x++) {
      let best = isMax ? 0 : 255;
      const xStart = Math.max(0, x - radius);
      const xEnd = Math.min(w - 1, x + radius);
      for (let kx = xStart; kx <= xEnd; kx++) {
        const v = src[rowOff + kx];
        if (isMax ? v > best : v < best) best = v;
      }
      tmp[rowOff + x] = best;
    }
  }

  // Vertical pass
  for (let y = 0; y < h; y++) {
    const yStart = Math.max(0, y - radius);
    const yEnd = Math.min(h - 1, y + radius);
    for (let x = 0; x < w; x++) {
      let best = isMax ? 0 : 255;
      for (let ky = yStart; ky <= yEnd; ky++) {
        const v = tmp[ky * w + x];
        if (isMax ? v > best : v < best) best = v;
      }
      dst[y * w + x] = best;
    }
  }

  return dst;
}

/**
 * Finds the best candidate foreground binary region's boundary points via BFS connected components.
 */
function findLargestDocumentBoundaryPoints(
  mask: Uint8Array,
  w: number,
  h: number
): Point2D[] | null {
  const visited = new Uint8Array(w * h);
  const totalPixels = w * h;
  let bestScore = -1;
  let bestBoundary: Point2D[] | null = null;

  const queueX = new Int32Array(totalPixels);
  const queueY = new Int32Array(totalPixels);

  const cx = w / 2;
  const cy = h / 2;

  for (let startY = 0; startY < h; startY++) {
    for (let startX = 0; startX < w; startX++) {
      const startIdx = startY * w + startX;
      if (mask[startIdx] === 0 || visited[startIdx]) continue;

      let head = 0;
      let tail = 0;
      queueX[tail] = startX;
      queueY[tail] = startY;
      tail++;
      visited[startIdx] = 1;

      let count = 0;
      let borderTouches = 0;
      let sumX = 0;
      let sumY = 0;
      const boundaryPts: Point2D[] = [];

      while (head < tail) {
        const x = queueX[head];
        const y = queueY[head];
        head++;

        count++;
        sumX += x;
        sumY += y;

        const onImageEdge = x === 0 || y === 0 || x === w - 1 || y === h - 1;
        if (onImageEdge) borderTouches++;

        let isBoundary = onImageEdge;
        const dirs = [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ];
        for (let d = 0; d < 4; d++) {
          const nx = x + dirs[d][0];
          const ny = y + dirs[d][1];
          if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
          const nIdx = ny * w + nx;
          if (mask[nIdx] === 0) {
            isBoundary = true;
          } else if (!visited[nIdx]) {
            visited[nIdx] = 1;
            queueX[tail] = nx;
            queueY[tail] = ny;
            tail++;
          }
        }

        if (isBoundary) {
          boundaryPts.push({ x, y });
        }
      }

      const areaRatio = count / totalPixels;
      if (areaRatio < 0.1 || areaRatio > 0.985) continue;

      // Reject background components wrapping around the outer image perimeter
      const borderRatio = borderTouches / Math.max(1, boundaryPts.length);
      const imagePerimeter = 2 * (w + h);
      const imageBorderCoverage = borderTouches / imagePerimeter;
      if (borderRatio > 0.42 || imageBorderCoverage > 0.45) continue;

      const compCx = sumX / count;
      const compCy = sumY / count;
      const distFromCenter = Math.hypot(compCx - cx, compCy - cy) / Math.hypot(cx, cy);
      const centralityBonus = 1 - distFromCenter * 0.45;
      const score = count * centralityBonus;

      if (score > bestScore && boundaryPts.length >= 16) {
        bestScore = score;
        bestBoundary = boundaryPts;
      }
    }
  }

  return bestBoundary;
}

function otsuThreshold(channel: Uint8Array): number {
  const hist = new Int32Array(256);
  for (let i = 0; i < channel.length; i++) {
    hist[channel[i]]++;
  }

  let sum = 0;
  for (let t = 0; t < 256; t++) sum += t * hist[t];

  let sumB = 0;
  let wB = 0;
  let maxVar = -1;
  let threshold = 128;

  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = channel.length - wB;
    if (wF === 0) break;

    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const betweenVar = wB * wF * (mB - mF) * (mB - mF);
    if (betweenVar > maxVar) {
      maxVar = betweenVar;
      threshold = t;
    }
  }

  return threshold;
}

function tryQuadFromBoundary(pts: Point2D[], w: number, h: number): ScanQuad | null {
  const hull = convexHull(pts);
  const quadPts = simplifyHullToQuad(hull);
  if (!quadPts || !isValidDocumentQuad(quadPts, w, h)) return null;

  const normalized = quadPts.map((p) => ({
    x: clamp01(p.x / (w - 1)),
    y: clamp01(p.y / (h - 1)),
  }));
  return orderQuadCorners(normalized);
}

/**
 * Pure-TS automatic document 4-corner boundary detector.
 * Evaluates raw RGBA pixel data (supports both DOM canvases and direct ImageData tests).
 */
export function detectDocumentQuadFromImageData(imageData: ImageData): ScanDetectionResult {
  const { width: w, height: h, data } = imageData;
  if (w < 24 || h < 24) {
    return { quad: { ...DEFAULT_SCAN_QUAD }, confidence: 'fallback', coverage: 0.81 };
  }

  const len = w * h;
  const gray = new Uint8Array(len);

  // Sample border RGB median-like average to build background distance map
  let borderR = 0;
  let borderG = 0;
  let borderB = 0;
  let borderCount = 0;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      gray[y * w + x] = Math.round(0.299 * r + 0.587 * g + 0.114 * b);

      if (x < 3 || y < 3 || x >= w - 3 || y >= h - 3) {
        borderR += r;
        borderG += g;
        borderB += b;
        borderCount++;
      }
    }
  }

  const meanBorderR = borderR / Math.max(1, borderCount);
  const meanBorderG = borderG / Math.max(1, borderCount);
  const meanBorderB = borderB / Math.max(1, borderCount);

  // Background color distance map
  const bgDist = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    const idx = i * 4;
    const dist =
      Math.abs(data[idx] - meanBorderR) * 0.35 +
      Math.abs(data[idx + 1] - meanBorderG) * 0.4 +
      Math.abs(data[idx + 2] - meanBorderB) * 0.25;
    bgDist[i] = Math.min(255, Math.round(dist * 1.4));
  }

  // Morphological closing removes dark text strokes on paper before segmenting
  const dilated = morphFilter(gray, w, h, 3, 'dilate');
  const closedGray = morphFilter(dilated, w, h, 3, 'erode');
  const threshGray = otsuThreshold(closedGray);

  // Candidate 1: Bright paper on darker desk (Otsu high)
  const brightMask = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    brightMask[i] = closedGray[i] >= threshGray ? 1 : 0;
  }

  // Candidate 2: Chroma/border distance difference (handles dark cards or tinted papers on light/colored desks)
  const closedDist = morphFilter(morphFilter(bgDist, w, h, 3, 'dilate'), w, h, 3, 'erode');
  const threshDist = Math.max(18, otsuThreshold(closedDist));
  const diffMask = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    diffMask[i] = closedDist[i] >= threshDist ? 1 : 0;
  }

  // Candidate 3: Inverted Otsu (dark document on bright background)
  const darkMask = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    darkMask[i] = closedGray[i] < threshGray ? 1 : 0;
  }

  // Candidate 4: Color Sobel edge mask dilated into a region
  const edgeMask = new Uint8Array(len);
  const gradVals = new Uint8Array(len);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      let maxGrad = 0;
      for (let c = 0; c < 3; c++) {
        const idxTL = ((y - 1) * w + (x - 1)) * 4 + c;
        const idxTC = ((y - 1) * w + x) * 4 + c;
        const idxTR = ((y - 1) * w + (x + 1)) * 4 + c;
        const idxML = (y * w + (x - 1)) * 4 + c;
        const idxMR = (y * w + (x + 1)) * 4 + c;
        const idxBL = ((y + 1) * w + (x - 1)) * 4 + c;
        const idxBC = ((y + 1) * w + x) * 4 + c;
        const idxBR = ((y + 1) * w + (x + 1)) * 4 + c;

        const gx =
          -data[idxTL] + data[idxTR] - 2 * data[idxML] + 2 * data[idxMR] - data[idxBL] + data[idxBR];
        const gy =
          -data[idxTL] - 2 * data[idxTC] - data[idxTR] + data[idxBL] + 2 * data[idxBC] + data[idxBR];
        const mag = Math.abs(gx) + Math.abs(gy);
        if (mag > maxGrad) maxGrad = mag;
      }
      gradVals[y * w + x] = Math.min(255, Math.round(maxGrad / 4));
    }
  }
  const edgeThresh = Math.max(24, otsuThreshold(gradVals));
  for (let i = 0; i < len; i++) {
    edgeMask[i] = gradVals[i] >= edgeThresh ? 255 : 0;
  }
  const closedEdgeMask = morphFilter(edgeMask, w, h, 2, 'dilate');
  const binaryEdgeMask = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    binaryEdgeMask[i] = closedEdgeMask[i] > 0 ? 1 : 0;
  }

  const scoreQuadEdgeSupport = (quad: ScanQuad): number => {
    const corners = quadToArray(quad);
    let edgeHits = 0;
    let totalSamples = 0;
    let borderCorners = 0;

    for (const c of corners) {
      if (c.x <= 0.02 || c.x >= 0.98) {
        if (c.y <= 0.02 || c.y >= 0.98) borderCorners++;
      }
    }
    // Reject outer background frame wrapping >= 3 image corners
    if (borderCorners >= 3) return -1;

    const samplesPerEdge = 24;
    for (let e = 0; e < 4; e++) {
      const a = corners[e];
      const b = corners[(e + 1) % 4];
      for (let s = 1; s < samplesPerEdge; s++) {
        const t = s / samplesPerEdge;
        const px = Math.round((a.x + (b.x - a.x) * t) * (w - 1));
        const py = Math.round((a.y + (b.y - a.y) * t) * (h - 1));
        totalSamples++;

        let maxLocalGrad = 0;
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            const nx = Math.max(0, Math.min(w - 1, px + dx));
            const ny = Math.max(0, Math.min(h - 1, py + dy));
            const g = gradVals[ny * w + nx];
            if (g > maxLocalGrad) maxLocalGrad = g;
          }
        }
        if (maxLocalGrad >= edgeThresh * 0.75) {
          edgeHits++;
        }
      }
    }

    return edgeHits / Math.max(1, totalSamples);
  };

  const candidateMasks = [brightMask, diffMask, darkMask, binaryEdgeMask];
  let bestResult: ScanDetectionResult | null = null;
  let bestRankScore = -1;

  for (const mask of candidateMasks) {
    const boundary = findLargestDocumentBoundaryPoints(mask, w, h);
    if (!boundary) continue;
    const quad = tryQuadFromBoundary(boundary, w, h);
    if (!quad) continue;

    const edgeSupport = scoreQuadEdgeSupport(quad);
    if (edgeSupport < 0) continue;

    const area = polygonArea(quadToArray(quad));
    const rankScore = edgeSupport * 0.75 + area * 0.25;
    if (!bestResult || rankScore > bestRankScore) {
      bestRankScore = rankScore;
      bestResult = {
        quad,
        confidence: 'detected',
        coverage: area,
      };
    }
  }

  if (bestResult) {
    return bestResult;
  }

  return {
    quad: { ...DEFAULT_SCAN_QUAD },
    confidence: 'fallback',
    coverage: 0.81,
  };
}

/**
 * Downscales a loaded image source onto a compact analysis canvas and detects its 4 document corners.
 */
export function detectDocumentQuadFromSource(
  source: HTMLImageElement | HTMLCanvasElement
): ScanDetectionResult {
  if (typeof document === 'undefined') {
    return { quad: { ...DEFAULT_SCAN_QUAD }, confidence: 'fallback', coverage: 0.81 };
  }

  const srcW = source instanceof HTMLImageElement ? source.naturalWidth || source.width : source.width;
  const srcH = source instanceof HTMLImageElement ? source.naturalHeight || source.height : source.height;
  if (srcW <= 0 || srcH <= 0) {
    return { quad: { ...DEFAULT_SCAN_QUAD }, confidence: 'fallback', coverage: 0.81 };
  }

  const maxDim = 260;
  const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
  const procW = Math.max(32, Math.round(srcW * scale));
  const procH = Math.max(32, Math.round(srcH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = procW;
  canvas.height = procH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    return { quad: { ...DEFAULT_SCAN_QUAD }, confidence: 'fallback', coverage: 0.81 };
  }

  ctx.drawImage(source, 0, 0, procW, procH);
  const imgData = ctx.getImageData(0, 0, procW, procH);
  return detectDocumentQuadFromImageData(imgData);
}

/**
 * Solves an 8x8 linear system Ax = b via Gaussian elimination with partial pivoting.
 */
function solveLinearSystem8x8(A: number[][], b: number[]): number[] {
  const n = 8;
  const M = A.map((row, i) => [...row, b[i]]);

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxVal = Math.abs(M[col][col]);
    for (let r = col + 1; r < n; r++) {
      const val = Math.abs(M[r][col]);
      if (val > maxVal) {
        maxVal = val;
        pivotRow = r;
      }
    }

    if (pivotRow !== col) {
      const tmp = M[col];
      M[col] = M[pivotRow];
      M[pivotRow] = tmp;
    }

    const pivot = M[col][col];
    if (Math.abs(pivot) < 1e-12) {
      throw new Error('Degenerate corner geometry cannot be unwarped');
    }

    for (let c = col; c <= n; c++) {
      M[col][c] /= pivot;
    }

    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = M[r][col];
      for (let c = col; c <= n; c++) {
        M[r][c] -= factor * M[col][c];
      }
    }
  }

  return M.map((row) => row[n]);
}

/**
 * Computes planar homography coefficients [h0..h7] mapping dstPts -> srcPts.
 */
export function computeHomographyCoefficients(
  dstPts: [Point2D, Point2D, Point2D, Point2D],
  srcPts: [Point2D, Point2D, Point2D, Point2D]
): number[] {
  const A: number[][] = [];
  const b: number[] = [];

  for (let i = 0; i < 4; i++) {
    const u = dstPts[i].x;
    const v = dstPts[i].y;
    const x = srcPts[i].x;
    const y = srcPts[i].y;

    A.push([u, v, 1, 0, 0, 0, -x * u, -x * v]);
    b.push(x);

    A.push([0, 0, 0, u, v, 1, -y * u, -y * v]);
    b.push(y);
  }

  return solveLinearSystem8x8(A, b);
}

/**
 * Pure ImageData bilinear perspective unwarp (testable both in browser & Node).
 */
export function unwarpImageData(
  srcImageData: ImageData,
  normalizedQuad: ScanQuad,
  maxOutputDim = 2400
): ImageData {
  const { width: srcW, height: srcH, data: src } = srcImageData;
  const pxQuad: [Point2D, Point2D, Point2D, Point2D] = [
    { x: normalizedQuad.topLeft.x * (srcW - 1), y: normalizedQuad.topLeft.y * (srcH - 1) },
    { x: normalizedQuad.topRight.x * (srcW - 1), y: normalizedQuad.topRight.y * (srcH - 1) },
    { x: normalizedQuad.bottomRight.x * (srcW - 1), y: normalizedQuad.bottomRight.y * (srcH - 1) },
    { x: normalizedQuad.bottomLeft.x * (srcW - 1), y: normalizedQuad.bottomLeft.y * (srcH - 1) },
  ];

  const [tl, tr, br, bl] = pxQuad;
  const topW = Math.hypot(tr.x - tl.x, tr.y - tl.y);
  const botW = Math.hypot(br.x - bl.x, br.y - bl.y);
  const leftH = Math.hypot(bl.x - tl.x, bl.y - tl.y);
  const rightH = Math.hypot(br.x - tr.x, br.y - tr.y);

  let outW = Math.max(16, Math.round(Math.max(topW, botW)));
  let outH = Math.max(16, Math.round(Math.max(leftH, rightH)));

  if (Math.max(outW, outH) > maxOutputDim) {
    const scale = maxOutputDim / Math.max(outW, outH);
    outW = Math.max(16, Math.round(outW * scale));
    outH = Math.max(16, Math.round(outH * scale));
  }

  const dstQuad: [Point2D, Point2D, Point2D, Point2D] = [
    { x: 0, y: 0 },
    { x: outW - 1, y: 0 },
    { x: outW - 1, y: outH - 1 },
    { x: 0, y: outH - 1 },
  ];

  const h = computeHomographyCoefficients(dstQuad, pxQuad);
  const [h0, h1, h2, h3, h4, h5, h6, h7] = h;

  const outData = new Uint8ClampedArray(outW * outH * 4);
  const maxX = srcW - 1;
  const maxY = srcH - 1;

  for (let v = 0; v < outH; v++) {
    let numX = h1 * v + h2;
    let numY = h4 * v + h5;
    let den = h7 * v + 1;
    const rowOff = v * outW * 4;

    for (let u = 0; u < outW; u++) {
      const invDen = Math.abs(den) > 1e-8 ? 1 / den : 1;
      const sx = numX * invDen;
      const sy = numY * invDen;

      const x0 = Math.max(0, Math.min(maxX, sx | 0));
      const y0 = Math.max(0, Math.min(maxY, sy | 0));
      const x1 = x0 < maxX ? x0 + 1 : x0;
      const y1 = y0 < maxY ? y0 + 1 : y0;

      const fx = Math.max(0, Math.min(1, sx - x0));
      const fy = Math.max(0, Math.min(1, sy - y0));
      const ifx = 1 - fx;
      const ify = 1 - fy;

      const w00 = ifx * ify;
      const w10 = fx * ify;
      const w01 = ifx * fy;
      const w11 = fx * fy;

      const i00 = (y0 * srcW + x0) * 4;
      const i10 = (y0 * srcW + x1) * 4;
      const i01 = (y1 * srcW + x0) * 4;
      const i11 = (y1 * srcW + x1) * 4;

      const outIdx = rowOff + u * 4;
      outData[outIdx] =
        src[i00] * w00 + src[i10] * w10 + src[i01] * w01 + src[i11] * w11;
      outData[outIdx + 1] =
        src[i00 + 1] * w00 + src[i10 + 1] * w10 + src[i01 + 1] * w01 + src[i11 + 1] * w11;
      outData[outIdx + 2] =
        src[i00 + 2] * w00 + src[i10 + 2] * w10 + src[i01 + 2] * w01 + src[i11 + 2] * w11;
      outData[outIdx + 3] =
        src[i00 + 3] * w00 + src[i10 + 3] * w10 + src[i01 + 3] * w01 + src[i11 + 3] * w11;

      numX += h0;
      numY += h3;
      den += h6;
    }
  }

  return typeof ImageData !== 'undefined'
    ? new ImageData(outData, outW, outH)
    : ({ width: outW, height: outH, data: outData } as ImageData);
}

/**
 * Warps a source HTMLImageElement or HTMLCanvasElement using 4-corner perspective correction.
 */
export function warpDocumentToCanvas(
  source: HTMLImageElement | HTMLCanvasElement,
  quad: ScanQuad,
  rotationDeg = 0,
  maxOutputDim = 2200
): HTMLCanvasElement {
  const rawW = source instanceof HTMLImageElement ? source.naturalWidth || source.width : source.width;
  const rawH = source instanceof HTMLImageElement ? source.naturalHeight || source.height : source.height;

  // Apply source rotation first if requested so coordinates align naturally
  const rotCanvas = document.createElement('canvas');
  const normRot = ((rotationDeg % 360) + 360) % 360;
  const sideways = normRot === 90 || normRot === 270;
  rotCanvas.width = sideways ? rawH : rawW;
  rotCanvas.height = sideways ? rawW : rawH;
  const rotCtx = rotCanvas.getContext('2d', { willReadFrequently: true });
  if (!rotCtx) throw new Error('2D Canvas unavailable');

  rotCtx.translate(rotCanvas.width / 2, rotCanvas.height / 2);
  rotCtx.rotate((normRot * Math.PI) / 180);
  rotCtx.drawImage(source, -rawW / 2, -rawH / 2);

  // Guard huge camera captures at working resolution <= 2600px before sampling
  let workCanvas = rotCanvas;
  const maxSrcDim = Math.max(rotCanvas.width, rotCanvas.height);
  if (maxSrcDim > maxOutputDim) {
    const scale = maxOutputDim / maxSrcDim;
    const scaled = document.createElement('canvas');
    scaled.width = Math.round(rotCanvas.width * scale);
    scaled.height = Math.round(rotCanvas.height * scale);
    const sCtx = scaled.getContext('2d', { willReadFrequently: true });
    if (sCtx) {
      sCtx.imageSmoothingEnabled = true;
      sCtx.imageSmoothingQuality = 'high';
      sCtx.drawImage(rotCanvas, 0, 0, scaled.width, scaled.height);
      workCanvas = scaled;
    }
  }

  const wCtx = workCanvas.getContext('2d', { willReadFrequently: true });
  if (!wCtx) throw new Error('2D Canvas unavailable');

  const srcData = wCtx.getImageData(0, 0, workCanvas.width, workCanvas.height);
  const unwarped = unwarpImageData(srcData, quad, maxOutputDim);

  const outCanvas = document.createElement('canvas');
  outCanvas.width = unwarped.width;
  outCanvas.height = unwarped.height;
  const outCtx = outCanvas.getContext('2d', { willReadFrequently: true });
  if (!outCtx) throw new Error('2D Canvas unavailable');
  outCtx.putImageData(unwarped, 0, 0);

  return outCanvas;
}

/**
 * Computes smoothed coarse local paper background RGB map for shadow/illumination normalization.
 */
function computeLocalPaperBackground(data: Uint8ClampedArray, w: number, h: number): Uint8Array {
  // Grid cells roughly 1/12 of short dimension, clamped between 24..64 grid cols
  const gridW = Math.min(48, Math.max(12, Math.round(w / 24)));
  const gridH = Math.min(48, Math.max(12, Math.round(h / 24)));
  const grid = new Uint8Array(gridW * gridH * 3);

  const cellW = w / gridW;
  const cellH = h / gridH;

  // Estimate bright paper tone per grid cell (top percentile approx via local max of downsampled grid)
  for (let gy = 0; gy < gridH; gy++) {
    const y0 = Math.floor(gy * cellH);
    const y1 = Math.min(h - 1, Math.floor((gy + 1) * cellH));
    for (let gx = 0; gx < gridW; gx++) {
      const x0 = Math.floor(gx * cellW);
      const x1 = Math.min(w - 1, Math.floor((gx + 1) * cellW));
      let bestLum = -1;
      let bestR = 235;
      let bestG = 235;
      let bestB = 235;

      const stepY = Math.max(1, Math.floor((y1 - y0) / 4));
      const stepX = Math.max(1, Math.floor((x1 - x0) / 4));

      for (let y = y0; y <= y1; y += stepY) {
        for (let x = x0; x <= x1; x += stepX) {
          const i = (y * w + x) * 4;
          const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
          if (lum > bestLum) {
            bestLum = lum;
            bestR = data[i];
            bestG = data[i + 1];
            bestB = data[i + 2];
          }
        }
      }

      const gIdx = (gy * gridW + gx) * 3;
      grid[gIdx] = bestR;
      grid[gIdx + 1] = bestG;
      grid[gIdx + 2] = bestB;
    }
  }

  // Smooth the grid 3x3 once so tile transitions never show seams
  const smoothGrid = new Uint8Array(grid.length);
  for (let gy = 0; gy < gridH; gy++) {
    for (let gx = 0; gx < gridW; gx++) {
      let sR = 0;
      let sG = 0;
      let sB = 0;
      let cnt = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const ny = Math.max(0, Math.min(gridH - 1, gy + dy));
          const nx = Math.max(0, Math.min(gridW - 1, gx + dx));
          const i = (ny * gridW + nx) * 3;
          sR += grid[i];
          sG += grid[i + 1];
          sB += grid[i + 2];
          cnt++;
        }
      }
      const d = (gy * gridW + gx) * 3;
      smoothGrid[d] = Math.max(40, Math.round(sR / cnt));
      smoothGrid[d + 1] = Math.max(40, Math.round(sG / cnt));
      smoothGrid[d + 2] = Math.max(40, Math.round(sB / cnt));
    }
  }

  // Encode dimensions inside array return? No, return full pixel array bilinearly interpolated
  const out = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    const fy = (y / Math.max(1, h - 1)) * (gridH - 1);
    const y0 = Math.floor(fy);
    const y1 = Math.min(gridH - 1, y0 + 1);
    const wy = fy - y0;

    for (let x = 0; x < w; x++) {
      const fx = (x / Math.max(1, w - 1)) * (gridW - 1);
      const x0 = Math.floor(fx);
      const x1 = Math.min(gridW - 1, x0 + 1);
      const wx = fx - x0;

      const i00 = (y0 * gridW + x0) * 3;
      const i10 = (y0 * gridW + x1) * 3;
      const i01 = (y1 * gridW + x0) * 3;
      const i11 = (y1 * gridW + x1) * 3;

      const dstIdx = (y * w + x) * 3;
      for (let c = 0; c < 3; c++) {
        const top = smoothGrid[i00 + c] * (1 - wx) + smoothGrid[i10 + c] * wx;
        const bot = smoothGrid[i01 + c] * (1 - wx) + smoothGrid[i11 + c] * wx;
        out[dstIdx + c] = Math.max(40, Math.round(top * (1 - wy) + bot * wy));
      }
    }
  }

  return out;
}

/**
 * Pure ImageData CamScanner enhancement pipeline (Magic Color, B&W Document, Grayscale, Original).
 */
export function applyScanFilterToImageData(
  imageData: ImageData,
  preset: ScanFilterPreset,
  adjustments: ScanAdjustments = { brightness: 0, contrast: 0 }
): ImageData {
  const { width: w, height: h, data } = imageData;
  const out = new Uint8ClampedArray(data);
  const len = w * h;

  if (preset === 'magic-color') {
    const bg = computeLocalPaperBackground(data, w, h);
    for (let i = 0; i < len; i++) {
      const px = i * 4;
      const bIdx = i * 3;
      const r = Math.min(255, (data[px] / bg[bIdx]) * 246);
      const g = Math.min(255, (data[px + 1] / bg[bIdx + 1]) * 246);
      const b = Math.min(255, (data[px + 2] / bg[bIdx + 2]) * 246);

      // Gentle S-curve contrast + white paper clipping above 228
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const cFactor = 1.28;
      let nr = (r - 128) * cFactor + 132;
      let ng = (g - 128) * cFactor + 132;
      let nb = (b - 128) * cFactor + 132;

      if (lum > 228 && Math.max(r, g, b) - Math.min(r, g, b) < 22) {
        nr = 255;
        ng = 255;
        nb = 255;
      }

      out[px] = Math.max(0, Math.min(255, nr));
      out[px + 1] = Math.max(0, Math.min(255, ng));
      out[px + 2] = Math.max(0, Math.min(255, nb));
    }
  } else if (preset === 'grayscale') {
    const bg = computeLocalPaperBackground(data, w, h);
    for (let i = 0; i < len; i++) {
      const px = i * 4;
      const bIdx = i * 3;
      const nr = Math.min(255, (data[px] / bg[bIdx]) * 246);
      const ng = Math.min(255, (data[px + 1] / bg[bIdx + 1]) * 246);
      const nb = Math.min(255, (data[px + 2] / bg[bIdx + 2]) * 246);
      const gray = 0.299 * nr + 0.587 * ng + 0.114 * nb;
      const stretched = Math.max(0, Math.min(255, (gray - 128) * 1.32 + 134));
      out[px] = stretched;
      out[px + 1] = stretched;
      out[px + 2] = stretched;
    }
  } else if (preset === 'bw-document') {
    // Shadow-normalized grayscale + Bradley-Roth adaptive integral thresholding
    const bg = computeLocalPaperBackground(data, w, h);
    const normGray = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      const px = i * 4;
      const bIdx = i * 3;
      const nr = Math.min(255, (data[px] / bg[bIdx]) * 248);
      const ng = Math.min(255, (data[px + 1] / bg[bIdx + 1]) * 248);
      const nb = Math.min(255, (data[px + 2] / bg[bIdx + 2]) * 248);
      normGray[i] = Math.round(0.299 * nr + 0.587 * ng + 0.114 * nb);
    }

    const stride = w + 1;
    const integral = new Float64Array((w + 1) * (h + 1));
    for (let y = 0; y < h; y++) {
      let rowSum = 0;
      for (let x = 0; x < w; x++) {
        rowSum += normGray[y * w + x];
        integral[(y + 1) * stride + (x + 1)] = integral[y * stride + (x + 1)] + rowSum;
      }
    }

    const radius = Math.max(8, Math.round(Math.min(w, h) / 24));
    for (let y = 0; y < h; y++) {
      const y1 = Math.max(0, y - radius);
      const y2 = Math.min(h - 1, y + radius);
      for (let x = 0; x < w; x++) {
        const x1 = Math.max(0, x - radius);
        const x2 = Math.min(w - 1, x + radius);
        const area = (x2 - x1 + 1) * (y2 - y1 + 1);
        const sum =
          integral[(y2 + 1) * stride + (x2 + 1)] -
          integral[y1 * stride + (x2 + 1)] -
          integral[(y2 + 1) * stride + x1] +
          integral[y1 * stride + x1];
        const localMean = sum / area;
        const val = normGray[y * w + x];

        // Keep blank paper patches clean white unless darkness is meaningfully below local mean
        const bw = val < localMean - Math.max(12, localMean * 0.1) ? 0 : 255;
        const px = (y * w + x) * 4;
        out[px] = bw;
        out[px + 1] = bw;
        out[px + 2] = bw;
      }
    }
  }

  // Apply optional manual brightness / contrast fine tuning cleanly
  if (adjustments.brightness !== 0 || adjustments.contrast !== 0) {
    const brightOffset = adjustments.brightness * 1.5;
    const cVal = Math.max(-0.8, Math.min(2, adjustments.contrast / 50));
    const cFactor = (1 + cVal);

    for (let i = 0; i < len; i++) {
      const px = i * 4;
      for (let c = 0; c < 3; c++) {
        const v = (out[px + c] - 128) * cFactor + 128 + brightOffset;
        out[px + c] = Math.max(0, Math.min(255, v));
      }
    }
  }

  return typeof ImageData !== 'undefined'
    ? new ImageData(out, w, h)
    : ({ width: w, height: h, data: out } as ImageData);
}

/**
 * Renders filtered ImageData onto a new Canvas and encodes as Blob (PNG or JPEG).
 */
export async function renderFilteredScanBlob(
  baseWarpedCanvas: HTMLCanvasElement,
  preset: ScanFilterPreset,
  adjustments: ScanAdjustments = { brightness: 0, contrast: 0 },
  format: 'image/png' | 'image/jpeg' = 'image/jpeg',
  quality = 0.92
): Promise<{ canvas: HTMLCanvasElement; blob: Blob }> {
  const srcCtx = baseWarpedCanvas.getContext('2d', { willReadFrequently: true });
  if (!srcCtx) throw new Error('2D Canvas unavailable');

  const rawData = srcCtx.getImageData(0, 0, baseWarpedCanvas.width, baseWarpedCanvas.height);
  const filtered = applyScanFilterToImageData(rawData, preset, adjustments);

  const outCanvas = document.createElement('canvas');
  outCanvas.width = filtered.width;
  outCanvas.height = filtered.height;
  const outCtx = outCanvas.getContext('2d');
  if (!outCtx) throw new Error('2D Canvas unavailable');

  outCtx.putImageData(filtered, 0, 0);

  const blob = await new Promise<Blob>((resolve, reject) => {
    outCanvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Failed to encode scanned image'))),
      format,
      quality
    );
  });

  return { canvas: outCanvas, blob };
}

/**
 * Builds a multi-page PDF document from scanned page image Blobs using A4, Letter, or Native page layout.
 */
export async function buildPdfFromScannedPages(
  pageBlobs: Blob[],
  pageSize: ScanPdfPageSize = 'a4-fit'
): Promise<{ blob: Blob; pageCount: number }> {
  if (pageBlobs.length === 0) {
    throw new Error('At least one scanned page is required to create a PDF.');
  }

  const { PDFDocument } = await import('pdf-lib');
  const pdfDoc = await PDFDocument.create();
  pdfDoc.setCreator('Imago Studio Document Scanner');

  const embedScanBlob = async (blob: Blob) => {
    const ab = await blob.arrayBuffer();
    const bytes = new Uint8Array(ab);
    const mime = blob.type.toLowerCase();

    if (mime.includes('png')) {
      return pdfDoc.embedPng(bytes);
    }
    if (mime.includes('jpeg') || mime.includes('jpg')) {
      return pdfDoc.embedJpg(bytes);
    }

    if (typeof document !== 'undefined') {
      const url = URL.createObjectURL(blob);
      try {
        const jpgBytes = await new Promise<Uint8Array>((resolve, reject) => {
          const img = new Image();
          img.onload = () => {
            const canvas = document.createElement('canvas');
            canvas.width = img.naturalWidth || img.width || 800;
            canvas.height = img.naturalHeight || img.height || 1000;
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
                reject(new Error('JPEG encoding failed'));
                return;
              }
              resolve(new Uint8Array(await b.arrayBuffer()));
            }, 'image/jpeg', 0.92);
          };
          img.onerror = () => reject(new Error('Image decode failed'));
          img.src = url;
        });
        return pdfDoc.embedJpg(jpgBytes);
      } finally {
        URL.revokeObjectURL(url);
      }
    }

    throw new Error(`Unsupported scan image format: ${mime}`);
  };

  for (const blob of pageBlobs) {
    const embedded = await embedScanBlob(blob);
    const imgW = embedded.width;
    const imgH = embedded.height;

    if (pageSize === 'original') {
      const page = pdfDoc.addPage([imgW, imgH]);
      page.drawImage(embedded, { x: 0, y: 0, width: imgW, height: imgH });
      continue;
    }

    // Match orientation automatically (portrait vs landscape)
    const isLandscape = imgW > imgH;
    const baseW = pageSize === 'letter-fit' ? 612 : 595.28;
    const baseH = pageSize === 'letter-fit' ? 792 : 841.89;
    const pageW = isLandscape ? baseH : baseW;
    const pageH = isLandscape ? baseW : baseH;

    const margin = pageSize === 'a4-full' ? 0 : 18;
    const availW = pageW - margin * 2;
    const availH = pageH - margin * 2;
    const scale = Math.min(availW / imgW, availH / imgH);

    const drawW = imgW * scale;
    const drawH = imgH * scale;
    const offsetX = (pageW - drawW) / 2;
    const offsetY = (pageH - drawH) / 2;

    const page = pdfDoc.addPage([pageW, pageH]);
    page.drawImage(embedded, {
      x: offsetX,
      y: offsetY,
      width: drawW,
      height: drawH,
    });
  }

  const saved = await pdfDoc.save();
  return {
    blob: new Blob([saved as unknown as BlobPart], { type: 'application/pdf' }),
    pageCount: pdfDoc.getPageCount(),
  };
}
