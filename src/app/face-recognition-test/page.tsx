'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

/* -------------------------------------------------------------------------- */
/*  Types                                                                     */
/* -------------------------------------------------------------------------- */

type Box = [number, number, number, number]; // x, y, width, height

type FaceRecord = {
  id: string;
  embedding: Float32Array;
  box: Box; // in "work image" pixels
  detectionScore: number;
};

type PhotoResult = {
  id: string;
  file: File;
  preview: string;
  workWidth: number;
  workHeight: number;
  faces: FaceRecord[];
  skippedSmall: number;
  ms: number;
  error?: string;
};

type PersonGroup = {
  id: string;
  faces: { photo: PhotoResult; face: FaceRecord }[];
  representative: { photo: PhotoResult; face: FaceRecord };
};

type DetectedFace = {
  embedding: Float32Array;
  box: Box;
  score: number;
};

// found = sure matches, possible = client must check, other = not a match
type Tier = 'found' | 'possible' | 'other';
type Tab = 'found' | 'possible' | 'people' | 'other';

type MatchResult = {
  photo: PhotoResult;
  tier: Tier;
  score: number;
  bestFaceId: string;
  viaExpansion: boolean;
  confirmed: boolean;
};

type SelfieInfo = {
  id: string;
  preview: string; // object URL (empty when the selfie comes from a gallery face)
  embedding: Float32Array;
  faceCount: number;
  score: number;
  fromFace?: { photo: PhotoResult; face: FaceRecord };
};

type ScanMode = 'full' | 'grid2' | 'grid3';

type HumanInstance = {
  load: () => Promise<void>;
  detect: (input: HTMLCanvasElement | HTMLImageElement) => Promise<any>;
  match?: {
    similarity?: (a: ArrayLike<number>, b: ArrayLike<number>) => number;
  };
  tf?: { getBackend?: () => string };
};

type HumanInfo = {
  human: HumanInstance;
  backend: string;
  detectorModel: string;
};

type Progress = { done: number; total: number; etaSec: number };

/* -------------------------------------------------------------------------- */
/*  Settings                                                                  */
/* -------------------------------------------------------------------------- */

const MODEL_BASE_PATH = 'https://vladmandic.github.io/human-models/models/';
const BACK_DETECTOR_MODEL = 'blazeface-back.json';

// Local copy is preferred (public/libs/human.js). CDN is only a fallback.
const HUMAN_LOCAL_URL = '/libs/human.js';
const HUMAN_CDN_URL =
  'https://cdn.jsdelivr.net/npm/@vladmandic/human@3.3.5/dist/human.js';

// The client never sees these. Only the photographer panel can change them.
const DEFAULT_FOUND_THRESHOLD = 0.55;
const DEFAULT_POSSIBLE_THRESHOLD = 0.4;
const DEFAULT_MIN_FACE_PX = 32;
const DEFAULT_DETECTION_SIZE = 1600;
const DEFAULT_SCAN_MODE: ScanMode = 'grid2';

const MIN_FACE_PX = 36;
const MIN_DETECTION_SCORE = 0.4;
const SELFIE_WORK_SIZE = 1280;
const MAX_SELFIES = 5;

// Expansion results can only ever reach "Possible", never "Found".
const AUTO_EXPANSION_DISCOUNT = 0.92;
const CONFIRMED_EXPANSION_DISCOUNT = 0.96;
const AUTO_EXPANSION_MAX_REFS = 4;
const CONFIRMED_EXPANSION_MAX_REFS = 6;

// Set to false in the real client gallery to hide the settings panel.
const SHOW_PHOTOGRAPHER_PANEL = true;

// In Hafash, wire this to the gallery's "download on/off" toggle and watermark.
const ALLOW_DOWNLOAD = true;

const MIN_FACE_OPTIONS = [24, 32, 48];
const DETECTION_SIZES = [1280, 1600, 2000];

const SCAN_MODES: { value: ScanMode; label: string }[] = [
  { value: 'full', label: 'Full image only (fastest)' },
  { value: 'grid2', label: 'Full + 2x2 tiles (recommended)' },
  { value: 'grid3', label: 'Full + 3x3 tiles (slowest, for tiny faces)' },
];

/* -------------------------------------------------------------------------- */
/*  Human library loading (singleton, safe for React strict mode)             */
/* -------------------------------------------------------------------------- */

let humanScriptPromise: Promise<void> | null = null;
let humanInstancePromise: Promise<HumanInfo> | null = null;

function injectScript(src: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      script.remove();
      reject(new Error(`Could not load ${src}`));
    };
    document.head.appendChild(script);
  });
}

function hasHuman(): boolean {
  return typeof (window as any).Human?.Human === 'function';
}

function loadHumanLibrary(): Promise<void> {
  if (hasHuman()) return Promise.resolve();
  if (humanScriptPromise) return humanScriptPromise;

  humanScriptPromise = (async () => {
    try {
      await injectScript(HUMAN_LOCAL_URL);
    } catch {
      console.warn(
        'Local /libs/human.js not found, falling back to CDN. ' +
          'Copy node_modules/@vladmandic/human/dist/human.js to public/libs/human.js'
      );
      await injectScript(HUMAN_CDN_URL);
    }

    if (!hasHuman()) {
      throw new Error('Human script loaded but window.Human.Human is missing.');
    }
  })().catch((error) => {
    humanScriptPromise = null;
    throw error;
  });

  return humanScriptPromise;
}

async function urlExists(url: string): Promise<boolean> {
  try {
    const response = await fetch(url, { method: 'HEAD' });
    return response.ok;
  } catch {
    return false;
  }
}

function buildHumanConfig(backend: string, detectorModel: string | null) {
  const detector: Record<string, unknown> = {
    rotation: true,
    maxDetected: 40,
    minConfidence: 0.3,
    iouThreshold: 0.2,
    scale: 1.4,
    skipFrames: 0,
    skipTime: 0,
  };

  if (detectorModel) detector.modelPath = detectorModel;

  return {
    backend,
    modelBasePath: MODEL_BASE_PATH,
    debug: false,
    cacheModels: true,
    cacheSensitivity: 0,
    filter: { enabled: false },
    face: {
      enabled: true,
      detector,
      mesh: { enabled: true, skipFrames: 0, skipTime: 0 },
      description: {
        enabled: true,
        minConfidence: 0.1,
        skipFrames: 0,
        skipTime: 0,
      },
      iris: { enabled: false },
      emotion: { enabled: false },
      antispoof: { enabled: false },
      liveness: { enabled: false },
    },
    body: { enabled: false },
    hand: { enabled: false },
    object: { enabled: false },
    segmentation: { enabled: false },
    gesture: { enabled: false },
  };
}

function getHuman(): Promise<HumanInfo> {
  if (humanInstancePromise) return humanInstancePromise;

  humanInstancePromise = (async () => {
    await loadHumanLibrary();

    const HumanCtor = (window as any).Human.Human;

    const backAvailable = await urlExists(
      MODEL_BASE_PATH + BACK_DETECTOR_MODEL
    );
    const detectorModel = backAvailable ? BACK_DETECTOR_MODEL : null;

    let lastError: unknown = null;

    for (const backend of ['webgl', 'cpu']) {
      try {
        const human: HumanInstance = new HumanCtor(
          buildHumanConfig(backend, detectorModel)
        );

        await human.load();

        const warm = document.createElement('canvas');
        warm.width = 64;
        warm.height = 64;
        await human.detect(warm);

        return {
          human,
          backend: human.tf?.getBackend?.() || backend,
          detectorModel: detectorModel || 'default (blazeface)',
        };
      } catch (error) {
        console.warn(`Human init failed on ${backend}:`, error);
        lastError = error;
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new Error('Human could not start on any backend.');
  })().catch((error) => {
    humanInstancePromise = null;
    throw error;
  });

  return humanInstancePromise;
}

/* -------------------------------------------------------------------------- */
/*  Image helpers                                                             */
/* -------------------------------------------------------------------------- */

function nextFrame(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function loadImageElement(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();

    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };

    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not load image.'));
    };

    image.src = url;
  });
}

/**
 * Decode once, apply EXIF orientation, downscale to a working canvas.
 * All tiles are cut from this one canvas.
 */
async function fileToWorkCanvas(
  file: File,
  maxSide: number
): Promise<HTMLCanvasElement> {
  let source: ImageBitmap | HTMLImageElement | null = null;
  let sourceWidth = 0;
  let sourceHeight = 0;

  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, {
        imageOrientation: 'from-image',
      } as ImageBitmapOptions);

      source = bitmap;
      sourceWidth = bitmap.width;
      sourceHeight = bitmap.height;
    } catch {
      source = null;
    }
  }

  if (!source) {
    const image = await loadImageElement(file);
    source = image;
    sourceWidth = image.naturalWidth;
    sourceHeight = image.naturalHeight;
  }

  if (!sourceWidth || !sourceHeight) {
    throw new Error('Invalid image dimensions.');
  }

  const scale = Math.min(1, maxSide / Math.max(sourceWidth, sourceHeight));
  const width = Math.max(1, Math.round(sourceWidth * scale));
  const height = Math.max(1, Math.round(sourceHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;

  const context = canvas.getContext('2d');

  if (!context) {
    throw new Error('Canvas is not available in this browser.');
  }

  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.drawImage(source, 0, 0, width, height);

  if ('close' in source && typeof source.close === 'function') {
    source.close();
  }

  return canvas;
}

function releaseCanvas(canvas: HTMLCanvasElement) {
  canvas.width = 0;
  canvas.height = 0;
}

function downloadFile(file: File) {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/* -------------------------------------------------------------------------- */
/*  Face detection                                                            */
/* -------------------------------------------------------------------------- */

type Region = { x: number; y: number; w: number; h: number };

function calculateIoU(a: Box, b: Box): number {
  const x1 = Math.max(a[0], b[0]);
  const y1 = Math.max(a[1], b[1]);
  const x2 = Math.min(a[0] + a[2], b[0] + b[2]);
  const y2 = Math.min(a[1] + a[3], b[1] + b[3]);

  const intersection = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  const union = a[2] * a[3] + b[2] * b[3] - intersection;

  return union > 0 ? intersection / union : 0;
}

function isSameFace(a: Box, b: Box): boolean {
  if (calculateIoU(a, b) > 0.3) return true;

  const aCx = a[0] + a[2] / 2;
  const aCy = a[1] + a[3] / 2;
  const bCx = b[0] + b[2] / 2;
  const bCy = b[1] + b[3] / 2;

  const aCenterInB =
    aCx >= b[0] && aCx <= b[0] + b[2] && aCy >= b[1] && aCy <= b[1] + b[3];
  const bCenterInA =
    bCx >= a[0] && bCx <= a[0] + a[2] && bCy >= a[1] && bCy <= a[1] + a[3];

  const areaA = a[2] * a[3];
  const areaB = b[2] * b[3];
  const sizeRatio = Math.min(areaA, areaB) / Math.max(areaA, areaB);

  return aCenterInB && bCenterInA && sizeRatio > 0.35;
}

function buildRegions(width: number, height: number, mode: ScanMode): Region[] {
  const regions: Region[] = [{ x: 0, y: 0, w: width, h: height }];

  if (mode === 'full') return regions;

  const grid = mode === 'grid2' ? 2 : 3;
  const tileRatio = mode === 'grid2' ? 0.6 : 0.45;

  const tileW = Math.round(width * tileRatio);
  const tileH = Math.round(height * tileRatio);

  for (let gy = 0; gy < grid; gy++) {
    for (let gx = 0; gx < grid; gx++) {
      regions.push({
        x: Math.round(((width - tileW) * gx) / (grid - 1)),
        y: Math.round(((height - tileH) * gy) / (grid - 1)),
        w: tileW,
        h: tileH,
      });
    }
  }

  return regions;
}

/**
 * Scans the full image and (optionally) overlapping tiles. Faces cut by an
 * artificial tile edge are dropped, because half a face gives a bad embedding.
 */
async function detectFaces(
  human: HumanInstance,
  work: HTMLCanvasElement,
  mode: ScanMode,
  minFacePx: number = MIN_FACE_PX
): Promise<{ faces: DetectedFace[]; skippedSmall: number }> {
  const width = work.width;
  const height = work.height;

  const regions = buildRegions(width, height, mode);
  const found: DetectedFace[] = [];

  const scratch = document.createElement('canvas');

  try {
    for (let i = 0; i < regions.length; i++) {
      const region = regions[i];
      const isFull = i === 0;

      let input: HTMLCanvasElement = work;

      if (!isFull) {
        scratch.width = region.w;
        scratch.height = region.h;

        const context = scratch.getContext('2d');
        if (!context) continue;

        context.clearRect(0, 0, region.w, region.h);
        context.drawImage(
          work,
          region.x,
          region.y,
          region.w,
          region.h,
          0,
          0,
          region.w,
          region.h
        );

        input = scratch;
      }

      const result = await human.detect(input);

      const edgeMargin = Math.max(6, 0.02 * Math.min(region.w, region.h));

      for (const face of result.face || []) {
        if (!face.embedding || face.embedding.length === 0) continue;
        if (!face.box || face.box.length < 4) continue;

        const score = Number(face.score || face.boxScore || 0);
        if (score < MIN_DETECTION_SCORE) continue;

        const [lx, ly, lw, lh] = face.box as number[];
        if (lw <= 0 || lh <= 0) continue;

        if (!isFull) {
          const touchesLeft = lx < edgeMargin && region.x > 0;
          const touchesTop = ly < edgeMargin && region.y > 0;
          const touchesRight =
            lx + lw > region.w - edgeMargin && region.x + region.w < width - 1;
          const touchesBottom =
            ly + lh > region.h - edgeMargin && region.y + region.h < height - 1;

          if (touchesLeft || touchesTop || touchesRight || touchesBottom) {
            continue;
          }
        }

        const box: Box = [region.x + lx, region.y + ly, lw, lh];

        if (box[0] < 0 || box[1] < 0 || box[0] >= width || box[1] >= height) {
          continue;
        }

        const candidate: DetectedFace = {
          embedding: new Float32Array(face.embedding as ArrayLike<number>),
          box,
          score,
        };

        const duplicateIndex = found.findIndex((existing) =>
          isSameFace(existing.box, candidate.box)
        );

        if (duplicateIndex === -1) {
          found.push(candidate);
        } else if (candidate.score > found[duplicateIndex].score) {
          found[duplicateIndex] = candidate;
        }
      }

      await nextFrame();
    }
  } finally {
    releaseCanvas(scratch);
  }

  const faces = found.filter(
    (face) => Math.min(face.box[2], face.box[3]) >= minFacePx
  );

  return { faces, skippedSmall: found.length - faces.length };
}

/* -------------------------------------------------------------------------- */
/*  Similarity + grouping                                                     */
/* -------------------------------------------------------------------------- */

function cosineSimilarity(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;

  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }

  if (!normA || !normB) return 0;

  return dot / Math.sqrt(normA * normB);
}

function getSimilarity(
  human: HumanInstance,
  a: Float32Array,
  b: Float32Array
): number {
  if (!a.length || a.length !== b.length) return 0;

  let score = NaN;

  try {
    if (typeof human.match?.similarity === 'function') {
      score = human.match.similarity(a, b);
    }
  } catch (error) {
    console.warn('Human similarity failed, using cosine instead:', error);
  }

  if (!Number.isFinite(score)) {
    score = cosineSimilarity(a, b);
  }

  return Math.max(0, Math.min(1, score));
}

function buildPersonGroups(
  human: HumanInstance,
  photos: PhotoResult[],
  threshold: number
): PersonGroup[] {
  const candidates = photos.flatMap((photo) =>
    photo.faces.map((face) => ({ photo, face }))
  );

  const quality = (item: { face: FaceRecord }) =>
    item.face.detectionScore * item.face.box[2] * item.face.box[3];

  candidates.sort((a, b) => quality(b) - quality(a));

  const groups: PersonGroup[] = [];

  for (const candidate of candidates) {
    let bestGroupIndex = -1;
    let bestGroupScore = -1;

    for (let i = 0; i < groups.length; i++) {
      const group = groups[i];

      if (group.faces.some((item) => item.photo.id === candidate.photo.id)) {
        continue;
      }

      const scores = group.faces
        .map(({ face }) =>
          getSimilarity(human, candidate.face.embedding, face.embedding)
        )
        .sort((a, b) => b - a);

      const topScores = scores.slice(0, Math.min(3, scores.length));
      const bestScore = topScores[0] ?? 0;
      const topAverage =
        topScores.reduce((sum, score) => sum + score, 0) /
        Math.max(1, topScores.length);

      const groupScore = bestScore * 0.7 + topAverage * 0.3;

      if (
        bestScore >= threshold &&
        topAverage >= threshold - 0.1 &&
        groupScore > bestGroupScore
      ) {
        bestGroupScore = groupScore;
        bestGroupIndex = i;
      }
    }

    if (bestGroupIndex >= 0) {
      groups[bestGroupIndex].faces.push(candidate);
    } else {
      groups.push({
        id: `person-${groups.length}`,
        faces: [candidate],
        representative: candidate,
      });
    }
  }

  for (const group of groups) {
    group.representative = [...group.faces].sort(
      (a, b) => quality(b) - quality(a)
    )[0];
  }

  return groups.sort((a, b) => b.faces.length - a.faces.length);
}

/* -------------------------------------------------------------------------- */
/*  Small UI pieces                                                           */
/* -------------------------------------------------------------------------- */

const FOCUS =
  'focus:outline-none focus-visible:ring-2 focus-visible:ring-[#f2c14e] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0d0c10]';

function ApertureIcon({ className = 'h-9 w-9' }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} fill="none" aria-hidden>
      <circle cx="16" cy="16" r="14" stroke="#f2c14e" strokeWidth="1.5" />
      <path
        d="M16 2l5 9M29 11l-10 2M26 25l-7-7M11 29l3-10M3 21l9-4M6 7l8 6"
        stroke="#f2c14e"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

function Icon({ name, className = 'h-4 w-4' }: { name: string; className?: string }) {
  const paths: Record<string, string> = {
    upload: 'M12 16V4m0 0l-4 4m4-4l4 4M4 20h16',
    camera:
      'M4 8h3l2-3h6l2 3h3v11H4V8zm8 9a3.5 3.5 0 100-7 3.5 3.5 0 000 7z',
    close: 'M6 6l12 12M18 6L6 18',
    left: 'M15 5l-7 7 7 7',
    right: 'M9 5l7 7-7 7',
    download: 'M12 4v11m0 0l-4-4m4 4l4-4M5 20h14',
    check: 'M5 12l5 5L20 7',
    gear: 'M12 15a3 3 0 100-6 3 3 0 000 6zm7.4-3a7.4 7.4 0 00-.1-1.2l2-1.5-2-3.4-2.3.9a7 7 0 00-2-1.2L14.6 3h-4l-.4 2.6a7 7 0 00-2 1.2l-2.3-.9-2 3.4 2 1.5a7.4 7.4 0 000 2.4l-2 1.5 2 3.4 2.3-.9a7 7 0 002 1.2l.4 2.6h4l.4-2.6a7 7 0 002-1.2l2.3.9 2-3.4-2-1.5c.1-.4.1-.8.1-1.2z',
    expand: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
    user: 'M12 12a4 4 0 100-8 4 4 0 000 8zm-7 9a7 7 0 0114 0',
  };

  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d={paths[name]} />
    </svg>
  );
}

function Dropzone({
  title,
  hint,
  disabled,
  multiple = true,
  capture,
  onFiles,
  compact,
}: {
  title: string;
  hint: string;
  disabled?: boolean;
  multiple?: boolean;
  capture?: 'user';
  onFiles: (files: FileList | null) => void;
  compact?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);

  return (
    <div
      onDragOver={(event) => {
        event.preventDefault();
        if (!disabled) setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        event.preventDefault();
        setOver(false);
        if (!disabled) onFiles(event.dataTransfer.files);
      }}
      className={`rounded-2xl border border-dashed transition-colors ${
        over
          ? 'border-[#f2c14e] bg-[#f2c14e]/10'
          : 'border-white/15 bg-white/[0.02]'
      } ${disabled ? 'opacity-40' : ''}`}
    >
      <button
        type="button"
        disabled={disabled}
        onClick={() => inputRef.current?.click()}
        className={`flex w-full flex-col items-center justify-center gap-2 rounded-2xl px-4 text-center ${
          compact ? 'py-4' : 'py-8'
        } ${FOCUS} disabled:cursor-not-allowed`}
      >
        <span className="grid h-10 w-10 place-items-center rounded-full bg-white/5 text-[#f2c14e]">
          <Icon name={capture ? 'camera' : 'upload'} className="h-5 w-5" />
        </span>
        <span className="text-sm font-medium text-[#f3eee6]">{title}</span>
        <span className="text-xs text-[#9a93a3]">{hint}</span>
      </button>

      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        multiple={multiple}
        capture={capture}
        disabled={disabled}
        className="sr-only"
        onChange={(event) => {
          onFiles(event.target.files);
          event.target.value = '';
        }}
      />
    </div>
  );
}

function PhotoWithBoxes({
  photo,
  maxHeight,
  highlightFaceId,
  onlyFaceId,
}: {
  photo: PhotoResult;
  maxHeight: number;
  highlightFaceId?: string;
  onlyFaceId?: string;
}) {
  const width = photo.workWidth || 1;
  const height = photo.workHeight || 1;
  const aspect = width / height;

  return (
    <div className="flex justify-center rounded-xl bg-black">
      <div
        className="relative overflow-hidden rounded-xl"
        style={{
          aspectRatio: String(aspect),
          width: `min(100%, ${Math.round(maxHeight * aspect)}px)`,
        }}
      >
        <img
          src={photo.preview}
          alt={photo.file.name}
          className="absolute inset-0 h-full w-full object-fill"
        />

        <svg
          className="absolute inset-0 h-full w-full"
          viewBox={`0 0 ${width} ${height}`}
          preserveAspectRatio="none"
        >
          {photo.faces
            .filter((face) => !onlyFaceId || face.id === onlyFaceId)
            .map((face) => {
              const isHighlight = face.id === highlightFaceId;

              return (
                <rect
                  key={face.id}
                  x={face.box[0]}
                  y={face.box[1]}
                  width={face.box[2]}
                  height={face.box[3]}
                  rx={6}
                  fill="none"
                  stroke={isHighlight ? '#f2c14e' : '#60a5fa'}
                  strokeWidth={isHighlight ? 3 : 2}
                  vectorEffect="non-scaling-stroke"
                />
              );
            })}
        </svg>
      </div>
    </div>
  );
}

// Portrait crop around the matched face, cut with CSS only.
function PersonCrop({ photo, face }: { photo: PhotoResult; face: FaceRecord }) {
  const W = photo.workWidth || 1;
  const H = photo.workHeight || 1;
  const [bx, by, bw, bh] = face.box;

  const ratio = 0.8;

  let cropH = bh * 3.2;
  let cropW = cropH * ratio;

  if (cropW < bw * 2) {
    cropW = bw * 2;
    cropH = cropW / ratio;
  }
  if (cropW > W) {
    cropW = W;
    cropH = cropW / ratio;
  }
  if (cropH > H) {
    cropH = H;
    cropW = cropH * ratio;
  }

  const cx = bx + bw / 2;
  const cy = by + bh * 0.55;

  const rx = Math.max(0, Math.min(W - cropW, cx - cropW / 2));
  const ry = Math.max(0, Math.min(H - cropH, cy - cropH / 2));

  return (
    <div
      className="relative w-full overflow-hidden bg-black"
      style={{ aspectRatio: '4 / 5' }}
    >
      <img
        src={photo.preview}
        alt={photo.file.name}
        style={{
          position: 'absolute',
          maxWidth: 'none',
          width: `${(W / cropW) * 100}%`,
          height: `${(H / cropH) * 100}%`,
          left: `${(-rx / cropW) * 100}%`,
          top: `${(-ry / cropH) * 100}%`,
        }}
      />
    </div>
  );
}

function PersonAvatar({
  photo,
  face,
  size = 104,
  ring = 'border-white/15',
}: {
  photo: PhotoResult;
  face: FaceRecord;
  size?: number;
  ring?: string;
}) {
  const W = photo.workWidth || 1;
  const H = photo.workHeight || 1;
  const [bx, by, bw, bh] = face.box;

  const cropSize = Math.min(Math.max(bw, bh) * 2.2, W, H);
  const cx = bx + bw / 2;
  const cy = by + bh * 0.48;
  const left = Math.max(0, Math.min(W - cropSize, cx - cropSize / 2));
  const top = Math.max(0, Math.min(H - cropSize, cy - cropSize / 2));

  return (
    <div
      className={`overflow-hidden rounded-full border-2 bg-[#16141b] ${ring}`}
      style={{ width: size, height: size, flex: '0 0 auto' }}
    >
      <img
        src={photo.preview}
        alt="Detected person"
        className="max-w-none"
        style={{
          width: `${(W / cropSize) * 100}%`,
          height: `${(H / cropSize) * 100}%`,
          marginLeft: `${(-left / cropSize) * 100}%`,
          marginTop: `${(-top / cropSize) * 100}%`,
        }}
      />
    </div>
  );
}

function MatchCard({
  item,
  strongAt,
  showScore,
  onOpen,
  onConfirm,
  onReject,
  onUndoConfirm,
}: {
  item: MatchResult;
  strongAt: number;
  showScore: boolean;
  onOpen: (item: MatchResult) => void;
  onConfirm: (item: MatchResult) => void;
  onReject: (item: MatchResult) => void;
  onUndoConfirm: (item: MatchResult) => void;
}) {
  const { photo, score, bestFaceId, viaExpansion, tier, confirmed } = item;
  const face = photo.faces.find((f) => f.id === bestFaceId);

  const badge = confirmed
    ? { text: 'Confirmed by you', cls: 'bg-emerald-400 text-emerald-950' }
    : tier === 'found'
      ? score >= strongAt
        ? { text: 'Strong match', cls: 'bg-emerald-400/90 text-emerald-950' }
        : { text: 'Good match', cls: 'bg-emerald-400/70 text-emerald-950' }
      : tier === 'possible'
        ? { text: 'Needs your check', cls: 'bg-sky-300 text-sky-950' }
        : { text: 'Not a match', cls: 'bg-white/20 text-white' };

  return (
    <div className="group min-w-0 overflow-hidden rounded-2xl border border-white/10 bg-[#16141b]">
      <div className="relative">
        {face ? (
          <button
            type="button"
            onClick={() => onOpen(item)}
            aria-label={`Open ${photo.file.name}`}
            className={`block w-full ${FOCUS}`}
          >
            <PersonCrop photo={photo} face={face} />
          </button>
        ) : (
          <div className="flex aspect-[4/5] items-center justify-center bg-black px-3 text-center text-sm text-red-400">
            No face could be scanned in this photo
          </div>
        )}

        <span
          className={`pointer-events-none absolute left-2 top-2 rounded-full px-2.5 py-1 text-[11px] font-semibold ${badge.cls}`}
        >
          {badge.text}
        </span>

        {face && (
          <span className="pointer-events-none absolute bottom-2 right-2 grid h-8 w-8 place-items-center rounded-full bg-black/60 text-white opacity-0 backdrop-blur transition-opacity group-hover:opacity-100">
            <Icon name="expand" />
          </span>
        )}
      </div>

      <div className="p-3">
        {showScore && (
          <p className="mb-2 text-xs tabular-nums text-[#9a93a3]">
            Score {(score * 100).toFixed(0)}%
            {viaExpansion ? ' (through a similar photo)' : ''}
          </p>
        )}

        {tier === 'possible' && face && (
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => onConfirm(item)}
              className={`rounded-lg bg-[#f2c14e] px-2 py-2 text-xs font-semibold text-[#1a1405] ${FOCUS}`}
            >
              Yes, it&apos;s me
            </button>
            <button
              type="button"
              onClick={() => onReject(item)}
              className={`rounded-lg border border-white/15 px-2 py-2 text-xs font-semibold text-[#f3eee6] hover:bg-white/5 ${FOCUS}`}
            >
              Not me
            </button>
          </div>
        )}

        {confirmed && (
          <button
            type="button"
            onClick={() => onUndoConfirm(item)}
            className={`w-full rounded-lg border border-white/15 px-2 py-2 text-xs font-semibold text-[#cfc8d6] hover:bg-white/5 ${FOCUS}`}
          >
            Undo
          </button>
        )}

        {tier === 'found' && !confirmed && ALLOW_DOWNLOAD && (
          <button
            type="button"
            onClick={() => downloadFile(photo.file)}
            className={`flex w-full items-center justify-center gap-2 rounded-lg border border-white/15 px-2 py-2 text-xs font-semibold text-[#f3eee6] hover:bg-white/5 ${FOCUS}`}
          >
            <Icon name="download" className="h-3.5 w-3.5" />
            Save photo
          </button>
        )}

        <p className="mt-2 truncate text-[11px] text-[#6f6878]">
          {photo.file.name}
        </p>

        {photo.error && (
          <p className="mt-1 text-xs text-red-400">{photo.error}</p>
        )}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Page                                                                      */
/* -------------------------------------------------------------------------- */

export default function FaceRecognitionTest() {
  const humanRef = useRef<HumanInstance | null>(null);
  const busyRef = useRef(false);
  const sourcesRef = useRef<{ file: File; preview: string }[]>([]);
  const selfiesRef = useRef<SelfieInfo[]>([]);

  const [photos, setPhotos] = useState<PhotoResult[]>([]);
  const [selfies, setSelfies] = useState<SelfieInfo[]>([]);

  const [peopleThreshold, setPeopleThreshold] = useState(0.72);
  const [selectedPersonId, setSelectedPersonId] = useState<string | null>(null);

  // Client choices (session only). confirmed: photoId -> face id.
  const [confirmed, setConfirmed] = useState<Record<string, string>>({});
  const [rejected, setRejected] = useState<Record<string, true>>({});

  // Photographer settings (fixed for the client).
  const [foundThreshold, setFoundThreshold] = useState(DEFAULT_FOUND_THRESHOLD);
  const [possibleThreshold, setPossibleThreshold] = useState(
    DEFAULT_POSSIBLE_THRESHOLD
  );
  const [minFacePx, setMinFacePx] = useState(DEFAULT_MIN_FACE_PX);
  const [detectionSize, setDetectionSize] = useState(DEFAULT_DETECTION_SIZE);
  const [scanMode, setScanMode] = useState<ScanMode>(DEFAULT_SCAN_MODE);
  const [autoExpand, setAutoExpand] = useState(true);
  const [showScores, setShowScores] = useState(false);
  const [showOthers, setShowOthers] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [tab, setTab] = useState<Tab>('found');
  const [lightbox, setLightbox] = useState<{
    ids: string[];
    index: number;
  } | null>(null);

  const [status, setStatus] = useState('Loading face recognition model...');
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState<Progress>({
    done: 0,
    total: 0,
    etaSec: 0,
  });
  const [initialized, setInitialized] = useState(false);
  const [initError, setInitError] = useState(false);
  const [humanInfo, setHumanInfo] = useState<{
    backend: string;
    detectorModel: string;
  } | null>(null);
  const [embeddingLength, setEmbeddingLength] = useState(0);

  /* ----------------------------- initialization ---------------------------- */

  useEffect(() => {
    let active = true;

    getHuman()
      .then((info) => {
        if (!active) return;

        humanRef.current = info.human;

        setHumanInfo({
          backend: info.backend,
          detectorModel: info.detectorModel,
        });
        setInitialized(true);
        setStatus('Ready. Add the gallery photos to begin.');
      })
      .catch((error) => {
        console.error('Human initialization failed:', error);

        if (!active) return;

        setInitialized(false);
        setInitError(true);
        setStatus(
          error instanceof Error
            ? `Model loading failed: ${error.message}`
            : 'Model loading failed. Check your internet connection.'
        );
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    return () => {
      sourcesRef.current.forEach((source) => URL.revokeObjectURL(source.preview));
    };
  }, []);

  useEffect(() => {
    selfiesRef.current = selfies;
  }, [selfies]);

  useEffect(() => {
    return () => {
      selfiesRef.current.forEach((s) => {
        if (s.preview) URL.revokeObjectURL(s.preview);
      });
    };
  }, []);

  /* ------------------------------- scanning -------------------------------- */

  async function runScan() {
    const human = humanRef.current;
    const sources = sourcesRef.current;

    if (!human || !sources.length || busyRef.current) return;

    busyRef.current = true;
    setLoading(true);
    setProgress({ done: 0, total: sources.length, etaSec: 0 });

    const results: PhotoResult[] = [];
    const scanStart = performance.now();

    try {
      for (let i = 0; i < sources.length; i++) {
        const { file, preview } = sources[i];

        setStatus(`Scanning photo ${i + 1} of ${sources.length}`);

        if (i > 0) {
          const elapsed = performance.now() - scanStart;
          setProgress({
            done: i,
            total: sources.length,
            etaSec: Math.round(((elapsed / i) * (sources.length - i)) / 1000),
          });
        }

        await nextFrame();

        const startedAt = performance.now();

        try {
          const work = await fileToWorkCanvas(file, detectionSize);
          const workWidth = work.width;
          const workHeight = work.height;

          let detected: { faces: DetectedFace[]; skippedSmall: number };

          try {
            detected = await detectFaces(human, work, scanMode, minFacePx);
          } finally {
            releaseCanvas(work);
          }

          const { faces, skippedSmall } = detected;

          if (faces[0]) setEmbeddingLength(faces[0].embedding.length);

          results.push({
            id: `photo-${i}`,
            file,
            preview,
            workWidth,
            workHeight,
            skippedSmall,
            ms: performance.now() - startedAt,
            faces: faces.map((face, index) => ({
              id: `${i}-${index}`,
              embedding: face.embedding,
              box: face.box,
              detectionScore: face.score,
            })),
          });
        } catch (error) {
          console.error(`Failed to process ${file.name}:`, error);

          results.push({
            id: `photo-${i}`,
            file,
            preview,
            workWidth: 1,
            workHeight: 1,
            faces: [],
            skippedSmall: 0,
            ms: performance.now() - startedAt,
            error:
              error instanceof Error ? error.message : 'Processing failed.',
          });
        }
      }

      // Face ids can change after a re-scan, so old client choices are reset.
      setConfirmed({});
      setRejected({});
      setSelectedPersonId(null);
      setPhotos(results);

      // Selfies taken from old gallery faces would point at stale photos.
      setSelfies((old) => old.filter((s) => !s.fromFace));

      const totalFaces = results.reduce((sum, p) => sum + p.faces.length, 0);

      setStatus(
        `Done. ${results.length} photos scanned, ${totalFaces} faces found.`
      );
    } finally {
      setProgress({ done: sources.length, total: sources.length, etaSec: 0 });
      busyRef.current = false;
      setLoading(false);
    }
  }

  async function processPhotos(files: FileList | null) {
    if (!files || !humanRef.current || busyRef.current) return;

    const selected = Array.from(files).filter((file) =>
      file.type.startsWith('image/')
    );

    if (!selected.length) return;

    sourcesRef.current.forEach((source) => URL.revokeObjectURL(source.preview));

    sourcesRef.current = selected.map((file) => ({
      file,
      preview: URL.createObjectURL(file),
    }));

    setPhotos([]);

    await runScan();
  }

  async function processSelfies(files: FileList | null) {
    const human = humanRef.current;

    if (!files || !human || !photos.length || busyRef.current) return;

    const chosen = Array.from(files)
      .filter((file) => file.type.startsWith('image/'))
      .slice(0, Math.max(0, MAX_SELFIES - selfies.length));

    if (!chosen.length) {
      setStatus(
        `You can use up to ${MAX_SELFIES} selfies. Remove one to add another.`
      );
      return;
    }

    busyRef.current = true;
    setLoading(true);
    setProgress({ done: 0, total: 0, etaSec: 0 });

    const added: SelfieInfo[] = [];
    let rejectedCount = 0;

    try {
      for (let i = 0; i < chosen.length; i++) {
        setStatus(`Analyzing selfie ${i + 1} of ${chosen.length}...`);
        await nextFrame();

        try {
          const work = await fileToWorkCanvas(chosen[i], SELFIE_WORK_SIZE);

          let faces: DetectedFace[];

          try {
            ({ faces } = await detectFaces(human, work, 'full', minFacePx));

            if (!faces.length) {
              ({ faces } = await detectFaces(human, work, 'grid2', minFacePx));
            }
          } finally {
            releaseCanvas(work);
          }

          if (!faces.length) {
            rejectedCount++;
            continue;
          }

          const best = [...faces].sort(
            (a, b) => b.box[2] * b.box[3] - a.box[2] * a.box[3]
          )[0];

          added.push({
            id: `selfie-${Date.now()}-${i}`,
            preview: URL.createObjectURL(chosen[i]),
            embedding: best.embedding,
            faceCount: faces.length,
            score: best.score,
          });
        } catch (error) {
          console.error('Selfie processing failed:', error);
          rejectedCount++;
        }
      }

      if (added.length) {
        setSelfies((old) => [...old, ...added]);
        setTab('found');
      }

      setStatus(
        rejectedCount
          ? `${added.length} selfie(s) added. ${rejectedCount} had no usable face. Use a clear, well-lit photo.`
          : `${added.length} selfie(s) added.`
      );
    } finally {
      busyRef.current = false;
      setLoading(false);
    }
  }

  // Use a face from the gallery as the search identity (no selfie needed).
  function searchAsPerson(group: PersonGroup) {
    if (selfies.length >= MAX_SELFIES) {
      setStatus(
        `You can use up to ${MAX_SELFIES} photos of one person. Remove one first.`
      );
      return;
    }

    const { photo, face } = group.representative;

    setSelfies((old) => [
      ...old,
      {
        id: `gallery-${group.id}-${Date.now()}`,
        preview: '',
        embedding: face.embedding,
        faceCount: 1,
        score: face.detectionScore,
        fromFace: { photo, face },
      },
    ]);

    setTab('found');
  }

  function removeSelfie(id: string) {
    setSelfies((old) => {
      const target = old.find((s) => s.id === id);
      if (target?.preview) URL.revokeObjectURL(target.preview);
      return old.filter((s) => s.id !== id);
    });
  }

  /* --------------------------- client decisions ---------------------------- */

  function confirmMatch(item: MatchResult) {
    setConfirmed((old) => ({ ...old, [item.photo.id]: item.bestFaceId }));
    setRejected((old) => {
      const next = { ...old };
      delete next[item.photo.id];
      return next;
    });
  }

  function undoConfirm(item: MatchResult) {
    setConfirmed((old) => {
      const next = { ...old };
      delete next[item.photo.id];
      return next;
    });
  }

  function rejectMatch(item: MatchResult) {
    setRejected((old) => ({ ...old, [item.photo.id]: true }));
  }

  /* ------------------------------- matching -------------------------------- */

  const baseScores = useMemo<number[][]>(() => {
    const human = humanRef.current;

    if (!selfies.length || !human) return [];

    return photos.map((photo) =>
      photo.faces.map((face) =>
        Math.max(
          ...selfies.map((selfie) =>
            getSimilarity(human, selfie.embedding, face.embedding)
          )
        )
      )
    );
  }, [photos, selfies]);

  const matches = useMemo<MatchResult[]>(() => {
    const human = humanRef.current;

    if (!human || !selfies.length || baseScores.length !== photos.length) {
      return [];
    }

    type Ref = {
      photoIndex: number;
      embedding: Float32Array;
      score: number;
      discount: number;
    };

    const confirmedRefs: Ref[] = [];

    photos.forEach((photo, photoIndex) => {
      const faceId = confirmed[photo.id];
      if (!faceId) return;

      const face = photo.faces.find((f) => f.id === faceId);
      if (!face) return;

      confirmedRefs.push({
        photoIndex,
        embedding: face.embedding,
        score: 1,
        discount: CONFIRMED_EXPANSION_DISCOUNT,
      });
    });

    let autoRefs: Ref[] = [];

    if (autoExpand) {
      const strong = Math.min(0.95, foundThreshold + 0.05);

      photos.forEach((photo, photoIndex) => {
        if (confirmed[photo.id]) return;

        let bestIndex = -1;
        let best = 0;

        baseScores[photoIndex].forEach((score, faceIndex) => {
          if (score > best) {
            best = score;
            bestIndex = faceIndex;
          }
        });

        if (bestIndex >= 0 && best >= strong) {
          autoRefs.push({
            photoIndex,
            embedding: photo.faces[bestIndex].embedding,
            score: best,
            discount: AUTO_EXPANSION_DISCOUNT,
          });
        }
      });

      autoRefs = autoRefs
        .sort((a, b) => b.score - a.score)
        .slice(0, AUTO_EXPANSION_MAX_REFS);
    }

    const refs: Ref[] = [
      ...confirmedRefs.slice(0, CONFIRMED_EXPANSION_MAX_REFS),
      ...autoRefs,
    ];

    const results: MatchResult[] = photos.map((photo, photoIndex) => {
      if (!photo.faces.length) {
        return {
          photo,
          tier: 'other' as Tier,
          score: 0,
          bestFaceId: '',
          viaExpansion: false,
          confirmed: false,
        };
      }

      let bestBase = { faceId: '', score: -1 };
      let bestAny = { faceId: '', score: -1, viaExpansion: false };

      photo.faces.forEach((face, faceIndex) => {
        const base = baseScores[photoIndex][faceIndex] ?? 0;
        let expanded = 0;

        for (const ref of refs) {
          if (ref.photoIndex === photoIndex) continue;

          const value =
            getSimilarity(human, ref.embedding, face.embedding) * ref.discount;

          if (value > expanded) expanded = value;
        }

        if (base > bestBase.score) {
          bestBase = { faceId: face.id, score: base };
        }

        const any = Math.max(base, expanded);

        if (any > bestAny.score) {
          bestAny = {
            faceId: face.id,
            score: any,
            viaExpansion: expanded > base,
          };
        }
      });

      const confirmedFaceId = confirmed[photo.id];

      if (confirmedFaceId && photo.faces.some((f) => f.id === confirmedFaceId)) {
        const confirmedIndex = photo.faces.findIndex(
          (f) => f.id === confirmedFaceId
        );

        return {
          photo,
          tier: 'found' as Tier,
          score: baseScores[photoIndex][confirmedIndex] ?? 0,
          bestFaceId: confirmedFaceId,
          viaExpansion: false,
          confirmed: true,
        };
      }

      if (bestBase.score >= foundThreshold) {
        return {
          photo,
          tier: 'found' as Tier,
          score: bestBase.score,
          bestFaceId: bestBase.faceId,
          viaExpansion: false,
          confirmed: false,
        };
      }

      if (bestAny.score >= possibleThreshold) {
        return {
          photo,
          tier: 'possible' as Tier,
          score: bestAny.score,
          bestFaceId: bestAny.faceId,
          viaExpansion: bestAny.viaExpansion,
          confirmed: false,
        };
      }

      return {
        photo,
        tier: 'other' as Tier,
        score: Math.max(0, bestAny.score),
        bestFaceId: bestAny.faceId,
        viaExpansion: false,
        confirmed: false,
      };
    });

    return results.sort((a, b) => b.score - a.score);
  }, [
    photos,
    selfies,
    baseScores,
    autoExpand,
    foundThreshold,
    possibleThreshold,
    confirmed,
  ]);

  const personGroups = useMemo(() => {
    const human = humanRef.current;
    if (!human || !photos.length) return [];
    return buildPersonGroups(human, photos, peopleThreshold);
  }, [photos, peopleThreshold, initialized]);

  const selectedPerson =
    personGroups.find((group) => group.id === selectedPersonId) ?? null;

  const totalFaces = photos.reduce((sum, p) => sum + p.faces.length, 0);
  const totalSkipped = photos.reduce((sum, p) => sum + p.skippedSmall, 0);
  const noFaceCount = photos.filter((p) => p.faces.length === 0).length;
  const avgMs = photos.length
    ? photos.reduce((sum, p) => sum + p.ms, 0) / photos.length
    : 0;

  const foundMatches = matches.filter((item) => item.tier === 'found');
  const possibleMatches = matches.filter(
    (item) => item.tier === 'possible' && !rejected[item.photo.id]
  );
  const hiddenCount = matches.filter(
    (item) => item.tier === 'possible' && rejected[item.photo.id]
  ).length;
  const otherMatches = matches.filter((item) => item.tier === 'other');

  const strongAt = Math.min(0.95, foundThreshold + 0.1);

  /* ------------------------------- tabs ------------------------------------ */

  const availableTabs: { id: Tab; label: string; count: number }[] = [];

  if (selfies.length) {
    availableTabs.push({
      id: 'found',
      label: 'Your photos',
      count: foundMatches.length,
    });

    if (possibleMatches.length) {
      availableTabs.push({
        id: 'possible',
        label: 'Is this you?',
        count: possibleMatches.length,
      });
    }
  }

  if (photos.length) {
    availableTabs.push({
      id: 'people',
      label: 'People in gallery',
      count: personGroups.length,
    });
  }

  if (selfies.length && showOthers && otherMatches.length) {
    availableTabs.push({
      id: 'other',
      label: 'Not a match',
      count: otherMatches.length,
    });
  }

  const activeTab: Tab | null = availableTabs.some((t) => t.id === tab)
    ? tab
    : (availableTabs[0]?.id ?? null);

  /* ------------------------------ lightbox --------------------------------- */

  const lightboxItem = lightbox
    ? (matches.find((m) => m.photo.id === lightbox.ids[lightbox.index]) ?? null)
    : null;

  function openLightbox(list: MatchResult[], item: MatchResult) {
    const ids = list.map((m) => m.photo.id);
    setLightbox({ ids, index: Math.max(0, ids.indexOf(item.photo.id)) });
  }

  function stepLightbox(delta: number) {
    setLightbox((old) => {
      if (!old || !old.ids.length) return old;
      const index = (old.index + delta + old.ids.length) % old.ids.length;
      return { ...old, index };
    });
  }

  useEffect(() => {
    if (!lightbox) return;

    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') setLightbox(null);
      if (event.key === 'ArrowLeft') stepLightbox(-1);
      if (event.key === 'ArrowRight') stepLightbox(1);
    }

    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKey);

    return () => {
      document.body.style.overflow = '';
      window.removeEventListener('keydown', onKey);
    };
  }, [lightbox !== null]);

  // Close the viewer if the photo left the list (for example after "Not me").
  useEffect(() => {
    if (lightbox && !lightboxItem) setLightbox(null);
  }, [lightbox, lightboxItem]);

  async function downloadAllFound() {
    for (const item of foundMatches) {
      downloadFile(item.photo.file);
      await new Promise((resolve) => setTimeout(resolve, 350));
    }
  }

  function confirmAllPossible() {
    setConfirmed((old) => {
      const next = { ...old };
      possibleMatches.forEach((item) => {
        next[item.photo.id] = item.bestFaceId;
      });
      return next;
    });
  }

  /* ----------------------------- progress UI ------------------------------- */

  const percent = progress.total
    ? Math.round((progress.done / progress.total) * 100)
    : 0;

  const step = !photos.length ? 1 : !selfies.length ? 2 : 3;

  const steps = [
    { label: 'Gallery photos', done: photos.length > 0 },
    { label: 'Your selfie', done: selfies.length > 0 },
    { label: 'Your photos', done: selfies.length > 0 && !loading },
  ];

  /* --------------------------------- UI ------------------------------------ */

  const gridCls =
    'mt-5 grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 lg:grid-cols-4';

  const renderCards = (list: MatchResult[]) => (
    <div className={gridCls}>
      {list.map((item) => (
        <MatchCard
          key={item.photo.id}
          item={item}
          strongAt={strongAt}
          showScore={showScores}
          onOpen={(clicked) => openLightbox(list, clicked)}
          onConfirm={confirmMatch}
          onReject={rejectMatch}
          onUndoConfirm={undoConfirm}
        />
      ))}
    </div>
  );

  return (
    <main className="min-h-screen bg-[#0d0c10] px-4 py-6 text-[#f3eee6] antialiased md:px-10 md:py-10">
      <style>{`
        @media (prefers-reduced-motion: reduce) {
          * { animation: none !important; transition: none !important; }
        }
      `}</style>

      <div className="mx-auto max-w-6xl space-y-8">
        {/* ------------------------------ header ----------------------------- */}
        <header className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-4">
            <ApertureIcon className="mt-1 h-10 w-10 shrink-0" />
            <div>
              <p className="text-sm font-medium text-[#f2c14e]">Hafash Lab</p>
              <h1 className="mt-1 font-serif text-4xl tracking-tight md:text-6xl">
                Find your photos
              </h1>
              <p className="mt-3 max-w-xl text-sm leading-relaxed text-[#9a93a3] md:text-base">
                Add a selfie and we pick you out of the gallery. Everything
                runs on your device, so your face never leaves it.
              </p>
            </div>
          </div>

          {SHOW_PHOTOGRAPHER_PANEL && (
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              aria-label="Photographer settings"
              className={`grid h-10 w-10 shrink-0 place-items-center rounded-full border border-white/15 text-[#cfc8d6] hover:bg-white/5 ${FOCUS}`}
            >
              <Icon name="gear" className="h-5 w-5" />
            </button>
          )}
        </header>

        {/* ------------------------------ stepper ---------------------------- */}
        <nav aria-label="Progress">
          <ol className="grid grid-cols-3 gap-2 md:gap-4">
            {steps.map((item, index) => {
              const number = index + 1;
              const current = number === step;

              return (
                <li
                  key={item.label}
                  className={`flex items-center gap-3 rounded-xl border px-3 py-3 transition-colors ${
                    current
                      ? 'border-[#f2c14e]/60 bg-[#f2c14e]/[0.07]'
                      : 'border-white/10 bg-white/[0.02]'
                  }`}
                >
                  <span
                    className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs font-semibold ${
                      item.done
                        ? 'bg-[#f2c14e] text-[#1a1405]'
                        : current
                          ? 'border border-[#f2c14e] text-[#f2c14e]'
                          : 'border border-white/20 text-[#6f6878]'
                    }`}
                  >
                    {item.done ? <Icon name="check" className="h-3.5 w-3.5" /> : number}
                  </span>
                  <span
                    className={`hidden text-sm font-medium sm:block ${
                      current || item.done ? 'text-[#f3eee6]' : 'text-[#6f6878]'
                    }`}
                  >
                    {item.label}
                  </span>
                </li>
              );
            })}
          </ol>
        </nav>

        {/* ------------------------------ status ----------------------------- */}
        <section
          aria-live="polite"
          className="rounded-2xl border border-white/10 bg-[#16141b] p-4 md:p-5"
        >
          <div className="flex items-center gap-3">
            <span
              className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                initError
                  ? 'bg-red-400'
                  : loading || !initialized
                    ? 'animate-pulse bg-[#f2c14e]'
                    : 'bg-emerald-400'
              }`}
            />
            <p className="text-sm font-medium">{status}</p>
          </div>

          {loading && progress.total > 0 && (
            <div className="mt-4">
              <div className="h-1.5 overflow-hidden rounded-full bg-white/10">
                <div
                  className="h-full rounded-full bg-[#f2c14e] transition-[width] duration-300"
                  style={{ width: `${percent}%` }}
                />
              </div>
              <p className="mt-2 text-xs tabular-nums text-[#9a93a3]">
                {percent}%
                {progress.etaSec > 0 ? ` · about ${progress.etaSec}s left` : ''}
                {' · '}keep this page open
              </p>
            </div>
          )}

          {initError && (
            <button
              type="button"
              onClick={() => window.location.reload()}
              className={`mt-4 rounded-lg border border-white/15 px-3 py-2 text-xs font-semibold hover:bg-white/5 ${FOCUS}`}
            >
              Reload and try again
            </button>
          )}
        </section>

        {/* ----------------------------- inputs ------------------------------ */}
        <section className="grid gap-4 md:grid-cols-2">
          <div className="rounded-2xl border border-white/10 bg-[#16141b] p-5">
            <h2 className="text-lg font-semibold">Gallery photos</h2>
            <p className="mt-1 text-sm text-[#9a93a3]">
              In Hafash this step is replaced by the photographer&apos;s
              gallery. Photos with many people are supported.
            </p>

            <div className="mt-4">
              <Dropzone
                title={photos.length ? 'Choose a different set' : 'Drop photos here or browse'}
                hint="JPG, PNG or WebP"
                disabled={!initialized || loading}
                onFiles={processPhotos}
                compact={photos.length > 0}
              />
            </div>

            {photos.length > 0 && (
              <div className="mt-4 grid grid-cols-3 gap-2 text-center">
                {[
                  { value: photos.length, label: 'photos' },
                  { value: totalFaces, label: 'faces' },
                  { value: personGroups.length, label: 'people' },
                ].map((stat) => (
                  <div
                    key={stat.label}
                    className="rounded-xl bg-white/[0.04] px-2 py-3"
                  >
                    <p className="text-xl font-semibold tabular-nums">
                      {stat.value}
                    </p>
                    <p className="text-xs text-[#9a93a3]">{stat.label}</p>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-white/10 bg-[#16141b] p-5">
            <h2 className="text-lg font-semibold">Your selfie</h2>
            <p className="mt-1 text-sm text-[#9a93a3]">
              Add up to {MAX_SELFIES} photos of yourself: straight on, slightly
              turned, in different light. More angles find more photos.
            </p>

            <div className="mt-4 grid grid-cols-2 gap-3">
              <Dropzone
                title="Upload selfie"
                hint="From your gallery"
                disabled={
                  !initialized ||
                  loading ||
                  !photos.length ||
                  selfies.length >= MAX_SELFIES
                }
                onFiles={processSelfies}
                compact
              />
              <Dropzone
                title="Take a selfie"
                hint="Use your camera"
                capture="user"
                multiple={false}
                disabled={
                  !initialized ||
                  loading ||
                  !photos.length ||
                  selfies.length >= MAX_SELFIES
                }
                onFiles={processSelfies}
                compact
              />
            </div>

            {!photos.length && initialized && (
              <p className="mt-3 text-xs text-[#6f6878]">
                Add the gallery photos first.
              </p>
            )}

            {selfies.length > 0 && (
              <div className="mt-4 flex flex-wrap gap-3">
                {selfies.map((item, index) => (
                  <div key={item.id} className="relative">
                    {item.fromFace ? (
                      <PersonAvatar
                        photo={item.fromFace.photo}
                        face={item.fromFace.face}
                        size={72}
                        ring="border-[#f2c14e]"
                      />
                    ) : (
                      <img
                        src={item.preview}
                        alt={`Selfie ${index + 1}`}
                        className="h-[72px] w-[72px] rounded-full border-2 border-[#f2c14e] object-cover"
                      />
                    )}

                    <button
                      type="button"
                      aria-label={`Remove selfie ${index + 1}`}
                      onClick={() => removeSelfie(item.id)}
                      className={`absolute -right-1 -top-1 grid h-6 w-6 place-items-center rounded-full bg-[#2a2630] text-white ${FOCUS}`}
                    >
                      <Icon name="close" className="h-3 w-3" />
                    </button>

                    {item.faceCount > 1 && (
                      <p className="mt-1 w-[72px] text-[10px] leading-tight text-[#f2c14e]">
                        {item.faceCount} faces, biggest one used
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* ----------------------------- results ----------------------------- */}
        {photos.length > 0 && (
          <section className="rounded-2xl border border-white/10 bg-[#16141b] p-4 md:p-6">
            {selfies.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-4">
                  <div className="flex -space-x-3">
                    {selfies.slice(0, 4).map((item, index) =>
                      item.fromFace ? (
                        <PersonAvatar
                          key={item.id}
                          photo={item.fromFace.photo}
                          face={item.fromFace.face}
                          size={56}
                          ring="border-[#16141b]"
                        />
                      ) : (
                        <img
                          key={item.id}
                          src={item.preview}
                          alt={`Searched person ${index + 1}`}
                          className="h-14 w-14 rounded-full border-2 border-[#16141b] object-cover"
                        />
                      )
                    )}
                  </div>

                  <div className="min-w-0">
                    <h2 className="font-serif text-2xl tracking-tight md:text-3xl">
                      {foundMatches.length > 0
                        ? `You are in ${foundMatches.length} ${
                            foundMatches.length === 1 ? 'photo' : 'photos'
                          }`
                        : 'No sure matches yet'}
                    </h2>
                    <p className="text-sm text-[#9a93a3]">
                      {possibleMatches.length > 0
                        ? `${possibleMatches.length} more might be you. `
                        : ''}
                      {matches.length} photos checked.
                    </p>
                  </div>
                </div>

                {ALLOW_DOWNLOAD && foundMatches.length > 0 && (
                  <button
                    type="button"
                    onClick={downloadAllFound}
                    className={`flex items-center gap-2 rounded-full bg-[#f2c14e] px-5 py-2.5 text-sm font-semibold text-[#1a1405] ${FOCUS}`}
                  >
                    <Icon name="download" />
                    Save all {foundMatches.length}
                  </button>
                )}
              </div>
            )}

            {/* tabs */}
            <div
              role="tablist"
              aria-label="Results"
              className={`flex flex-wrap gap-2 ${selfies.length ? 'mt-6' : ''}`}
            >
              {availableTabs.map((item) => {
                const active = item.id === activeTab;

                return (
                  <button
                    key={item.id}
                    role="tab"
                    type="button"
                    aria-selected={active}
                    onClick={() => setTab(item.id)}
                    className={`rounded-full px-4 py-2 text-sm font-medium transition-colors ${FOCUS} ${
                      active
                        ? 'bg-[#f3eee6] text-[#0d0c10]'
                        : 'border border-white/15 text-[#cfc8d6] hover:bg-white/5'
                    }`}
                  >
                    {item.label}
                    <span
                      className={`ml-2 tabular-nums ${
                        active ? 'text-[#0d0c10]/60' : 'text-[#6f6878]'
                      }`}
                    >
                      {item.count}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* found */}
            {activeTab === 'found' && (
              <div role="tabpanel">
                {foundMatches.length > 0 ? (
                  renderCards(foundMatches)
                ) : (
                  <div className="mt-5 rounded-xl bg-white/[0.04] p-6 text-center">
                    <p className="font-medium">We could not find you yet.</p>
                    <p className="mt-1 text-sm text-[#9a93a3]">
                      {possibleMatches.length > 0
                        ? 'Check the "Is this you?" tab, or add another selfie in good light.'
                        : 'Add another selfie with a clear, well-lit face, or pick yourself in "People in gallery".'}
                    </p>
                  </div>
                )}
              </div>
            )}

            {/* possible */}
            {activeTab === 'possible' && (
              <div role="tabpanel">
                <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
                  <p className="max-w-xl text-sm text-[#9a93a3]">
                    These are side-on, blurred or far-away photos. Tap &quot;Yes,
                    it&apos;s me&quot; and the photo moves to Your photos. Every
                    confirmation also helps us find more.
                  </p>

                  <button
                    type="button"
                    onClick={confirmAllPossible}
                    className={`rounded-full border border-white/15 px-4 py-2 text-xs font-semibold hover:bg-white/5 ${FOCUS}`}
                  >
                    All of these are me
                  </button>
                </div>

                {renderCards(possibleMatches)}

                {hiddenCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setRejected({})}
                    className={`mt-5 rounded-lg border border-white/15 px-3 py-2 text-xs font-semibold text-[#cfc8d6] hover:bg-white/5 ${FOCUS}`}
                  >
                    {hiddenCount} hidden {hiddenCount === 1 ? 'photo' : 'photos'}:
                    show again
                  </button>
                )}
              </div>
            )}

            {/* other */}
            {activeTab === 'other' && (
              <div role="tabpanel">{renderCards(otherMatches)}</div>
            )}

            {/* people */}
            {activeTab === 'people' && (
              <div role="tabpanel">
                {selectedPerson ? (
                  <div className="mt-5">
                    <button
                      type="button"
                      onClick={() => setSelectedPersonId(null)}
                      className={`flex items-center gap-1 rounded-full border border-white/15 px-3 py-2 text-sm text-[#cfc8d6] hover:bg-white/5 ${FOCUS}`}
                    >
                      <Icon name="left" className="h-4 w-4" />
                      All people
                    </button>

                    <div className="mt-5 flex flex-wrap items-center justify-between gap-4">
                      <div className="flex items-center gap-4">
                        <PersonAvatar
                          photo={selectedPerson.representative.photo}
                          face={selectedPerson.representative.face}
                          size={76}
                        />
                        <div>
                          <h3 className="font-semibold">Person</h3>
                          <p className="text-sm text-[#9a93a3]">
                            Seen in {selectedPerson.faces.length}{' '}
                            {selectedPerson.faces.length === 1
                              ? 'photo'
                              : 'photos'}
                          </p>
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={selfies.length >= MAX_SELFIES || loading}
                        onClick={() => searchAsPerson(selectedPerson)}
                        className={`flex items-center gap-2 rounded-full bg-[#f2c14e] px-5 py-2.5 text-sm font-semibold text-[#1a1405] disabled:opacity-40 ${FOCUS}`}
                      >
                        <Icon name="user" />
                        This is me, find my photos
                      </button>
                    </div>

                    <div className={gridCls}>
                      {selectedPerson.faces.map(({ photo, face }) => (
                        <div
                          key={`${photo.id}-${face.id}`}
                          className="min-w-0 overflow-hidden rounded-2xl border border-white/10 bg-[#0d0c10]"
                        >
                          <PersonCrop photo={photo} face={face} />
                          <p className="truncate p-2 text-xs text-[#9a93a3]">
                            {photo.file.name}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : personGroups.length > 0 ? (
                  <div className="mt-5">
                    <p className="max-w-xl text-sm text-[#9a93a3]">
                      Everyone we spotted in the gallery. Tap yourself to see
                      all your photos, no selfie needed.
                    </p>

                    <div className="mt-5 grid grid-cols-2 gap-x-3 gap-y-5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
                      {personGroups.map((group, index) => (
                        <button
                          key={group.id}
                          type="button"
                          onClick={() => setSelectedPersonId(group.id)}
                          className={`flex min-w-0 flex-col items-center gap-2 rounded-xl p-2 text-center hover:bg-white/5 ${FOCUS}`}
                        >
                          <PersonAvatar
                            photo={group.representative.photo}
                            face={group.representative.face}
                          />
                          <span className="text-sm font-medium">
                            Person {index + 1}
                          </span>
                          <span className="text-xs text-[#9a93a3]">
                            {group.faces.length}{' '}
                            {group.faces.length === 1 ? 'photo' : 'photos'}
                          </span>
                        </button>
                      ))}
                    </div>

                    <label className="mt-6 block max-w-md text-xs text-[#9a93a3]">
                      Grouping strictness: {(peopleThreshold * 100).toFixed(0)}%
                      <input
                        type="range"
                        min="0.55"
                        max="0.90"
                        step="0.01"
                        value={peopleThreshold}
                        onChange={(event) => {
                          setPeopleThreshold(Number(event.target.value));
                          setSelectedPersonId(null);
                        }}
                        disabled={loading}
                        className="mt-2 w-full accent-[#f2c14e]"
                      />
                      <span className="mt-1 block">
                        Stricter may split one person into two groups. Looser
                        may merge different people.
                      </span>
                    </label>
                  </div>
                ) : (
                  <p className="mt-5 text-sm text-[#9a93a3]">
                    No faces found in these photos yet.
                  </p>
                )}
              </div>
            )}

            {noFaceCount > 0 && SHOW_PHOTOGRAPHER_PANEL && (
              <p className="mt-6 rounded-xl bg-white/[0.04] p-3 text-xs text-[#f2c14e]">
                {noFaceCount} {noFaceCount === 1 ? 'photo has' : 'photos have'} no
                face that could be scanned (too small, blurred or hidden), so
                {noFaceCount === 1 ? ' it' : ' they'} cannot be searched.
              </p>
            )}
          </section>
        )}

        <footer className="pb-6 text-xs leading-relaxed text-[#6f6878]">
          Prototype. Photos are processed in your browser and are not uploaded
          to Hafash storage by this page. Groups and confirmations are kept for
          this session only and reset when you reload. Face matching can make
          mistakes, so always check the results.
        </footer>
      </div>

      {/* ------------------------------ lightbox ----------------------------- */}
      {lightbox && lightboxItem && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Photo viewer"
          className="fixed inset-0 z-50 flex flex-col bg-black/90 backdrop-blur-md"
        >
          <div className="flex items-center justify-between gap-3 px-4 py-3">
            <p className="min-w-0 truncate text-sm text-[#cfc8d6]">
              {lightboxItem.photo.file.name}
              <span className="ml-3 tabular-nums text-[#6f6878]">
                {lightbox.index + 1} / {lightbox.ids.length}
              </span>
            </p>

            <div className="flex items-center gap-2">
              {ALLOW_DOWNLOAD && lightboxItem.tier === 'found' && (
                <button
                  type="button"
                  onClick={() => downloadFile(lightboxItem.photo.file)}
                  className={`flex items-center gap-2 rounded-full bg-[#f2c14e] px-4 py-2 text-xs font-semibold text-[#1a1405] ${FOCUS}`}
                >
                  <Icon name="download" className="h-3.5 w-3.5" />
                  Save
                </button>
              )}

              <button
                type="button"
                onClick={() => setLightbox(null)}
                aria-label="Close"
                className={`grid h-9 w-9 place-items-center rounded-full border border-white/20 text-white hover:bg-white/10 ${FOCUS}`}
              >
                <Icon name="close" />
              </button>
            </div>
          </div>

          <div className="relative flex min-h-0 flex-1 items-center justify-center px-3 md:px-16">
            {lightbox.ids.length > 1 && (
              <>
                <button
                  type="button"
                  onClick={() => stepLightbox(-1)}
                  aria-label="Previous photo"
                  className={`absolute left-2 z-10 grid h-11 w-11 place-items-center rounded-full bg-black/60 text-white hover:bg-white/20 md:left-5 ${FOCUS}`}
                >
                  <Icon name="left" className="h-5 w-5" />
                </button>
                <button
                  type="button"
                  onClick={() => stepLightbox(1)}
                  aria-label="Next photo"
                  className={`absolute right-2 z-10 grid h-11 w-11 place-items-center rounded-full bg-black/60 text-white hover:bg-white/20 md:right-5 ${FOCUS}`}
                >
                  <Icon name="right" className="h-5 w-5" />
                </button>
              </>
            )}

            <div className="w-full max-w-4xl">
              <PhotoWithBoxes
                photo={lightboxItem.photo}
                maxHeight={620}
                highlightFaceId={lightboxItem.bestFaceId}
                onlyFaceId={lightboxItem.bestFaceId}
              />
            </div>
          </div>

          <div className="flex min-h-[64px] items-center justify-center gap-3 px-4 py-3">
            {lightboxItem.tier === 'possible' && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    confirmMatch(lightboxItem);
                    stepLightbox(1);
                  }}
                  className={`rounded-full bg-[#f2c14e] px-6 py-2.5 text-sm font-semibold text-[#1a1405] ${FOCUS}`}
                >
                  Yes, it&apos;s me
                </button>
                <button
                  type="button"
                  onClick={() => rejectMatch(lightboxItem)}
                  className={`rounded-full border border-white/25 px-6 py-2.5 text-sm font-semibold text-white hover:bg-white/10 ${FOCUS}`}
                >
                  Not me
                </button>
              </>
            )}

            {lightboxItem.confirmed && (
              <p className="text-sm text-emerald-300">You confirmed this photo</p>
            )}
          </div>
        </div>
      )}

      {/* --------------------------- photographer drawer ---------------------- */}
      {SHOW_PHOTOGRAPHER_PANEL && settingsOpen && (
        <div className="fixed inset-0 z-40 flex justify-end">
          <button
            type="button"
            aria-label="Close settings"
            onClick={() => setSettingsOpen(false)}
            className="absolute inset-0 bg-black/60"
          />

          <aside className="relative h-full w-full max-w-md overflow-y-auto border-l border-white/10 bg-[#13111a] p-5">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-lg font-semibold">Photographer settings</h2>
                <p className="text-xs text-[#9a93a3]">
                  The client does not see this.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                aria-label="Close settings"
                className={`grid h-9 w-9 place-items-center rounded-full border border-white/15 hover:bg-white/5 ${FOCUS}`}
              >
                <Icon name="close" />
              </button>
            </div>

            <p className="mt-4 rounded-xl bg-white/[0.04] p-3 text-xs tabular-nums text-[#9a93a3]">
              {initialized && humanInfo
                ? `Backend ${humanInfo.backend} · Detector ${humanInfo.detectorModel}` +
                  (embeddingLength ? ` · Embedding ${embeddingLength}` : '')
                : 'Initializing model...'}
              {photos.length > 0 &&
                ` · ${totalFaces} faces · ${totalSkipped} tiny skipped · ${(
                  avgMs / 1000
                ).toFixed(1)}s per photo`}
            </p>

            <div className="mt-5 grid grid-cols-2 gap-3">
              <label className="text-xs text-[#9a93a3]">
                Detection size
                <select
                  value={detectionSize}
                  disabled={loading}
                  onChange={(event) =>
                    setDetectionSize(Number(event.target.value))
                  }
                  className="mt-1 block w-full rounded-lg border border-white/10 bg-[#1d1a25] px-2 py-2 text-sm text-white"
                >
                  {DETECTION_SIZES.map((size) => (
                    <option key={size} value={size}>
                      {size}px
                    </option>
                  ))}
                </select>
              </label>

              <label className="text-xs text-[#9a93a3]">
                Scan mode
                <select
                  value={scanMode}
                  disabled={loading}
                  onChange={(event) =>
                    setScanMode(event.target.value as ScanMode)
                  }
                  className="mt-1 block w-full rounded-lg border border-white/10 bg-[#1d1a25] px-2 py-2 text-sm text-white"
                >
                  {SCAN_MODES.map((mode) => (
                    <option key={mode.value} value={mode.value}>
                      {mode.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <label className="mt-3 block text-xs text-[#9a93a3]">
              Smallest face to scan
              <select
                value={minFacePx}
                disabled={loading}
                onChange={(event) => setMinFacePx(Number(event.target.value))}
                className="mt-1 block w-full rounded-lg border border-white/10 bg-[#1d1a25] px-2 py-2 text-sm text-white"
              >
                {MIN_FACE_OPTIONS.map((size) => (
                  <option key={size} value={size}>
                    {size}px{' '}
                    {size <= 24
                      ? '(finds more, more mistakes)'
                      : size >= 48
                        ? '(safer, misses small faces)'
                        : ''}
                  </option>
                ))}
              </select>
            </label>

            <button
              type="button"
              disabled={!initialized || loading || !sourcesRef.current.length}
              onClick={() => {
                setSettingsOpen(false);
                runScan();
              }}
              className={`mt-4 w-full rounded-lg bg-[#f2c14e] px-4 py-2.5 text-sm font-semibold text-[#1a1405] disabled:opacity-40 ${FOCUS}`}
            >
              Re-scan same photos with these settings
            </button>

            <p className="mt-7 text-xs text-[#9a93a3]">
              Your photos: direct selfie match at or above{' '}
              {(foundThreshold * 100).toFixed(0)}%
            </p>
            <input
              type="range"
              min="0.30"
              max="0.95"
              step="0.01"
              value={foundThreshold}
              onChange={(event) => {
                const value = Number(event.target.value);
                setFoundThreshold(value);
                if (value < possibleThreshold) setPossibleThreshold(value);
              }}
              className="mt-1 w-full accent-emerald-400"
            />

            <p className="mt-3 text-xs text-[#9a93a3]">
              Is this you?: possible matches at or above{' '}
              {(possibleThreshold * 100).toFixed(0)}%
            </p>
            <input
              type="range"
              min="0.25"
              max="0.95"
              step="0.01"
              value={possibleThreshold}
              onChange={(event) =>
                setPossibleThreshold(
                  Math.min(Number(event.target.value), foundThreshold)
                )
              }
              className="mt-1 w-full accent-sky-300"
            />

            {[
              {
                checked: autoExpand,
                set: setAutoExpand,
                label: 'Smart expansion (adds extra matches to "Is this you?" only)',
              },
              {
                checked: showScores,
                set: setShowScores,
                label: 'Show scores on cards',
              },
              {
                checked: showOthers,
                set: setShowOthers,
                label: 'Show photos that are not a match',
              },
            ].map((option) => (
              <label
                key={option.label}
                className="mt-4 flex items-start gap-2 text-sm text-[#cfc8d6]"
              >
                <input
                  type="checkbox"
                  checked={option.checked}
                  onChange={(event) => option.set(event.target.checked)}
                  className="mt-1 accent-[#f2c14e]"
                />
                {option.label}
              </label>
            ))}

            {photos.length > 0 && (
              <div className="mt-8">
                <h3 className="text-sm font-semibold">Detected faces</h3>
                <p className="mt-1 text-xs text-[#9a93a3]">
                  Blue boxes are the faces used for matching. Faces under{' '}
                  {minFacePx}px are skipped because they cause false matches.
                </p>

                <div className="mt-4 grid grid-cols-2 gap-3">
                  {photos.map((photo) => (
                    <div key={photo.id} className="min-w-0">
                      <PhotoWithBoxes photo={photo} maxHeight={160} />
                      <p className="mt-1 truncate text-xs">{photo.file.name}</p>
                      <p className="text-xs text-sky-300">
                        {photo.faces.length} faces
                        {photo.skippedSmall > 0
                          ? ` (+${photo.skippedSmall} too small)`
                          : ''}
                      </p>
                      {photo.error && (
                        <p className="text-xs text-red-400">{photo.error}</p>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </aside>
        </div>
      )}
    </main>
  );
}