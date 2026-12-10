'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from 'react';
import { createPortal } from 'react-dom';
import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  startAfter,
  writeBatch,
  type CollectionReference,
  type DocumentData,
  type Firestore,
  type QueryDocumentSnapshot,
  type QuerySnapshot,
} from 'firebase/firestore';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  ImagePlus,
  Loader2,
  ScanFace,
  ShieldCheck,
  Sparkles,
  Wrench,
  X,
} from 'lucide-react';

/* -------------------------------------------------------------------------- */
/*  Types                                                                     */
/* -------------------------------------------------------------------------- */

type Props = {
  galleryId: string;
  firestore: Firestore;
  isOwner: boolean;
  user?: unknown;
  // Modal visibility is controlled by the gallery page ("Find my photos" button).
  open: boolean;
  onClose: () => void;
  // Tells the page how many photos were found (for a badge on the button).
  onCountChange?: (count: number) => void;
  // false for galleries where download is off or a watermark is on.
  // Also controls the Save / Download all buttons of this panel.
  canOpenOriginal?: boolean;
  requireConsent?: boolean;
  prewarm?: boolean;
  onIndexProgress?: (remaining: number, working: boolean) => void;
};

type HumanFace = {
  embedding?: number[] | Float32Array;
  box?: number[];
  score?: number;
  boxScore?: number;
};

type HumanApi = {
  load: () => Promise<void>;
  detect: (input: HTMLCanvasElement) => Promise<{ face?: HumanFace[] }>;
  match?: { similarity?: (a: ArrayLike<number>, b: ArrayLike<number>) => number };
  tf?: { getBackend?: () => string };
};

type CandidateKind = 'preview' | 'thumbnail' | 'original';
export type Candidate = { url: string; kind: CandidateKind };

export type GalleryPhoto = {
  id: string;
  name: string;
  url: string;
  thumbUrl: string;
  previewUrl: string; // good quality, small size: what the results show
  candidates: Candidate[];
  rev: string;
};

export type FieldReport = {
  total: number;
  withPreview: number;
  withThumbnail: number;
  originalOnly: number;
  previewFields: string[];
  thumbnailFields: string[];
};

export type PhotoList = { photos: GalleryPhoto[]; report: FieldReport };

export type Box = [number, number, number, number];

export type FaceEmbedding = {
  embedding: Float32Array;
  area: number;
  box: Box;
  score: number;
  crop?: string;
  stableId: string;
};

export type Indexed = {
  faces: FaceEmbedding[];
  deep: boolean;
  rev: string;
  w: number;
  h: number;
  src: string;
};

export type ScanOut = { faces: FaceEmbedding[]; w: number; h: number; src: string };

export type Similarity = {
  fast: boolean;
  score: (a: ArrayLike<number>, b: ArrayLike<number>) => number;
  atLeast: (a: ArrayLike<number>, b: ArrayLike<number>, min: number) => number;
};

type Match = {
  photo: GalleryPhoto;
  score: number;
  tier: 'found' | 'maybe';
  focus?: [number, number];
};
type Progress = { done: number; total: number; failed: number; label: string };

type JobEvent = {
  type: 'photo';
  photo: GalleryPhoto;
  faces: FaceEmbedding[];
  w: number;
  h: number;
};

type IndexJob = {
  controller: AbortController;
  listeners: Set<(event: JobEvent) => void>;
  photos: GalleryPhoto[] | null;
  stats: { failed: number };
  promise: Promise<void>;
};

type Releasable = { width: number; height: number };

// One face found in an uploaded photo (the picker shows its crop).
type FaceChoice = { id: string; crop: string; embedding: Float32Array; area: number };
type ChooseItem = { thumb: string; faces: FaceChoice[]; picked: string | null };
type ChooseState = { items: ChooseItem[]; auto: FaceChoice[]; note: string };
type DownloadState = { done: number; total: number; label: string };

declare global {
  interface Window {
    Human?: { Human?: new (config: Record<string, unknown>) => HumanApi };
  }
}

/* -------------------------------------------------------------------------- */
/*  Settings                                                                  */
/* -------------------------------------------------------------------------- */

const R2_PUBLIC_BASE = 'https://cdn.hafash.pk';
const HUMAN_SCRIPT = '/libs/human.js';
const MODEL_BASE = 'https://vladmandic.github.io/human-models/models/';
const BACK_DETECTOR = 'blazeface-back.json';

const PAGE_SIZE = 300;
const MAX_SELFIES = 3;
const MIN_DETECTION_SCORE = 0.4;
const PAGE_SHOWN = 36;
const LIVE_PUBLISH_MS = 150;
const DETECT_TIMEOUT_MS = 20_000;

/* ---- Matching (tune on real faces; every value is a similarity 0..1) ----
 *
 *  1. Every real face of the gallery is compared with the uploaded face(s): "direct".
 *     Only the FACE counts, so clothes, hair style or background do not matter.
 *  2. Neighbour check (only for borderline faces): the same person's other faces in
 *     the gallery vouch for a face. If they match you too, a face that is a little
 *     below the line is lifted (side views, far away). If they clearly do NOT match
 *     you, the face is a look-alike and is pushed down. Faces with too few
 *     neighbours are judged by their direct score alone, never punished.
 *  3. The owner can switch Looser / Balanced / Stricter in Photographer tools.
 */
const SURE_SCORE = 0.8; // this close to the photo: always yours
const FOUND_MIN = 0.6; // the best face must reach this, otherwise nothing is "found"
const FINAL_MIN = 0.6; // lowest score (after the neighbour check) that counts as found
const LIFT_FROM = 0.54; // faces below this direct score are never lifted
const MAYBE_MIN = 0.47; // below this a face is ignored completely
const STRONG_SKIP = 0.72; // this clear faces need no neighbour check
const NEIGH_SIM = 0.5; // two faces this similar count as "the same person"
const NEIGH_K = 6; // how many neighbours are asked
const NEIGH_MIN = 3; // fewer neighbours than this = no verdict
const SUPPORT_OK = 0.5; // neighbours this good lift a borderline face
const SUPPORT_LOW = 0.38; // neighbours this bad = look-alike
const LIFT = 0.05;
const LOOKALIKE_PENALTY = 0.08;
const MAX_VERDICTS = 400; // neighbour checks per search (keeps big galleries fast)
const MIN_GALLERY_SCORE = 0.6; // detector confidence: lower = probably not a real face
const SELFIE_AGREE = 0.45; // extra photos must look like the first one
const STRICT_STEP = 0.03; // Looser / Stricter moves every threshold by this much

// Small / blurry faces are less reliable, so they must match more clearly.
const MIN_FACE_REL = 0.02; // face smaller than this (vs the longest side) is ignored
const TINY_FACE_REL = 0.03;
const TINY_FACE_EXTRA = 0.1;
const SMALL_FACE_REL = 0.05;
const SMALL_FACE_EXTRA = 0.05;

// Uploaded photo: faces smaller than this are background people.
const SELFIE_MIN_REL = 0.06;
// The biggest face wins automatically when it is this much bigger than the next one.
const SELFIE_DOMINANT = 2.2;

const MIN_USABLE_SIDE = 800;
const PHOTO_LIST_MAX_AGE_MS = 30_000;

const MAX_CACHED_GALLERIES = 2;
const MAX_CACHED_FACES = 20000;

type Tuning = { ahead: number; fastSide: number; zipBytes: number };

function getTuning(): Tuning {
  const nav =
    typeof navigator === 'undefined'
      ? undefined
      : (navigator as Navigator & { deviceMemory?: number });

  const lowEnd =
    !!nav &&
    ((nav.deviceMemory !== undefined && nav.deviceMemory <= 4) ||
      /Android|iPhone|iPad|Mobile/i.test(nav.userAgent));

  // zipBytes: one zip file is closed once it holds about this much (memory safety).
  return lowEnd
    ? { ahead: 2, fastSide: 896, zipBytes: 200 * 1024 * 1024 }
    : { ahead: 4, fastSide: 960, zipBytes: 700 * 1024 * 1024 };
}

/* -------------------------------------------------------------------------- */
/*  Photo document fields                                                     */
/* -------------------------------------------------------------------------- */

function publicR2Url(key: string): string {
  return `${R2_PUBLIC_BASE}/${key
    .split('/')
    .map((part) => encodeURIComponent(part))
    .join('/')}`;
}

function getPhotoUrl(data: DocumentData): string {
  const existing = data.masterUrl || data.url || data.downloadUrl;
  if (typeof existing === 'string' && existing) return existing;
  if (typeof data.storageKey === 'string' && data.storageKey) {
    return publicR2Url(data.storageKey);
  }
  return '';
}

const VIDEO_EXT = /\.(mp4|mov|webm|m4v|avi|mkv)(\?|$)/i;

export function isImageRecord(data: DocumentData): boolean {
  const type = String(data.contentType || data.mimeType || data.type || '').toLowerCase();
  const name = String(data.fileName || data.name || data.originalName || '').toLowerCase();

  if (type.startsWith('video/')) return false;
  if (type && !type.startsWith('image/')) return false;
  if (VIDEO_EXT.test(name)) return false;

  return true;
}

// Fields that hold the original / download copy are never scan candidates.
const ORIGINAL_FIELD = /(master|original|download|raw|storagekey)/i;
const PREVIEW_ORDER = ['medium', 'preview', 'display', 'large', 'web', 'optimi', 'resized', 'mid'];
const THUMB_ORDER = ['thumb', 'small', 'mini', 'tiny'];

function looksLikeUrl(value: string): boolean {
  return /^https?:\/\//i.test(value);
}

// Finds every string field that points at an image: full URLs, and storage keys
// (fields ending in Key / Path) which are turned into public R2 URLs.
function collectImageFields(data: DocumentData): { field: string; url: string }[] {
  const found: { field: string; url: string }[] = [];

  const visit = (obj: DocumentData, prefix: string, depth: number) => {
    for (const [name, value] of Object.entries(obj)) {
      const field = prefix ? `${prefix}.${name}` : name;

      if (typeof value === 'string' && value) {
        if (looksLikeUrl(value)) found.push({ field, url: value });
        else if (/(key|path)$/i.test(name) && value.includes('/')) {
          found.push({ field, url: publicR2Url(value) });
        }
      } else if (
        depth < 1 &&
        value &&
        typeof value === 'object' &&
        !Array.isArray(value) &&
        typeof (value as { toMillis?: unknown }).toMillis !== 'function'
      ) {
        visit(value as DocumentData, field, depth + 1);
      }
    }
  };

  visit(data, '', 0);
  return found;
}

function rank(field: string, order: string[]): number {
  const lower = field.toLowerCase();
  const index = order.findIndex((word) => lower.includes(word));
  return index === -1 ? order.length : index;
}

function stampOf(value: unknown): string {
  if (value && typeof (value as { toMillis?: unknown }).toMillis === 'function') {
    return String((value as { toMillis: () => number }).toMillis());
  }
  return value === undefined || value === null ? '' : String(value);
}

export function classifyPhotoDoc(data: DocumentData): {
  url: string;
  thumbUrl: string;
  previewUrl: string;
  candidates: Candidate[];
  rev: string;
  previewFields: string[];
  thumbnailFields: string[];
} {
  const url = getPhotoUrl(data);
  const fields = collectImageFields(data).filter(
    (item) => item.url !== url && !ORIGINAL_FIELD.test(item.field)
  );

  const previews = fields
    .filter((item) => /(preview|medium|display|web|optimi[sz]ed|resized|large|mid)/i.test(item.field))
    .sort((a, b) => rank(a.field, PREVIEW_ORDER) - rank(b.field, PREVIEW_ORDER));

  const thumbs = fields
    .filter(
      (item) =>
        /(thumb|small|tiny|mini)/i.test(item.field) &&
        !previews.some((p) => p.field === item.field)
    )
    .sort((a, b) => rank(a.field, THUMB_ORDER) - rank(b.field, THUMB_ORDER));

  const seen = new Set<string>();
  const candidates: Candidate[] = [];

  const add = (candidateUrl: string, kind: CandidateKind) => {
    if (!candidateUrl || seen.has(candidateUrl)) return;
    seen.add(candidateUrl);
    candidates.push({ url: candidateUrl, kind });
  };

  previews.forEach((item) => add(item.url, 'preview'));
  thumbs.forEach((item) => add(item.url, 'thumbnail'));
  add(url, 'original');

  const stamp = [data.updatedAt, data.size, data.etag].map(stampOf).join(':');

  return {
    url,
    thumbUrl: thumbs[0]?.url || previews[0]?.url || url,
    previewUrl: previews[0]?.url || thumbs[0]?.url || url,
    candidates,
    rev: `${url}|${candidates.map((c) => c.url).join(',')}|${stamp}`,
    previewFields: previews.map((item) => item.field),
    thumbnailFields: thumbs.map((item) => item.field),
  };
}

/* -------------------------------------------------------------------------- */
/*  Session caches (module level, memory only, never persisted)               */
/* -------------------------------------------------------------------------- */

let scriptPromise: Promise<void> | null = null;
let humanPromise: Promise<HumanApi> | null = null;

const indexCache = new Map<string, Map<string, Indexed>>();
const photoListCache = new Map<string, { at: number; list: PhotoList }>();
let cachedFaces = 0;
let indexVersion = 0;

export function getIndexVersion(): number {
  return indexVersion;
}

export function cachedFaceTotal(): number {
  return cachedFaces;
}

function dropIndex(galleryId: string) {
  indexVersion++;
  indexCache.get(galleryId)?.forEach((entry) => {
    cachedFaces -= entry.faces.length;
  });
  indexCache.delete(galleryId);
}

export function getIndex(galleryId: string): Map<string, Indexed> {
  const existing = indexCache.get(galleryId);

  if (existing) {
    // Mark as most recently used.
    indexCache.delete(galleryId);
    indexCache.set(galleryId, existing);
    return existing;
  }

  const created = new Map<string, Indexed>();
  indexCache.set(galleryId, created);

  while (indexCache.size > MAX_CACHED_GALLERIES) {
    const oldest = indexCache.keys().next().value as string | undefined;
    if (oldest === undefined) break;
    dropIndex(oldest);
    photoListCache.delete(oldest);
  }

  return created;
}

// Stores faces unless the memory cap is reached (the search still works).
export function remember(
  index: Map<string, Indexed>,
  id: string,
  entry: Indexed
): boolean {
  const delta = entry.faces.length - (index.get(id)?.faces.length ?? 0);
  if (cachedFaces + delta > MAX_CACHED_FACES) return false;
  index.set(id, entry);
  cachedFaces += delta;
  indexVersion++;
  return true;
}

function forget(index: Map<string, Indexed>, id: string) {
  const old = index.get(id);
  if (!old) return;
  cachedFaces -= old.faces.length;
  index.delete(id);
  indexVersion++;
}

export function clearGalleryCache(galleryId: string) {
  dropIndex(galleryId);
  photoListCache.delete(galleryId);
}

/* -------------------------------------------------------------------------- */
/*  Human model                                                               */
/* -------------------------------------------------------------------------- */

function loadScript(): Promise<void> {
  if (window.Human?.Human) return Promise.resolve();

  if (!scriptPromise) {
    scriptPromise = new Promise<void>((resolve, reject) => {
      const existing = document.querySelector<HTMLScriptElement>(
        `script[src="${HUMAN_SCRIPT}"]`
      );
      const script = existing ?? document.createElement('script');

      script.addEventListener(
        'load',
        () =>
          window.Human?.Human
            ? resolve()
            : reject(new Error('Human.js loaded, but its API was not found.')),
        { once: true }
      );
      script.addEventListener(
        'error',
        () =>
          reject(
            new Error(
              'Could not load /libs/human.js. Check that public/libs/human.js exists.'
            )
          ),
        { once: true }
      );

      if (!existing) {
        script.src = HUMAN_SCRIPT;
        script.async = true;
        document.head.appendChild(script);
      }
    }).catch((error) => {
      scriptPromise = null;
      throw error;
    });
  }

  return scriptPromise;
}

async function urlExists(url: string): Promise<boolean> {
  try {
    return (await fetch(url, { method: 'HEAD' })).ok;
  } catch {
    return false;
  }
}

function humanConfig(backend: string, detectorModel: string | null) {
  const detector: Record<string, unknown> = {
    rotation: true,
    maxDetected: 15,
    minConfidence: 0.3,
    iouThreshold: 0.2,
    scale: 1.0,
    skipFrames: 0,
    skipTime: 0,
  };

  // The "back" detector finds small / far faces in group photos much better.
  if (detectorModel) detector.modelPath = detectorModel;

  return {
    backend,
    modelBasePath: MODEL_BASE,
    debug: false,
    cacheModels: true,
    cacheSensitivity: 0,
    filter: { enabled: false },
    face: {
      enabled: true,
      detector,
      mesh: { enabled: true, skipFrames: 0, skipTime: 0 },
      description: { enabled: true, minConfidence: 0.1, skipFrames: 0, skipTime: 0 },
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

function getHuman(): Promise<HumanApi> {
  if (!humanPromise) {
    humanPromise = (async () => {
      await loadScript();

      const HumanCtor = window.Human?.Human;
      if (!HumanCtor) throw new Error('Human.js constructor is unavailable.');

      const detectorModel = (await urlExists(MODEL_BASE + BACK_DETECTOR))
        ? BACK_DETECTOR
        : null;

      let lastError: unknown = null;

      // Phones and low-memory devices try the CPU first (WebGL can crash there).
      const nav = navigator as Navigator & { deviceMemory?: number };
      const lowMemoryMobile =
        /Android|iPhone|iPad|iPod/i.test(nav.userAgent) ||
        (nav.deviceMemory !== undefined && nav.deviceMemory <= 4);

      const backends = lowMemoryMobile ? ['cpu', 'webgl'] : ['webgl', 'cpu'];

      for (const backend of backends) {
        try {
          const human = new HumanCtor(humanConfig(backend, detectorModel));
          await human.load();

          const warm = document.createElement('canvas');
          warm.width = 64;
          warm.height = 64;
          await human.detect(warm);

          return human;
        } catch (error) {
          console.warn(`Human init failed on ${backend}:`, error);
          lastError = error;
        }
      }

      throw lastError instanceof Error
        ? lastError
        : new Error('Face recognition could not start on this device.');
    })().catch((error) => {
      humanPromise = null;
      throw error;
    });
  }

  return humanPromise;
}

/* -------------------------------------------------------------------------- */
/*  Helpers                                                                   */
/* -------------------------------------------------------------------------- */

function abortError() {
  return new DOMException('Search cancelled.', 'AbortError');
}

function throwIfAborted(signal: AbortSignal) {
  if (signal.aborted) {
    if (typeof signal.throwIfAborted === 'function') signal.throwIfAborted();
    throw abortError();
  }
}

function isAbort(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

function waitForPaint() {
  return new Promise<void>((resolve) => setTimeout(resolve, 0));
}

function releaseCanvas(canvas: Releasable) {
  canvas.width = 0;
  canvas.height = 0;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      const err = new Error('Face detection took too long on this device.');
      err.name = 'TimeoutError';
      reject(err);
    }, ms);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      }
    );
  });
}

// Small round picture of one face (used by the "which one is you?" picker and chips).
function cropFaceUrl(canvas: HTMLCanvasElement, box: Box, size = 120): string {
  try {
    const [x, y, w, h] = box;
    const side = Math.max(8, Math.min(Math.max(w, h) * 1.7, canvas.width, canvas.height));
    const sx = Math.max(0, Math.min(canvas.width - side, x + w / 2 - side / 2));
    const sy = Math.max(0, Math.min(canvas.height - side, y + h / 2 - side / 2));

    const out = document.createElement('canvas');
    out.width = size;
    out.height = size;

    const ctx = out.getContext('2d');
    if (!ctx) return '';

    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(canvas, sx, sy, side, side, 0, 0, size, size);
    const url = out.toDataURL('image/jpeg', 0.82);
    out.width = 0;
    return url;
  } catch {
    return '';
  }
}

/* -------------------------------------------------------------------------- */
/*  Downloads: one photo, or many photos as zip files                         */
/* -------------------------------------------------------------------------- */

async function fetchBlob(url: string, signal?: AbortSignal): Promise<Blob> {
  let lastError: unknown = null;

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetch(url, { mode: 'cors', credentials: 'omit', signal });
      if (!response.ok) throw new Error(`Download failed (${response.status}).`);
      return await response.blob();
    } catch (error) {
      if (isAbort(error)) throw error;
      lastError = error;
    }
  }

  throw lastError instanceof Error ? lastError : new Error('Download failed.');
}

function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

function extFromType(type: string): string {
  if (/jpe?g/i.test(type)) return '.jpg';
  if (/png/i.test(type)) return '.png';
  if (/webp/i.test(type)) return '.webp';
  if (/avif/i.test(type)) return '.avif';
  if (/heic|heif/i.test(type)) return '.heic';
  if (/gif/i.test(type)) return '.gif';
  return '.jpg';
}

function fileNameFor(photo: GalleryPhoto, blob: Blob): string {
  const raw = (photo.name || 'photo').replace(/[\\/:*?"<>|]+/g, '_').trim() || 'photo';
  return /\.[a-z0-9]{2,5}$/i.test(raw) ? raw : raw + extFromType(blob.type);
}

function uniqueName(name: string, used: Set<string>): string {
  if (!used.has(name)) {
    used.add(name);
    return name;
  }

  const dot = name.lastIndexOf('.');
  const base = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';

  for (let i = 2; ; i++) {
    const next = `${base} (${i})${ext}`;
    if (!used.has(next)) {
      used.add(next);
      return next;
    }
  }
}

// Zip without compression ("store"): photos are already compressed, so this is
// the fastest option. Each zip stays far below 4 GB, so no zip64 is needed.
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function buildZipBlob(files: { name: string; data: Uint8Array }[]): Blob {
  const encoder = new TextEncoder();
  const now = new Date();
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();

  const body: BlobPart[] = [];
  const central: BlobPart[] = [];
  let offset = 0;
  let centralSize = 0;

  for (const file of files) {
    const name = encoder.encode(file.name);
    const crc = crc32(file.data);
    const size = file.data.length;

    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true); // names are UTF-8
    local.setUint16(8, 0, true); // stored
    local.setUint16(10, time, true);
    local.setUint16(12, date, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, size, true);
    local.setUint32(22, size, true);
    local.setUint16(26, name.length, true);
    local.setUint16(28, 0, true);

    body.push(local.buffer, name as unknown as BlobPart, file.data as unknown as BlobPart);

    const entry = new DataView(new ArrayBuffer(46));
    entry.setUint32(0, 0x02014b50, true);
    entry.setUint16(4, 20, true);
    entry.setUint16(6, 20, true);
    entry.setUint16(8, 0x0800, true);
    entry.setUint16(10, 0, true);
    entry.setUint16(12, time, true);
    entry.setUint16(14, date, true);
    entry.setUint32(16, crc, true);
    entry.setUint32(20, size, true);
    entry.setUint32(24, size, true);
    entry.setUint16(28, name.length, true);
    entry.setUint32(42, offset, true);

    central.push(entry.buffer, name as unknown as BlobPart);

    offset += 30 + name.length + size;
    centralSize += 46 + name.length;
  }

  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);

  return new Blob([...body, ...central, end.buffer], { type: 'application/zip' });
}

/* -------------------------------------------------------------------------- */
/*  Gallery list (document-ID pagination, no orderBy)                         */
/* -------------------------------------------------------------------------- */

function buildReport(photos: GalleryPhoto[], previewFields: Set<string>, thumbFields: Set<string>): FieldReport {
  return {
    total: photos.length,
    withPreview: photos.filter((p) => p.candidates.some((c) => c.kind === 'preview')).length,
    withThumbnail: photos.filter((p) => p.candidates.some((c) => c.kind === 'thumbnail')).length,
    originalOnly: photos.filter((p) => p.candidates.length === 1).length,
    previewFields: [...previewFields],
    thumbnailFields: [...thumbFields],
  };
}

// No orderBy on purpose: Firestore leaves out every document that lacks the
// ordered field. Plain pagination by document id returns every photo once.
export async function fetchPhotoPages(
  firestore: Firestore,
  galleryId: string,
  signal: AbortSignal
): Promise<PhotoList> {
  const base = collection(
    firestore,
    'galleries',
    galleryId,
    'photos'
  ) as CollectionReference<DocumentData>;

  const photos: GalleryPhoto[] = [];
  const seen = new Set<string>();
  const previewFields = new Set<string>();
  const thumbFields = new Set<string>();
  let cursor: QueryDocumentSnapshot<DocumentData> | null = null;

  for (;;) {
    throwIfAborted(signal);

    const snap: QuerySnapshot<DocumentData> = await getDocs(
      cursor
        ? query(base, startAfter(cursor), limit(PAGE_SIZE))
        : query(base, limit(PAGE_SIZE))
    );

    if (snap.empty) break;

    for (const item of snap.docs) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);

      const data = item.data();
      if (!isImageRecord(data)) continue;

      const info = classifyPhotoDoc(data);
      if (!info.url) continue;

      info.previewFields.forEach((f) => previewFields.add(f));
      info.thumbnailFields.forEach((f) => thumbFields.add(f));

      photos.push({
        id: item.id,
        name: String(data.fileName || data.name || `Photo ${photos.length + 1}`),
        url: info.url,
        thumbUrl: info.thumbUrl,
        previewUrl: info.previewUrl,
        candidates: info.candidates,
        rev: info.rev,
      });
    }

    const last: QueryDocumentSnapshot<DocumentData> = snap.docs[snap.docs.length - 1];
    if (cursor && last.id === cursor.id) break;
    cursor = last;
    if (snap.size < PAGE_SIZE) break;
  }

  return { photos, report: buildReport(photos, previewFields, thumbFields) };
}

// Returns the cached list while it is fresh. Otherwise re-reads Firestore and
// throws away cached faces of photos that were deleted or changed.
export async function getPhotoList(
  firestore: Firestore,
  galleryId: string,
  signal: AbortSignal,
  maxAgeMs: number = PHOTO_LIST_MAX_AGE_MS
): Promise<PhotoList> {
  const cached = photoListCache.get(galleryId);
  if (cached && Date.now() - cached.at < maxAgeMs) return cached.list;

  const list = await fetchPhotoPages(firestore, galleryId, signal);
  throwIfAborted(signal);

  const index = indexCache.get(galleryId);

  if (index) {
    const current = new Map(list.photos.map((p) => [p.id, p]));

    for (const id of [...index.keys()]) {
      const photo = current.get(id);
      if (!photo || photo.rev !== index.get(id)?.rev) forget(index, id);
    }
  }

  photoListCache.set(galleryId, { at: Date.now(), list });

  while (photoListCache.size > MAX_CACHED_GALLERIES + 2) {
    const oldest = photoListCache.keys().next().value as string | undefined;
    if (oldest === undefined) break;
    photoListCache.delete(oldest);
  }

  return list;
}

/* -------------------------------------------------------------------------- */
/*  Image + face helpers                                                      */
/* -------------------------------------------------------------------------- */

async function loadImageCanvas(
  url: string,
  maxSide: number,
  signal?: AbortSignal
): Promise<{ canvas: HTMLCanvasElement; sourceSide: number }> {
  const response = await fetch(url, { mode: 'cors', credentials: 'omit', signal });
  if (!response.ok) throw new Error(`Image request failed (${response.status}).`);

  const blob = await response.blob();
  const looksImage =
    blob.type.startsWith('image/') ||
    (!blob.type && /\.(jpe?g|png|webp|gif|avif|heic)(\?|$)/i.test(url));
  if (!looksImage) throw new Error('The gallery item is not an image.');

  let source: ImageBitmap | HTMLImageElement;

  if (typeof createImageBitmap === 'function') {
    source = await createImageBitmap(blob, {
      imageOrientation: 'from-image',
    } as ImageBitmapOptions);
  } else {
    const objectUrl = URL.createObjectURL(blob);
    try {
      source = await new Promise<HTMLImageElement>((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('Could not decode this image.'));
        img.src = objectUrl;
      });
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  }

  const sw = source instanceof HTMLImageElement ? source.naturalWidth : source.width;
  const sh = source instanceof HTMLImageElement ? source.naturalHeight : source.height;

  try {
    if (!sw || !sh) throw new Error('Image has invalid dimensions.');

    const scale = Math.min(1, maxSide / Math.max(sw, sh));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(sw * scale));
    canvas.height = Math.max(1, Math.round(sh * scale));

    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas is unavailable.');

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);

    return { canvas, sourceSide: Math.max(sw, sh) };
  } finally {
    if ('close' in source && typeof source.close === 'function') source.close();
  }
}

type CanvasLoader = (
  url: string,
  maxSide: number,
  signal?: AbortSignal
) => Promise<{ canvas: Releasable; sourceSide: number }>;

function tagScanUrl<T extends Releasable>(canvas: T, url: string): T {
  (canvas as T & { scanUrl?: string }).scanUrl = url;
  return canvas;
}

// Per photo: try preview, then thumbnail, then original. A preview or
// thumbnail that is broken, unreachable or too small for face detection is
// skipped automatically. If everything else fails, the largest small image
// that did load is still used instead of giving up on the photo.
export async function loadForScan<C extends Releasable = HTMLCanvasElement>(
  candidates: Candidate[],
  maxSide: number,
  signal: AbortSignal,
  loader: CanvasLoader = loadImageCanvas as unknown as CanvasLoader
): Promise<C | null> {
  let small: { canvas: Releasable; side: number; url: string } | null = null;

  for (const candidate of candidates) {
    if (signal.aborted) break;

    try {
      const { canvas, sourceSide } = await loader(candidate.url, maxSide, signal);

      if (candidate.kind === 'original' || sourceSide >= MIN_USABLE_SIDE) {
        if (small) releaseCanvas(small.canvas);
        return tagScanUrl(canvas, candidate.url) as C;
      }

      if (!small || sourceSide > small.side) {
        if (small) releaseCanvas(small.canvas);
        small = { canvas, side: sourceSide, url: candidate.url };
      } else {
        releaseCanvas(canvas);
      }
    } catch {
      /* try the next candidate */
    }
  }

  if (signal.aborted) {
    if (small) releaseCanvas(small.canvas);
    return null;
  }

  return small ? (tagScanUrl(small.canvas, small.url) as C) : null;
}

function makeStableId(box: Box, score: number): string {
  const rx = Math.round(box[0] / 8);
  const ry = Math.round(box[1] / 8);
  const rw = Math.round(box[2] / 8);
  const rh = Math.round(box[3] / 8);
  const rs = Math.round(score * 20) / 20;
  return `${rx}:${ry}:${rw}:${rh}:${rs}`;
}

async function detectEmbeddings(
  human: HumanApi,
  canvas: HTMLCanvasElement
): Promise<FaceEmbedding[]> {
  const result = await human.detect(canvas);

  return (result.face || [])
    .filter(
      (face) =>
        face.embedding &&
        face.embedding.length > 0 &&
        Number(face.score ?? face.boxScore ?? 0) >= MIN_DETECTION_SCORE
    )
    .map((face) => {
      const b = face.box && face.box.length >= 4 ? face.box : [0, 0, 0, 0];
      const box: Box = [Number(b[0]), Number(b[1]), Number(b[2]), Number(b[3])];
      const score = Number(face.score ?? face.boxScore ?? 0);

      return {
        embedding: new Float32Array(face.embedding as ArrayLike<number>),
        area: box[2] * box[3],
        box,
        score,
        stableId: makeStableId(box, score),
      };
    });
}

// The model runs one image at a time. Selfie analysis (high priority) and the
// background gallery scan (low priority) share this queue: a selfie always goes
// next, never behind queued scan work, and nothing can block the queue.
type QueueTask = {
  run: () => Promise<unknown>;
  resolve: (value: unknown) => void;
  reject: (reason: unknown) => void;
};

const highQueue: QueueTask[] = [];
const lowQueue: QueueTask[] = [];
let queueRunning = false;

async function pumpQueue() {
  if (queueRunning) return;
  queueRunning = true;

  try {
    for (;;) {
      const task = highQueue.shift() ?? lowQueue.shift();
      if (!task) break;

      try {
        task.resolve(await task.run());
      } catch (error) {
        task.reject(error);
      }
    }
  } finally {
    queueRunning = false;
  }
}

export function enqueueDetect<T>(run: () => Promise<T>, priority = false): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    (priority ? highQueue : lowQueue).push({
      run,
      resolve: resolve as (value: unknown) => void,
      reject,
    });
    void pumpQueue();
  });
}

function serialDetect(
  human: HumanApi,
  canvas: HTMLCanvasElement,
  priority = false
): Promise<FaceEmbedding[]> {
  return enqueueDetect(() => detectEmbeddings(human, canvas), priority);
}

function similarity(human: HumanApi, a: Float32Array, b: Float32Array): number {
  if (!a.length || a.length !== b.length) return 0;

  try {
    const value = human.match?.similarity?.(a, b);
    if (typeof value === 'number' && Number.isFinite(value)) {
      return Math.max(0, Math.min(1, value));
    }
  } catch {
    /* use cosine fallback */
  }

  let dot = 0;
  let aa = 0;
  let bb = 0;

  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    aa += a[i] * a[i];
    bb += b[i] * b[i];
  }

  return aa && bb ? Math.max(0, Math.min(1, dot / Math.sqrt(aa * bb))) : 0;
}

async function scanDetect(
  human: HumanApi,
  canvas: HTMLCanvasElement & { scanUrl?: string },
  priority = false
): Promise<ScanOut> {
  const w = canvas.width;
  const h = canvas.height;
  const src = canvas.scanUrl ?? '';

  const faces = await serialDetect(human, canvas, priority);

  return { faces, w, h, src };
}

/* -------------------------------------------------------------------------- */
/*  Similarity (same scores as Human's match.similarity, but much faster)     */
/* -------------------------------------------------------------------------- */

// Human's similarity is a normalized euclidean distance. The same formula is
// re-implemented here so thousands of comparisons can stop early once a pair
// is clearly different. At start-up the formula is CHECKED against Human's own
// function; if it does not match exactly, Human's function is used instead.
const SIM = { multiplier: 25, min: 0.2, max: 0.8 } as const;

function normalizeSum(sum: number): number {
  if (sum === 0) return 1;
  const root = Math.sqrt(SIM.multiplier * sum);
  const norm = (1 - root / 100 - SIM.min) / (SIM.max - SIM.min);
  return Math.max(0, Math.min(1, norm));
}

export function formulaSimilarity(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (!a.length || a.length !== b.length) return 0;

  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    const d = a[i] - b[i];
    sum += d * d;
  }

  return normalizeSum(sum);
}

// Returns the similarity when it is at least `minSim`, otherwise 0.
export function formulaAtLeast(a: ArrayLike<number>, b: ArrayLike<number>, minSim: number): number {
  if (!a.length || a.length !== b.length) return 0;

  const rootMax = 100 * (1 - SIM.min - minSim * (SIM.max - SIM.min));
  if (rootMax <= 0) return 0;

  const sumMax = (rootMax * rootMax) / SIM.multiplier;
  let sum = 0;

  for (let i = 0; i < a.length; i += 64) {
    const end = Math.min(a.length, i + 64);
    for (let j = i; j < end; j++) {
      const d = a[j] - b[j];
      sum += d * d;
    }
    if (sum > sumMax) return 0;
  }

  const score = normalizeSum(sum);
  return score >= minSim ? score : 0;
}

export function verifyFormula(reference: (a: Float32Array, b: Float32Array) => number): boolean {
  let seed = 12345;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const gauss = () =>
    Math.sqrt(-2 * Math.log(Math.max(rnd(), 1e-9))) * Math.cos(2 * Math.PI * rnd());

  const n = 1024;
  const base = new Float32Array(n);
  for (let i = 0; i < n; i++) base[i] = gauss() * 0.3;

  try {
    for (const dist of [0, 3, 5, 7, 9, 11, 13]) {
      const other = new Float32Array(n);
      const sigma = dist / Math.sqrt(n);
      for (let i = 0; i < n; i++) other[i] = base[i] + gauss() * sigma;

      const expected = formulaSimilarity(base, other);
      const actual = reference(base, other);

      if (!Number.isFinite(actual) || Math.abs(actual - expected) > 0.005) return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function createSimilarity(human: HumanApi): Similarity {
  const reference = human.match?.similarity;

  if (reference && verifyFormula((a, b) => human.match!.similarity!(a, b))) {
    return { fast: true, score: formulaSimilarity, atLeast: formulaAtLeast };
  }

  return {
    fast: false,
    score: (a, b) => similarity(human, a as Float32Array, b as Float32Array),
    atLeast: (a, b, min) => {
      const score = similarity(human, a as Float32Array, b as Float32Array);
      return score >= min ? score : 0;
    },
  };
}

/**
 * Download + decode runs a few photos ahead of the model, so the model is
 * never waiting for the network. The model itself scans one image at a time.
 * On stop or error every canvas that was already prepared is released.
 */
export async function runPipeline<P, C extends Releasable, R>(
  items: P[],
  ahead: number,
  signal: AbortSignal,
  load: (item: P) => Promise<C | null>,
  detect: (canvas: C) => Promise<R>,
  onResult: (item: P, result: R | null, done: number) => void
) {
  const slots = new Map<number, Promise<C | null>>();

  const start = (index: number) => {
    if (index >= items.length || slots.has(index)) return;
    slots.set(index, load(items[index]).catch(() => null));
  };

  try {
    for (let i = 0; i < Math.min(ahead, items.length); i++) start(i);

    for (let i = 0; i < items.length; i++) {
      throwIfAborted(signal);
      start(i + ahead);

      const canvas = await slots.get(i)!;
      slots.delete(i);

      let result: R | null = null;

      if (canvas) {
        try {
          result = await detect(canvas);
        } catch (error) {
          console.warn('Face search skipped a photo:', error);
        } finally {
          releaseCanvas(canvas);
        }
      }

      throwIfAborted(signal);
      onResult(items[i], result, i + 1);

      if (i % 2 === 1) await waitForPaint();
    }
  } finally {
    for (const slot of slots.values()) {
      void slot.then((canvas) => canvas && releaseCanvas(canvas));
    }
    slots.clear();
  }
}

/* -------------------------------------------------------------------------- */
/*  Saved face index (Firestore: galleries/{id}/faceIndex/f0, f1, ...)        */
/* -------------------------------------------------------------------------- */

// Every face of the gallery is saved (embedding as int8: ~1 KB per face), so a
// selfie is compared with each face directly. Scores change by < 0.01.
export type StoredFace = {
  photoId: string;
  embedding: Float32Array;
  cx: number; // face centre inside its photo, 0..1
  cy: number;
  rel: number; // smaller side of the face / longest side of the photo
  score: number; // detector confidence (low = probably not a real face)
};

const FACES_PER_DOC = 120;

const indexCol = (fs: Firestore, galleryId: string) =>
  collection(fs, 'galleries', galleryId, 'faceIndex');

function bytesToB64(u8: Uint8Array): string {
  let s = '';
  for (let i = 0; i < u8.length; i += 0x2000) {
    s += String.fromCharCode.apply(null, Array.from(u8.subarray(i, i + 0x2000)));
  }
  return btoa(s);
}

function b64ToBytes(b64: string): Uint8Array {
  const s = atob(b64);
  const u8 = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u8[i] = s.charCodeAt(i);
  return u8;
}

export function collectFacesFromIndex(index: Map<string, Indexed>): StoredFace[] {
  const out: StoredFace[] = [];

  index.forEach((entry, photoId) => {
    const side = Math.max(entry.w, entry.h) || 1;

    for (const face of entry.faces) {
      const rel = Math.min(face.box[2], face.box[3]) / side;
      if (rel < MIN_FACE_REL) continue;

      out.push({
        photoId,
        embedding: face.embedding,
        cx: (face.box[0] + face.box[2] / 2) / (entry.w || 1),
        cy: (face.box[1] + face.box[3] / 2) / (entry.h || 1),
        rel,
        score: face.score,
      });
    }
  });

  return out;
}

export async function loadStoredFaces(fs: Firestore, galleryId: string): Promise<StoredFace[]> {
  const snap = await getDocs(indexCol(fs, galleryId));
  const out: StoredFace[] = [];

  snap.forEach((d) => {
    const x = d.data();
    if (x.kind !== 'faces' || typeof x.emb !== 'string' || !Array.isArray(x.photoIds)) return;

    const dim = Number(x.dim) || 0;
    const n = x.photoIds.length;
    if (!dim || !n) return;

    const bytes = b64ToBytes(x.emb);
    const rels: number[] = Array.isArray(x.rel) ? x.rel : [];
    const quals: number[] = Array.isArray(x.q) ? x.q : [];

    if (x.enc === 'i8') {
      const q = new Int8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const scales: number[] = Array.isArray(x.scales) ? x.scales : [];
      if (q.length < n * dim) return;

      for (let i = 0; i < n; i++) {
        const scale = (Number(scales[i]) || 1) / 127;
        const emb = new Float32Array(dim);
        for (let k = 0; k < dim; k++) emb[k] = q[i * dim + k] * scale;

        out.push({
          photoId: String(x.photoIds[i]),
          embedding: emb,
          cx: Number(x.cx?.[i] ?? 0.5),
          cy: Number(x.cy?.[i] ?? 0.5),
          rel: Number(rels[i]) || 0.1,
          score: Number(quals[i]) || 1,
        });
      }
    } else {
      // Older index (float32, no face size): still readable.
      const all = new Float32Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 4));
      if (all.length < n * dim) return;

      for (let i = 0; i < n; i++) {
        out.push({
          photoId: String(x.photoIds[i]),
          embedding: all.slice(i * dim, (i + 1) * dim),
          cx: Number(x.cx?.[i] ?? 0.5),
          cy: Number(x.cy?.[i] ?? 0.5),
          rel: 0.1,
          score: 1,
        });
      }
    }
  });

  return out;
}

// Writes the new index first, then removes leftover docs of an older index.
export async function saveStoredFaces(fs: Firestore, galleryId: string, faces: StoredFace[]) {
  const col = indexCol(fs, galleryId);
  const newIds = new Set<string>();
  const dim = faces[0]?.embedding.length ?? 0;
  const usable = faces.filter((f) => f.embedding.length === dim);

  for (let i = 0; i < usable.length; i += FACES_PER_DOC) {
    const chunk = usable.slice(i, i + FACES_PER_DOC);
    const q = new Int8Array(chunk.length * dim);
    const scales: number[] = [];

    chunk.forEach((face, k) => {
      let max = 0;
      for (let j = 0; j < dim; j++) max = Math.max(max, Math.abs(face.embedding[j]));
      const scale = max || 1;
      scales.push(Math.round(scale * 1e6) / 1e6);
      for (let j = 0; j < dim; j++) q[k * dim + j] = Math.round((face.embedding[j] / scale) * 127);
    });

    const id = `f${i / FACES_PER_DOC}`;
    newIds.add(id);

    const batch = writeBatch(fs);
    batch.set(doc(col, id), {
      kind: 'faces',
      enc: 'i8',
      dim,
      photoIds: chunk.map((f) => f.photoId),
      cx: chunk.map((f) => Math.round(f.cx * 1000) / 1000),
      cy: chunk.map((f) => Math.round(f.cy * 1000) / 1000),
      rel: chunk.map((f) => Math.round(f.rel * 10000) / 10000),
      q: chunk.map((f) => Math.round(f.score * 100) / 100),
      scales,
      emb: bytesToB64(new Uint8Array(q.buffer)),
      builtAt: Date.now(),
    });
    await batch.commit();
  }

  const old = await getDocs(col);
  const stale = old.docs.filter((d) => !newIds.has(d.id));
  for (let i = 0; i < stale.length; i += 400) {
    const batch = writeBatch(fs);
    stale.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
    await batch.commit();
  }
}

export const FACE_MODEL = 'human-faceres-back-v1';

// Every photo id the index already knows (has faces, or was scanned with 0 faces).
export async function loadScannedIds(fs: Firestore, galleryId: string): Promise<Set<string>> {
  const snap = await getDocs(indexCol(fs, galleryId));
  const ids = new Set<string>();

  snap.forEach((d) => {
    const x = d.data();
    if (Array.isArray(x.photoIds)) x.photoIds.forEach((p: unknown) => ids.add(String(p)));
    if (Array.isArray(x.scanned)) x.scanned.forEach((p: unknown) => ids.add(String(p)));
  });

  return ids;
}

// Adds faces of new photos WITHOUT touching the existing index docs.
// `scanned` = every photo id processed (also those with zero faces).
export async function appendStoredFaces(
  fs: Firestore,
  galleryId: string,
  scanned: string[],
  faces: StoredFace[]
) {
  const col = indexCol(fs, galleryId);
  const dim = faces[0]?.embedding.length ?? 0;
  const usable = faces.filter((f) => f.embedding.length === dim);
  const stamp = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const parts = Math.max(1, Math.ceil(usable.length / FACES_PER_DOC));

  for (let p = 0; p < parts; p++) {
    const chunk = usable.slice(p * FACES_PER_DOC, (p + 1) * FACES_PER_DOC);
    const q = new Int8Array(chunk.length * dim);
    const scales: number[] = [];

    chunk.forEach((face, k) => {
      let max = 0;
      for (let j = 0; j < dim; j++) max = Math.max(max, Math.abs(face.embedding[j]));
      const scale = max || 1;
      scales.push(Math.round(scale * 1e6) / 1e6);
      for (let j = 0; j < dim; j++) q[k * dim + j] = Math.round((face.embedding[j] / scale) * 127);
    });

    const batch = writeBatch(fs);
    batch.set(doc(col, `u${stamp}_${p}`), {
      kind: 'faces',
      enc: 'i8',
      dim,
      photoIds: chunk.map((f) => f.photoId),
      cx: chunk.map((f) => Math.round(f.cx * 1000) / 1000),
      cy: chunk.map((f) => Math.round(f.cy * 1000) / 1000),
      rel: chunk.map((f) => Math.round(f.rel * 10000) / 10000),
      q: chunk.map((f) => Math.round(f.score * 100) / 100),
      scales,
      emb: bytesToB64(new Uint8Array(q.buffer)),
      scanned: p === 0 ? scanned : [],
      model: FACE_MODEL,
      builtAt: Date.now(),
    });
    await batch.commit();
  }
}

/* -------------------------------------------------------------------------- */
/*  Matching: which photos contain THIS person                                */
/* -------------------------------------------------------------------------- */

export type PhotoMatch = {
  photoId: string;
  score: number;
  tier: 'found' | 'maybe';
  at: [number, number];
};

export type MatchInfo = {
  faces: number;
  best: number; // best direct score
  top: number; // average of the 5 best scores
  floor: number; // threshold used for this search
  anchors: number; // faces accepted as "found"
};

function sizePenalty(rel: number): number {
  if (rel < TINY_FACE_REL) return TINY_FACE_EXTRA;
  if (rel < SMALL_FACE_REL) return SMALL_FACE_EXTRA;
  return 0;
}

// Extra photos must look like the first one; a photo of someone else is ignored.
function consistentSelfies(list: Float32Array[], sim: Similarity) {
  if (list.length < 2) return { kept: list, dropped: 0 };

  const kept = [list[0]];
  let dropped = 0;

  for (let i = 1; i < list.length; i++) {
    if (sim.score(list[0], list[i]) >= SELFIE_AGREE) kept.push(list[i]);
    else dropped++;
  }

  return { kept, dropped };
}

// offset > 0 = stricter, offset < 0 = looser (every threshold moves together).
// Async only so the page stays responsive on big galleries and phones.
export async function matchPerson(
  allFaces: StoredFace[],
  selfies: Float32Array[],
  sim: Similarity,
  offset = 0
): Promise<{ matches: PhotoMatch[]; info: MatchInfo }> {
  // Detections the detector is unsure about (a cake, a pattern) never take part.
  const faces = allFaces.filter((f) => f.score >= MIN_GALLERY_SCORE);
  const n = faces.length;
  const direct = new Float32Array(n);
  const hits: number[] = [];

  // 1) Direct score. The comparison stops early for faces that are clearly a
  //    different person, so this is fast even for tens of thousands of faces.
  for (let i = 0; i < n; i++) {
    let top = 0;
    for (const selfie of selfies) {
      const v = sim.atLeast(selfie, faces[i].embedding, MAYBE_MIN);
      if (v > top) top = v;
    }

    if (top > 0) {
      direct[i] = Math.max(0, top - sizePenalty(faces[i].rel));
      if (direct[i] >= MAYBE_MIN) hits.push(i);
    }

    if (i % 4000 === 3999) await waitForPaint();
  }

  hits.sort((a, b) => direct[b] - direct[a]);
  const candidates = hits.slice(0, 700);
  const best = candidates.length ? direct[candidates[0]] : 0;

  // Real score of any face against the uploaded photo(s) (only needed for neighbours).
  const rawCache = new Map<number, number>();
  const raw = (j: number): number => {
    const known = rawCache.get(j);
    if (known !== undefined) return known;

    let top = 0;
    for (const selfie of selfies) top = Math.max(top, sim.score(selfie, faces[j].embedding));

    const value = Math.max(0, top - sizePenalty(faces[j].rel));
    rawCache.set(j, value);
    return value;
  };

  // 2) Neighbour check, only for borderline faces. A face is judged by the
  //    faces most similar to it in OTHER photos (the same person, hopefully).
  const lift = LIFT_FROM + offset;
  const adjusted = new Map<number, number>();
  const borderline = candidates.filter((i) => direct[i] < STRONG_SKIP).slice(0, MAX_VERDICTS);

  let checked = 0;
  for (const i of borderline) {
    const near: { j: number; v: number }[] = [];

    for (let j = 0; j < n; j++) {
      if (j === i || faces[j].photoId === faces[i].photoId) continue;
      const v = sim.atLeast(faces[i].embedding, faces[j].embedding, NEIGH_SIM);
      if (v > 0) near.push({ j, v });
    }

    near.sort((a, b) => b.v - a.v);
    const top = near.slice(0, NEIGH_K);

    // Too few neighbours: no verdict, the direct score decides alone.
    if (top.length >= NEIGH_MIN) {
      let sum = 0;
      let weight = 0;
      for (const { j, v } of top) {
        sum += raw(j) * v;
        weight += v;
      }
      const support = sum / weight;

      if (support >= SUPPORT_OK && direct[i] >= lift) {
        adjusted.set(i, direct[i] + LIFT); // vouched for by your other faces
      } else if (support < SUPPORT_LOW && direct[i] < SURE_SCORE) {
        adjusted.set(i, direct[i] - LOOKALIKE_PENALTY); // his other faces are not you
      }
    }

    if (++checked % 12 === 0) await waitForPaint();
  }

  const fin = (i: number): number => adjusted.get(i) ?? direct[i];

  // 3) Decide.
  const foundMin = FOUND_MIN + offset;
  const finalMin = FINAL_MIN + offset;

  const accepted = (i: number): boolean =>
    best >= foundMin &&
    (direct[i] >= SURE_SCORE || (direct[i] >= lift && fin(i) >= finalMin));

  const ranked = [...candidates].sort((a, b) => fin(b) - fin(a));
  const topFive = ranked.slice(0, 5);
  const topAvg = topFive.length ? topFive.reduce((s, i) => s + fin(i), 0) / topFive.length : 0;

  const byPhoto = new Map<string, PhotoMatch>();
  let acceptedCount = 0;

  for (const i of ranked) {
    const face = faces[i];
    const tier = accepted(i) ? 'found' : 'maybe';
    if (tier === 'found') acceptedCount++;

    const current = byPhoto.get(face.photoId);
    if (!current || (tier === 'found' && current.tier !== 'found')) {
      byPhoto.set(face.photoId, {
        photoId: face.photoId,
        score: Math.min(1, Math.max(fin(i), direct[i] >= SURE_SCORE ? direct[i] : 0)),
        tier,
        at: [face.cx, face.cy],
      });
    }
  }

  const matches = [...byPhoto.values()].sort((a, b) => {
    if (a.tier !== b.tier) return a.tier === 'found' ? -1 : 1;
    return b.score - a.score;
  });

  return { matches, info: { faces: n, best, top: topAvg, floor: finalMin, anchors: acceptedCount } };
}

/* -------------------------------------------------------------------------- */
/*  UI helpers                                                                */
/* -------------------------------------------------------------------------- */

type GridItem = { photo: GalleryPhoto; score?: number; focus?: [number, number] };

function ResultTile({
  item,
  muted,
  showScore,
  selectMode,
  selected,
  canDownload,
  delay,
  onOpen,
  onToggle,
  onDownload,
}: {
  item: GridItem;
  muted?: boolean;
  showScore: boolean;
  selectMode: boolean;
  selected: boolean;
  canDownload: boolean;
  delay: number;
  onOpen: () => void;
  onToggle: () => void;
  onDownload: () => void;
}) {
  const { photo, focus, score } = item;
  const chain = useMemo(
    () =>
      [photo.previewUrl, photo.thumbUrl, photo.url].filter(
        (u, i, a) => !!u && a.indexOf(u) === i
      ),
    [photo.previewUrl, photo.thumbUrl, photo.url]
  );
  const [step, setStep] = useState(0);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    setStep(0);
    setLoaded(false);
  }, [chain]);

  const src = chain[Math.min(step, chain.length - 1)];

  return (
    <div
      className={`fm-in group relative aspect-[4/5] overflow-hidden rounded-2xl bg-white/[0.04] ring-1 transition duration-300 ${
        selected
          ? 'ring-2 ring-primary'
          : 'ring-white/10 hover:-translate-y-0.5 hover:ring-primary/60 hover:shadow-[0_18px_40px_rgba(0,0,0,0.5)]'
      } ${muted ? 'opacity-80' : ''}`}
      style={{ animationDelay: `${delay}ms` }}
    >
      {!loaded && <span className="absolute inset-0 animate-pulse bg-white/[0.05]" />}

      <button
        type="button"
        onClick={selectMode ? onToggle : onOpen}
        aria-label={selectMode ? `Select ${photo.name}` : `Open ${photo.name}`}
        className="absolute inset-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      >
        <img
          src={src}
          alt={photo.name}
          loading="lazy"
          decoding="async"
          onLoad={() => setLoaded(true)}
          onError={() => setStep((s) => (s < chain.length - 1 ? s + 1 : s))}
          style={
            focus
              ? { objectPosition: `${Math.round(focus[0] * 100)}% ${Math.round(focus[1] * 100)}%` }
              : undefined
          }
          className={`h-full w-full object-cover transition duration-500 group-hover:scale-105 ${
            loaded ? 'opacity-100' : 'opacity-0'
          } ${selected ? 'scale-[1.03]' : ''}`}
        />
      </button>

      <span className="pointer-events-none absolute inset-x-0 bottom-0 h-1/3 bg-gradient-to-t from-black/60 to-transparent opacity-0 transition duration-300 group-hover:opacity-100" />

      {showScore && score !== undefined && (
        <span className="pointer-events-none absolute left-2 top-2 rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold text-white backdrop-blur">
          {(score * 100).toFixed(0)}%
        </span>
      )}

      {selectMode ? (
        <span
          className={`pointer-events-none absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-full border-2 transition ${
            selected ? 'border-primary bg-primary text-primary-foreground' : 'border-white/70 bg-black/30'
          }`}
        >
          {selected && <Check className="h-3.5 w-3.5" />}
        </span>
      ) : (
        canDownload && (
          <button
            type="button"
            onClick={onDownload}
            aria-label={`Save ${photo.name}`}
            className="absolute bottom-2 right-2 flex h-9 w-9 items-center justify-center rounded-full bg-black/60 text-white opacity-100 backdrop-blur transition hover:bg-primary hover:text-primary-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-primary sm:opacity-0 sm:group-hover:opacity-100"
          >
            <Download className="h-4 w-4" />
          </button>
        )
      )}
    </div>
  );
}

function ResultGrid({
  items,
  muted = false,
  isOwner,
  selectMode,
  selected,
  canDownload,
  onOpen,
  onToggle,
  onDownload,
}: {
  items: GridItem[];
  muted?: boolean;
  isOwner: boolean;
  selectMode: boolean;
  selected: Set<string>;
  canDownload: boolean;
  onOpen: (index: number) => void;
  onToggle: (photo: GalleryPhoto) => void;
  onDownload: (photo: GalleryPhoto) => void;
}) {
  const [shown, setShown] = useState(PAGE_SHOWN);
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = endRef.current;
    if (!el || items.length <= shown) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setShown((n) => n + PAGE_SHOWN);
      },
      { rootMargin: '600px' }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [items.length, shown]);

  return (
    <>
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-3 lg:grid-cols-4">
        {items.slice(0, shown).map((item, i) => (
          <ResultTile
            key={item.photo.id}
            item={item}
            muted={muted}
            showScore={isOwner}
            selectMode={selectMode}
            selected={selected.has(item.photo.id)}
            canDownload={canDownload}
            delay={Math.min(i, 12) * 35}
            onOpen={() => onOpen(i)}
            onToggle={() => onToggle(item.photo)}
            onDownload={() => onDownload(item.photo)}
          />
        ))}
      </div>

      {items.length > shown && <div ref={endRef} className="h-10" aria-hidden />}
    </>
  );
}

/* -------------------------------------------------------------------------- */
/*  Component                                                                 */
/* -------------------------------------------------------------------------- */

type IndexState = 'loading' | 'stored' | 'missing';

export default function FaceRecognitionPanel({
  galleryId,
  firestore,
  isOwner,
  open,
  onClose,
  onCountChange,
  canOpenOriginal = true,
  requireConsent = true,
  prewarm = true,
  onIndexProgress,
}: Props) {
  const tuning = useMemo(getTuning, []);

  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [status, setStatus] = useState('Getting ready…');
  const [progress, setProgress] = useState<Progress>({ done: 0, total: 0, failed: 0, label: '' });
  const [matches, setMatches] = useState<Match[]>([]);
  const [hasSearched, setHasSearched] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [backend, setBackend] = useState('');
  const [faceChips, setFaceChips] = useState<string[]>([]);
  const [choose, setChoose] = useState<ChooseState | null>(null);
  const [report, setReport] = useState<FieldReport | null>(null);
  const [storedCount, setStoredCount] = useState(0);
  const [showMaybe, setShowMaybe] = useState(false);
  const [indexState, setIndexState] = useState<IndexState>('loading');
  const [savingIndex, setSavingIndex] = useState(false);
  const [info, setInfo] = useState<MatchInfo | null>(null);
  const [viewer, setViewer] = useState<{ items: GridItem[]; i: number } | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [pending, setPending] = useState(0);
  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [dl, setDl] = useState<DownloadState | null>(null);
  const [strict, setStrict] = useState(0);
  const [dragOver, setDragOver] = useState(false);

  const humanRef = useRef<HumanApi | null>(null);
  const simRef = useRef<Similarity | null>(null);
  const photosRef = useRef<GalleryPhoto[]>([]);
  const searchBusyRef = useRef(false);
  const searchCtlRef = useRef<AbortController | null>(null);
  const jobRef = useRef<IndexJob | null>(null);
  const lastTickRef = useRef(0);
  const prewarmedRef = useRef<string | null>(null);
  const liveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const storedRef = useRef(false);
  const storedFacesRef = useRef<StoredFace[]>([]);
  const syncingRef = useRef(false);
  const syncCtlRef = useRef<AbortController | null>(null);
  const syncedRef = useRef<string | null>(null);
  const lastSelfiesRef = useRef<Float32Array[]>([]);
  const strictRef = useRef(0);
  const dlCtlRef = useRef<AbortController | null>(null);
  const chooseRef = useRef<ChooseState | null>(null);

  const pushProgress = useCallback((next: Progress, force = false) => {
    const now = performance.now();
    if (force || now - lastTickRef.current > 80) {
      lastTickRef.current = now;
      setProgress(next);
    }
  }, []);

  useEffect(() => {
    chooseRef.current = choose;
  }, [choose]);

  /* ------------------------------ model init ------------------------------- */

  useEffect(() => {
    let active = true;

    getHuman()
      .then((human) => {
        if (!active) return;
        humanRef.current = human;
        simRef.current = createSimilarity(human);
        setBackend(human.tf?.getBackend?.() || 'ready');
        setReady(true);
        setStatus('Ready');
      })
      .catch((e: unknown) => {
        if (!active) return;
        setError(e instanceof Error ? e.message : 'Could not initialize face recognition.');
        setStatus('Face search could not start.');
      });

    return () => {
      active = false;
    };
  }, []);

  // Saved index + photo list (no AI model needed).
  useEffect(() => {
    let active = true;
    const ctl = new AbortController();

    // Reset immediately when the gallery changes, so faces of a previous gallery
    // are never searched against the newly opened one.
    storedRef.current = false;
    storedFacesRef.current = [];
    photosRef.current = [];
    setStoredCount(0);
    setIndexState('loading');
    setReport(null);

    (async () => {
      const [stored, list] = await Promise.all([
        loadStoredFaces(firestore, galleryId).catch(() => [] as StoredFace[]),
        getPhotoList(firestore, galleryId, ctl.signal).catch(() => null),
      ]);

      if (!active) return;

      if (!list) {
        setIndexState('missing');
        return;
      }

      photosRef.current = list.photos;
      setReport(list.report);

      const valid = new Set(list.photos.map((p) => p.id));
      const cleaned = stored.filter((f) => valid.has(f.photoId));

      if (cleaned.length) {
        storedRef.current = true;
        storedFacesRef.current = cleaned;
        setStoredCount(cleaned.length);
        setIndexState('stored');
      } else {
        setIndexState('missing');
      }
    })().catch(() => {
      if (active) setIndexState('missing');
    });

    return () => {
      active = false;
      ctl.abort();
    };
  }, [firestore, galleryId]);

  // Leaving the page: stop everything and drop all face data from memory.
  useEffect(() => {
    return () => {
      searchCtlRef.current?.abort();
      jobRef.current?.controller.abort();
      syncCtlRef.current?.abort();
      dlCtlRef.current?.abort();
      chooseRef.current?.items.forEach((it) => URL.revokeObjectURL(it.thumb));
      lastSelfiesRef.current = [];
      prewarmedRef.current = null;
      if (liveTimerRef.current) {
        clearTimeout(liveTimerRef.current);
        liveTimerRef.current = null;
      }
      clearGalleryCache(galleryId);
    };
  }, [galleryId]);

  // Modal: lock page scroll + keyboard (Escape closes, arrows move in the viewer).
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKey = (e: KeyboardEvent) => {
      if (viewer) {
        if (e.key === 'Escape') setViewer(null);
        if (e.key === 'ArrowRight')
          setViewer((v) => (v ? { ...v, i: Math.min(v.i + 1, v.items.length - 1) } : v));
        if (e.key === 'ArrowLeft') setViewer((v) => (v ? { ...v, i: Math.max(v.i - 1, 0) } : v));
        return;
      }
      if (e.key === 'Escape') onClose();
    };

    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener('keydown', onKey);
    };
  }, [open, viewer, onClose]);

  /* ------------------------- gallery scan (no index) ------------------------ */

  const ensureJob = useCallback((): IndexJob => {
    if (jobRef.current) return jobRef.current;

    const human = humanRef.current;
    if (!human) throw new Error('Face recognition is not ready yet.');

    const controller = new AbortController();
    const { signal } = controller;

    const job: IndexJob = {
      controller,
      listeners: new Set(),
      photos: null,
      stats: { failed: 0 },
      promise: Promise.resolve(),
    };

    const emit = (event: JobEvent) => job.listeners.forEach((fn) => fn(event));

    setPreparing(true);

    job.promise = (async () => {
      pushProgress({ done: 0, total: 0, failed: 0, label: 'Loading gallery' }, true);

      const list = await getPhotoList(firestore, galleryId, signal);
      job.photos = list.photos;
      photosRef.current = list.photos;
      setReport(list.report);

      if (!list.photos.length) {
        throw new Error('No accessible photos were found in this gallery.');
      }

      const index = getIndex(galleryId);
      const todo = list.photos.filter((photo) => !index.has(photo.id));

      let done = list.photos.length - todo.length;
      let failed = 0;
      const total = list.photos.length;

      pushProgress({ done, total, failed, label: 'Scanning photos' }, true);

      if (todo.length) {
        await runPipeline<GalleryPhoto, HTMLCanvasElement, ScanOut>(
          todo,
          tuning.ahead,
          signal,
          (photo) => loadForScan(photo.candidates, tuning.fastSide, signal),
          (canvas) => scanDetect(human, canvas),
          (photo, out) => {
            done++;

            if (out) {
              remember(index, photo.id, {
                faces: out.faces,
                deep: false,
                rev: photo.rev,
                w: out.w,
                h: out.h,
                src: out.src,
              });
              emit({ type: 'photo', photo, faces: out.faces, w: out.w, h: out.h });
            } else {
              failed++;
              job.stats.failed = failed;
            }

            pushProgress({ done, total, failed, label: 'Scanning photos' });
          }
        );
      }

      if (todo.length && failed === todo.length) {
        throw new Error(
          isOwner
            ? 'None of the gallery photos could be downloaded for scanning. Check the R2 bucket CORS rules and that the photo URLs are public.'
            : 'The photos could not be loaded for scanning. Please try again later.'
        );
      }

      pushProgress({ done, total, failed, label: 'Done' }, true);
    })().finally(() => {
      if (jobRef.current === job) jobRef.current = null;
      setPreparing(false);
    });

    jobRef.current = job;
    return job;
  }, [firestore, galleryId, isOwner, pushProgress, tuning]);

  // Owner only: scan the gallery and save every face to Firestore.
  const saveIndex = useCallback(async () => {
    setSavingIndex(true);
    setError('');
    try {
      if (storedRef.current) clearGalleryCache(galleryId); // rebuild = scan everything again
      const job = ensureJob();
      await job.promise;

      const faces = collectFacesFromIndex(getIndex(galleryId));
      if (!faces.length) throw new Error('No faces were found in this gallery.');

      await saveStoredFaces(firestore, galleryId, faces);

      storedFacesRef.current = faces;
      storedRef.current = true;
      setStoredCount(faces.length);
      syncedRef.current = galleryId; // skip the auto "index new" run right after a full build
      setIndexState('stored');
      setStatus('Face index saved. Clients get instant results now.');
    } catch (e) {
      if (!isAbort(e)) {
        setError(e instanceof Error ? e.message : 'Could not save the face index.');
      }
    } finally {
      setSavingIndex(false);
    }
  }, [ensureJob, firestore, galleryId]);

  // Owner only: scans ONLY photos that are not in the index yet, in the
  // background, and appends their faces. Existing index docs are not touched.
  const indexNew = useCallback(async () => {
    const human = humanRef.current;
    if (!human || syncingRef.current) return;

    syncingRef.current = true;
    setSyncing(true);
    const ctl = new AbortController();
    syncCtlRef.current = ctl;

    try {
      const list = await getPhotoList(firestore, galleryId, ctl.signal, 0);
      photosRef.current = list.photos;

      const done = await loadScannedIds(firestore, galleryId);
      const todo = list.photos.filter((p) => !done.has(p.id));
      setPending(todo.length);
      if (!todo.length) return;

      let bufIds: string[] = [];
      let bufFaces: StoredFace[] = [];
      let finished = 0;

      const flush = async () => {
        if (!bufIds.length) return;
        const ids = bufIds;
        const fc = bufFaces;
        bufIds = [];
        bufFaces = [];

        await appendStoredFaces(firestore, galleryId, ids, fc);

        if (fc.length) {
          storedFacesRef.current = [...storedFacesRef.current, ...fc];
          storedRef.current = true;
          setStoredCount(storedFacesRef.current.length);
          setIndexState('stored');
        }
      };

      for (const photo of todo) {
        throwIfAborted(ctl.signal);

        const canvas = await loadForScan<HTMLCanvasElement>(
          photo.candidates,
          tuning.fastSide,
          ctl.signal
        );

        if (canvas) {
          try {
            const out = await scanDetect(human, canvas, false);

            for (const f of out.faces) {
              const rel = Math.min(f.box[2], f.box[3]) / (Math.max(out.w, out.h) || 1);
              if (rel < MIN_FACE_REL) continue;
              bufFaces.push({
                photoId: photo.id,
                embedding: f.embedding,
                cx: (f.box[0] + f.box[2] / 2) / (out.w || 1),
                cy: (f.box[1] + f.box[3] / 2) / (out.h || 1),
                rel,
                score: f.score,
              });
            }
            bufIds.push(photo.id); // marked scanned only when the image was readable
          } catch (e) {
            console.warn('Index skipped a photo:', e);
          } finally {
            releaseCanvas(canvas);
          }
        }

        finished++;
        setPending(todo.length - finished);

        if (bufIds.length >= 20) await flush();
        await waitForPaint();
      }

      await flush();
      setStatus('New photos indexed.');
    } catch (e) {
      if (!isAbort(e)) console.warn('Index update failed:', e);
    } finally {
      syncingRef.current = false;
      syncCtlRef.current = null;
      setSyncing(false);
    }
  }, [firestore, galleryId, tuning]);

  // Owner opens the panel and an index exists: quietly index whatever is new.
  useEffect(() => {
    if (!ready || !isOwner || indexState !== 'stored') return;
    if (syncedRef.current === galleryId) return;
    syncedRef.current = galleryId;
    void indexNew();
  }, [ready, isOwner, indexState, galleryId, indexNew]);

  // No saved index: the owner builds it automatically; a visitor scans in the background.
  useEffect(() => {
    if (!ready || !prewarm) return;
    if (indexState !== 'missing') return;
    if (prewarmedRef.current === galleryId) return;
    prewarmedRef.current = galleryId;

    if (isOwner) {
      void saveIndex();
      return;
    }

    let job: IndexJob;
    try {
      job = ensureJob();
    } catch {
      return;
    }

    job.promise.catch((e: unknown) => {
      if (!isAbort(e) && !searchBusyRef.current) {
        setError(e instanceof Error ? e.message : 'Could not prepare the gallery.');
      }
    });
  }, [ready, prewarm, indexState, galleryId, isOwner, ensureJob, saveIndex]);

  /* -------------------------------- search -------------------------------- */

  const begin = useCallback((): AbortSignal | null => {
    if (searchBusyRef.current) return null;

    const controller = new AbortController();
    searchCtlRef.current = controller;
    searchBusyRef.current = true;

    setBusy(true);
    setError('');
    setNotice('');
    setMatches([]);
    setInfo(null);
    setHasSearched(false);
    setShowMaybe(false);
    setSelectMode(false);
    setSelected(new Set());
    setStatus('Reading your photo…');

    return controller.signal;
  }, []);

  const end = useCallback(() => {
    searchCtlRef.current = null;
    searchBusyRef.current = false;
    setBusy(false);
  }, []);

  const toMatches = useCallback((found: PhotoMatch[]): Match[] => {
    const byId = new Map(photosRef.current.map((p) => [p.id, p]));
    const list: Match[] = [];

    for (const m of found) {
      const photo = byId.get(m.photoId);
      if (photo) list.push({ photo, score: m.score, tier: m.tier, focus: m.at });
    }

    return list;
  }, []);

  // All faces found in one uploaded photo, biggest first. Small background faces
  // are ignored. `clear` = one face clearly is the subject (no question needed).
  const analyzeFile = useCallback(
    async (file: File, signal: AbortSignal): Promise<{ faces: FaceChoice[]; clear: boolean }> => {
      const human = humanRef.current;
      if (!human) throw new Error('Face recognition is not ready yet.');

      const url = URL.createObjectURL(file);
      let canvas: HTMLCanvasElement | null = null;

      try {
        ({ canvas } = await loadImageCanvas(url, 640, signal));
        let found = await withTimeout(serialDetect(human, canvas, true), DETECT_TIMEOUT_MS);

        // Nothing found: look again at a bigger size before giving up.
        if (!found.length) {
          releaseCanvas(canvas);
          ({ canvas } = await loadImageCanvas(url, 1100, signal));
          found = await withTimeout(serialDetect(human, canvas, true), DETECT_TIMEOUT_MS);
        }

        if (!found.length) return { faces: [], clear: false };

        const side = Math.max(canvas.width, canvas.height) || 1;
        const big = found.filter((f) => Math.min(f.box[2], f.box[3]) / side >= SELFIE_MIN_REL);
        const pool = [...(big.length ? big : found)].sort((a, b) => b.area - a.area).slice(0, 6);

        const faces: FaceChoice[] = pool.map((f, i) => ({
          id: String(i),
          crop: cropFaceUrl(canvas as HTMLCanvasElement, f.box),
          embedding: f.embedding,
          area: f.area,
        }));

        const clear = faces.length === 1 || faces[0].area >= faces[1].area * SELFIE_DOMINANT;
        return { faces, clear };
      } finally {
        URL.revokeObjectURL(url);
        if (canvas) releaseCanvas(canvas);
      }
    },
    []
  );

  // Compare the chosen face(s) with the gallery. Handles its own errors.
  const runMatch = useCallback(
    async (embs: Float32Array[], signal: AbortSignal, note: string) => {
      const sim = simRef.current;
      if (!sim) return;

      const startedAt = performance.now();
      const selfies: Float32Array[] = [];
      const live = new Map<string, Match>();
      let job: IndexJob | null = null;
      let listener: ((event: JobEvent) => void) | null = null;
      const stopJobOnAbort = () => jobRef.current?.controller.abort();
      signal.addEventListener('abort', stopJobOnAbort, { once: true });

      const publishLive = () => {
        setMatches([...live.values()].sort((a, b) => b.score - a.score));
      };

      const scheduleLive = () => {
        if (liveTimerRef.current) return;
        liveTimerRef.current = setTimeout(() => {
          liveTimerRef.current = null;
          publishLive();
        }, LIVE_PUBLISH_MS);
      };

      try {
        const { kept, dropped } = consistentSelfies(embs, sim);
        selfies.push(...kept);
        lastSelfiesRef.current = kept; // kept in memory only, so the owner can re-check quickly

        const droppedNote =
          dropped === 0
            ? ''
            : dropped === 1
              ? 'One photo looked like a different person, so it was ignored.'
              : `${dropped} photos looked like a different person, so they were ignored.`;
        setNotice([note, droppedNote].filter(Boolean).join(' '));

        throwIfAborted(signal);

        // Faces to compare with: the saved index, or (no index yet) a live scan.
        let faces: StoredFace[];

        if (storedRef.current) {
          setStatus('Searching the gallery…');
          faces = storedFacesRef.current;
        } else {
          setStatus('Scanning the gallery…');
          const activeJob = ensureJob();
          job = activeJob;

          listener = (event: JobEvent) => {
            const side = Math.max(event.w, event.h) || 1;
            let best = 0;
            let at: [number, number] | null = null;

            for (const face of event.faces) {
              const rel = Math.min(face.box[2], face.box[3]) / side;
              if (rel < MIN_FACE_REL) continue;

              let s = 0;
              for (const selfie of selfies) s = Math.max(s, sim.score(selfie, face.embedding));
              s -= sizePenalty(rel);

              if (s > best) {
                best = s;
                at = [
                  (face.box[0] + face.box[2] / 2) / (event.w || 1),
                  (face.box[1] + face.box[3] / 2) / (event.h || 1),
                ];
              }
            }

            // Provisional: only very sure matches are shown while scanning.
            if (at && best >= SURE_SCORE) {
              live.set(event.photo.id, { photo: event.photo, score: best, tier: 'found', focus: at });
              scheduleLive();
            }
          };

          activeJob.listeners.add(listener);
          await activeJob.promise;
          faces = collectFacesFromIndex(getIndex(galleryId));
        }

        if (!faces.length) throw new Error('No faces are available to search yet.');

        setStatus('Checking matches…');
        const result = await matchPerson(faces, selfies, sim, strictRef.current * STRICT_STEP);
        throwIfAborted(signal);

        const list = toMatches(result.matches);
        setMatches(list);
        setInfo(result.info);
        setHasSearched(true);

        const n = list.filter((m) => m.tier === 'found').length;
        const took = (performance.now() - startedAt) / 1000;
        setStatus(
          n ? `${n} photo${n === 1 ? '' : 's'} found in ${took.toFixed(1)}s` : 'No sure matches'
        );
      } catch (e) {
        if (isAbort(e)) {
          publishLive();
          setHasSearched(true);
          setStatus('Search stopped. Showing what was found so far.');
        } else {
          setError(e instanceof Error ? e.message : 'Face search failed.');
          setStatus('Search could not be completed.');
        }
      } finally {
        if (liveTimerRef.current) {
          clearTimeout(liveTimerRef.current);
          liveTimerRef.current = null;
        }
        signal.removeEventListener('abort', stopJobOnAbort);
        if (job && listener) job.listeners.delete(listener);
      }
    },
    [ensureJob, galleryId, toMatches]
  );

  // Uploaded photo(s) -> the person to look for.
  const search = useCallback(
    async (files: File[]) => {
      files = files.slice(0, MAX_SELFIES);
      if (!files.length || !humanRef.current || !simRef.current) return;

      const signal = begin();
      if (!signal) return;

      try {
        const auto: FaceChoice[] = [];
        const items: ChooseItem[] = [];
        let empty = 0;

        for (const file of files) {
          let result: { faces: FaceChoice[]; clear: boolean };

          try {
            result = await analyzeFile(file, signal);
          } catch (e) {
            if (isAbort(e)) throw e;
            console.warn('Photo skipped:', e);
            result = { faces: [], clear: false };
          }

          if (!result.faces.length) {
            empty++;
            continue;
          }

          if (result.clear) auto.push(result.faces[0]);
          else items.push({ thumb: URL.createObjectURL(file), faces: result.faces, picked: null });
        }

        if (!auto.length && !items.length) {
          throw new Error('No face found. Try a clear, well-lit photo facing the camera.');
        }

        const note =
          empty === 0
            ? ''
            : empty === 1
              ? 'One photo had no clear face and was ignored.'
              : `${empty} photos had no clear face and were ignored.`;

        const chips = auto.map((f) => f.crop).filter(Boolean);
        setFaceChips(chips);

        // Several people in the photo: ask which one is the person to find.
        if (items.length) {
          setChoose({ items, auto, note });
          setStatus('Which one is you?');
          return;
        }

        await runMatch(
          auto.map((f) => f.embedding),
          signal,
          note
        );
      } catch (e) {
        if (isAbort(e)) {
          setStatus('Search stopped.');
        } else {
          setError(e instanceof Error ? e.message : 'Face search failed.');
          setStatus('Search could not be completed.');
        }
      } finally {
        end();
      }
    },
    [analyzeFile, begin, end, runMatch]
  );

  const pickFace = useCallback((itemIndex: number, faceId: string) => {
    setChoose((prev) =>
      prev
        ? {
            ...prev,
            items: prev.items.map((it, i) => (i === itemIndex ? { ...it, picked: faceId } : it)),
          }
        : prev
    );
  }, []);

  const continueChoice = useCallback(
    async (state: ChooseState) => {
      const signal = begin();
      if (!signal) return;

      try {
        const picks = state.items
          .map((it) => it.faces.find((f) => f.id === it.picked))
          .filter((f): f is FaceChoice => !!f);
        const all = [...state.auto, ...picks];

        state.items.forEach((it) => URL.revokeObjectURL(it.thumb));
        setChoose(null);
        setFaceChips(all.map((f) => f.crop).filter(Boolean));

        await runMatch(
          all.map((f) => f.embedding),
          signal,
          state.note
        );
      } catch (e) {
        if (!isAbort(e)) setError(e instanceof Error ? e.message : 'Face search failed.');
      } finally {
        end();
      }
    },
    [begin, end, runMatch]
  );

  // As soon as every photo has its face chosen, the search continues by itself.
  useEffect(() => {
    if (!choose || busy) return;
    if (!choose.items.every((it) => it.picked)) return;

    const timer = setTimeout(() => void continueChoice(choose), 280);
    return () => clearTimeout(timer);
  }, [choose, busy, continueChoice]);

  const cancelChoice = () => {
    chooseRef.current?.items.forEach((it) => URL.revokeObjectURL(it.thumb));
    setChoose(null);
    setFaceChips([]);
    setStatus('Ready');
  };

  // Owner: Looser / Balanced / Stricter without scanning or detecting again.
  const rematch = useCallback(
    async (level: number) => {
      strictRef.current = level;
      setStrict(level);

      const sim = simRef.current;
      const selfies = lastSelfiesRef.current;
      if (!sim || !selfies.length || searchBusyRef.current) return;

      const faces = storedRef.current
        ? storedFacesRef.current
        : collectFacesFromIndex(getIndex(galleryId));
      if (!faces.length) return;

      const result = await matchPerson(faces, selfies, sim, level * STRICT_STEP);
      const list = toMatches(result.matches);

      setMatches(list);
      setInfo(result.info);
      setSelected(new Set());

      const n = list.filter((m) => m.tier === 'found').length;
      setStatus(n ? `${n} photo${n === 1 ? '' : 's'} found` : 'No sure matches');
    },
    [galleryId, toMatches]
  );

  const handleFiles = useCallback(
    (list: FileList | File[] | null) => {
      const files = Array.from(list || [])
        .filter((file) => file.type.startsWith('image/'))
        .slice(0, MAX_SELFIES);
      if (files.length) void search(files);
    },
    [search]
  );

  const stopSearch = () => {
    searchCtlRef.current?.abort();
    jobRef.current?.controller.abort();
  };

  const clearSearch = () => {
    stopSearch();
    setMatches([]);
    setInfo(null);
    setHasSearched(false);
    setError('');
    setNotice('');
    setViewer(null);
    setFaceChips([]);
    setSelectMode(false);
    setSelected(new Set());
    lastSelfiesRef.current = [];
    setStatus('Ready');
  };

  /* ------------------------------- downloads ------------------------------- */

  const downloadOne = useCallback(async (photo: GalleryPhoto) => {
    if (dlCtlRef.current) return;

    const ctl = new AbortController();
    dlCtlRef.current = ctl;
    setDl({ done: 0, total: 1, label: 'Saving photo' });

    try {
      const blob = await fetchBlob(photo.url, ctl.signal);
      saveBlob(blob, fileNameFor(photo, blob));
    } catch (e) {
      if (!isAbort(e)) {
        setNotice('Could not save the photo directly, so it was opened in a new tab.');
        window.open(photo.url, '_blank', 'noopener');
      }
    } finally {
      dlCtlRef.current = null;
      setDl(null);
    }
  }, []);

  const downloadMany = useCallback(
    async (list: GalleryPhoto[]) => {
      if (!list.length || dlCtlRef.current) return;

      if (list.length === 1) {
        await downloadOne(list[0]);
        return;
      }

      const ctl = new AbortController();
      dlCtlRef.current = ctl;
      const { signal } = ctl;

      const total = list.length;
      const used = new Set<string>();
      let bucket: { name: string; data: Uint8Array }[] = [];
      let bytes = 0;
      let part = 1;
      let failed = 0;

      const flush = async (last: boolean) => {
        if (!bucket.length) return;

        setDl((d) => ({ done: d?.done ?? 0, total, label: 'Packing zip…' }));
        await waitForPaint();

        const blob = buildZipBlob(bucket);
        saveBlob(blob, last && part === 1 ? 'hafash-photos.zip' : `hafash-photos-${part}.zip`);

        part++;
        bucket = [];
        bytes = 0;
        await new Promise((resolve) => setTimeout(resolve, 500));
      };

      try {
        setDl({ done: 0, total, label: 'Downloading' });

        // Up to 3 photos are fetched ahead while the previous one is added to the zip.
        const jobs = new Map<number, Promise<Blob | null>>();
        const start = (i: number) => {
          if (i >= total || jobs.has(i)) return;
          jobs.set(
            i,
            fetchBlob(list[i].url, signal).catch(() => null)
          );
        };

        for (let i = 0; i < total; i++) {
          for (let k = 0; k < 3; k++) start(i + k);

          const blob = await jobs.get(i)!;
          jobs.delete(i);
          throwIfAborted(signal);

          if (!blob) {
            failed++;
          } else {
            const data = new Uint8Array(await blob.arrayBuffer());

            if (bucket.length && bytes + data.length > tuning.zipBytes) await flush(false);

            bucket.push({ name: uniqueName(fileNameFor(list[i], blob), used), data });
            bytes += data.length;
          }

          setDl({ done: i + 1, total, label: 'Downloading' });
        }

        await flush(true);

        setNotice(
          failed ? `${failed} photo${failed === 1 ? '' : 's'} could not be downloaded.` : ''
        );
      } catch (e) {
        if (!isAbort(e)) setNotice('The download stopped. Please try again.');
      } finally {
        dlCtlRef.current = null;
        setDl(null);
      }
    },
    [downloadOne, tuning.zipBytes]
  );

  const cancelDownload = () => dlCtlRef.current?.abort();

  const toggleSelect = useCallback((photo: GalleryPhoto) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(photo.id)) next.delete(photo.id);
      else next.add(photo.id);
      return next;
    });
  }, []);

  /* --------------------------------- render -------------------------------- */

  const percent = progress.total ? Math.round((progress.done / progress.total) * 100) : 0;
  const found = useMemo(() => matches.filter((m) => m.tier === 'found'), [matches]);
  const maybe = useMemo(() => matches.filter((m) => m.tier === 'maybe'), [matches]);
  const locked = !ready || busy;
  const showBar = busy && indexState !== 'stored';
  const canDownload = canOpenOriginal;

  useEffect(() => {
    const remaining = savingIndex ? Math.max(0, progress.total - progress.done) : pending;
    onIndexProgress?.(remaining, syncing || savingIndex);
  }, [pending, syncing, savingIndex, progress.total, progress.done, onIndexProgress]);

  // Let the gallery page show "N photos" on the button.
  useEffect(() => {
    onCountChange?.(hasSearched ? found.length : 0);
  }, [found.length, hasSearched, onCountChange]);

  const pick = (event: ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files;
    handleFiles(files);
    event.target.value = '';
  };

  const onDrop = (event: DragEvent<HTMLLabelElement>) => {
    event.preventDefault();
    setDragOver(false);
    if (!locked) handleFiles(event.dataTransfer.files);
  };

  const foundItems = useMemo<GridItem[]>(
    () => found.map((m) => ({ photo: m.photo, score: m.score, focus: m.focus })),
    [found]
  );
  const maybeItems = useMemo<GridItem[]>(
    () => maybe.map((m) => ({ photo: m.photo, score: m.score, focus: m.focus })),
    [maybe]
  );

  if (!open || typeof document === 'undefined') return null;

  const showStart = !busy && !hasSearched && !choose;
  const vItem = viewer ? viewer.items[viewer.i] : null;
  const pct = (v: number) => `${Math.round(v * 100)}%`;
  const selectedPhotos = found.filter((m) => selected.has(m.photo.id)).map((m) => m.photo);
  const dlPercent = dl && dl.total ? Math.round((dl.done / dl.total) * 100) : 0;

  return createPortal(
    <div
      className="fixed inset-0 z-[130] flex items-end justify-center bg-black/80 backdrop-blur-md sm:items-center sm:p-6"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Find my photos"
    >
      <style>{`
        @keyframes fm-in {
          from { opacity: 0; transform: translateY(10px) scale(0.98); }
          to { opacity: 1; transform: none; }
        }
        .fm-in { animation: fm-in 0.45s cubic-bezier(0.2, 0.7, 0.2, 1) both; }
        @media (prefers-reduced-motion: reduce) { .fm-in { animation: none; } }
      `}</style>

      <div
        onClick={(e) => e.stopPropagation()}
        className="relative flex max-h-[94vh] w-full flex-col overflow-hidden rounded-t-3xl border border-white/10 bg-[#0c0c0c] text-white shadow-[0_40px_120px_rgba(0,0,0,0.75)] sm:max-w-3xl sm:rounded-3xl"
      >
        <div className="pointer-events-none absolute -top-28 left-1/2 h-56 w-[30rem] -translate-x-1/2 rounded-full bg-primary/20 blur-3xl" />

        {/* Header */}
        <div className="relative flex items-start justify-between gap-4 px-5 pb-4 pt-5 sm:px-8 sm:pt-7">
          <div className="flex items-center gap-3">
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-primary/30 to-primary/5 ring-1 ring-primary/40">
              <ScanFace className="h-6 w-6 text-primary" />
            </span>
            <div>
              <h2 className="font-headline text-xl font-bold leading-tight sm:text-2xl">
                {hasSearched ? 'Your photos' : 'Find my photos'}
              </h2>
              <p className="text-xs text-white/60 sm:text-sm">
                {hasSearched
                  ? found.length
                    ? `${found.length} photo${found.length === 1 ? '' : 's'} with you in them`
                    : 'We could not find a sure match'
                  : 'Upload a clear photo of yourself and we will find every photo you are in.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/15 text-white/80 transition hover:bg-white/10"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="relative flex-1 overflow-y-auto px-5 pb-6 sm:px-8">
          {error && (
            <p
              role="alert"
              className="mb-4 rounded-xl border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-300"
            >
              {error}
            </p>
          )}

          {notice && (
            <p className="mb-4 rounded-xl border border-primary/30 bg-primary/10 p-3 text-sm text-primary">
              {notice}
            </p>
          )}

          {/* Start: one upload card */}
          {showStart && (
            <>
              <label
                onDragOver={(e) => {
                  e.preventDefault();
                  if (!locked) setDragOver(true);
                }}
                onDragLeave={() => setDragOver(false)}
                onDrop={onDrop}
                className={`group mx-auto flex max-w-md cursor-pointer flex-col items-center gap-3 rounded-3xl border border-dashed px-6 py-10 text-center transition duration-300 ${
                  dragOver
                    ? 'border-primary bg-primary/10'
                    : 'border-white/15 bg-gradient-to-b from-white/[0.05] to-white/[0.02] hover:-translate-y-0.5 hover:border-primary/60'
                } ${locked ? 'pointer-events-none opacity-50' : ''}`}
              >
                <span className="flex h-16 w-16 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-[0_10px_30px_rgba(212,175,55,0.35)] transition group-hover:scale-105">
                  <ImagePlus className="h-7 w-7" />
                </span>
                <span className="text-lg font-semibold">Upload your photo</span>
                <span className="text-sm text-white/60">
                  Tap to choose, or drop it here. Up to {MAX_SELFIES} clear photos of you.
                </span>
                <input
                  className="sr-only"
                  type="file"
                  accept="image/*"
                  multiple
                  disabled={locked}
                  onChange={pick}
                />
              </label>

              <p className="mx-auto mt-4 max-w-md text-center text-xs text-white/60">
                Wearing something different? No problem. We match your face, not your clothes.
              </p>

              <div className="mt-4 flex flex-wrap justify-center gap-2 text-[11px] text-white/60">
                {['Face the camera', 'Good light', 'No sunglasses or mask', 'Only you in the photo'].map(
                  (tip) => (
                    <span key={tip} className="rounded-full border border-white/10 bg-white/[0.03] px-3 py-1">
                      {tip}
                    </span>
                  )
                )}
              </div>

              {!ready && !error && (
                <p className="mt-4 flex items-center justify-center gap-2 text-xs text-white/55">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> Getting ready…
                </p>
              )}
            </>
          )}

          {/* Which face is you? (only when the photo has several people) */}
          {choose && !busy && (
            <div className="py-4">
              <div className="mb-5 text-center">
                <h3 className="font-headline text-lg font-semibold">Which one is you?</h3>
                <p className="mt-1 text-sm text-white/60">
                  We found more than one face. Tap yourself and we start right away.
                </p>
              </div>

              <div className="space-y-4">
                {choose.items.map((item, index) => (
                  <div
                    key={item.thumb}
                    className="rounded-2xl border border-white/10 bg-white/[0.03] p-4"
                  >
                    <div className="flex items-center gap-4">
                      <img
                        src={item.thumb}
                        alt="Your uploaded photo"
                        className="h-24 w-[4.5rem] shrink-0 rounded-xl object-cover"
                      />
                      <div className="flex flex-wrap gap-3">
                        {item.faces.map((face) => {
                          const active = item.picked === face.id;
                          return (
                            <button
                              key={face.id}
                              type="button"
                              onClick={() => pickFace(index, face.id)}
                              aria-label="This is me"
                              aria-pressed={active}
                              className={`flex h-16 w-16 items-center justify-center overflow-hidden rounded-full border-2 bg-white/5 transition ${
                                active
                                  ? 'scale-105 border-primary shadow-[0_0_0_4px_rgba(212,175,55,0.25)]'
                                  : 'border-white/20 hover:border-primary/60'
                              }`}
                            >
                              {face.crop ? (
                                <img src={face.crop} alt="" className="h-full w-full object-cover" />
                              ) : (
                                <ScanFace className="h-6 w-6 text-white/50" />
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              <div className="mt-5 text-center">
                <button
                  type="button"
                  onClick={cancelChoice}
                  className="rounded-full border border-white/20 px-5 py-2 text-sm text-white/80 transition hover:bg-white/10"
                >
                  Choose another photo
                </button>
              </div>
            </div>
          )}

          {/* Searching */}
          {busy && (
            <div className="flex flex-col items-center py-8 text-center">
              <div className="relative flex items-center justify-center">
                <span className="absolute h-28 w-28 animate-ping rounded-full bg-primary/20" />
                <div className="relative flex -space-x-3">
                  {faceChips.length > 0 ? (
                    faceChips.map((src, i) => (
                      <img
                        key={`${i}-${src.length}`}
                        src={src}
                        alt={`Face ${i + 1}`}
                        className="h-20 w-20 rounded-full border-2 border-primary object-cover shadow-xl"
                      />
                    ))
                  ) : (
                    <span className="flex h-20 w-20 items-center justify-center rounded-full border-2 border-primary/60 bg-white/5">
                      <ScanFace className="h-8 w-8 text-primary" />
                    </span>
                  )}
                </div>
              </div>
              <p className="mt-6 flex items-center gap-2 text-base font-semibold">
                <Sparkles className="h-4 w-4 text-primary" /> {status}
              </p>
              {found.length > 0 && (
                <p className="mt-1 text-sm text-primary">{found.length} found so far</p>
              )}

              {showBar && (
                <div className="mt-5 w-full max-w-sm">
                  <div className="h-1.5 overflow-hidden rounded-full bg-white/10">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-primary/70 to-primary transition-all"
                      style={{ width: `${progress.total ? percent : 6}%` }}
                    />
                  </div>
                  <p className="mt-2 text-xs text-white/55">
                    {progress.label || 'Working'}
                    {progress.total > 0 ? ` · ${progress.done} / ${progress.total}` : ''}
                  </p>
                </div>
              )}

              {indexState !== 'stored' && (
                <button
                  type="button"
                  onClick={stopSearch}
                  className="mt-6 rounded-full border border-white/20 px-5 py-2 text-sm text-white/80 hover:bg-white/10"
                >
                  Stop search
                </button>
              )}
            </div>
          )}

          {/* Live results while scanning (no saved index) */}
          {busy && foundItems.length > 0 && (
            <div className="mt-2">
              <ResultGrid
                key="live"
                items={foundItems}
                isOwner={isOwner}
                selectMode={false}
                selected={selected}
                canDownload={false}
                onOpen={(i) => setViewer({ items: foundItems, i })}
                onToggle={toggleSelect}
                onDownload={(p) => void downloadOne(p)}
              />
            </div>
          )}

          {/* Results */}
          {!busy && hasSearched && (
            <div>
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="flex -space-x-2">
                    {faceChips.map((src, i) => (
                      <img
                        key={`${i}-${src.length}`}
                        src={src}
                        alt={`Face ${i + 1}`}
                        className="h-10 w-10 rounded-full border-2 border-primary object-cover"
                      />
                    ))}
                  </div>
                  {found.length > 0 && (
                    <span className="rounded-full bg-primary/15 px-3 py-1 text-xs font-semibold text-primary">
                      {found.length} photo{found.length === 1 ? '' : 's'}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={clearSearch}
                  className="rounded-full border border-white/20 px-4 py-2 text-xs font-semibold text-white/85 transition hover:bg-white/10"
                >
                  Search again
                </button>
              </div>

              {found.length > 0 && canDownload && (
                <div className="mb-4 flex flex-wrap items-center gap-2">
                  {selectMode ? (
                    <>
                      <button
                        type="button"
                        onClick={() => void downloadMany(selectedPhotos)}
                        disabled={!selectedPhotos.length || !!dl}
                        className="flex items-center gap-2 rounded-full bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground transition hover:bg-primary/90 disabled:opacity-50"
                      >
                        <Download className="h-4 w-4" /> Download ({selectedPhotos.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelected(new Set(found.map((m) => m.photo.id)))}
                        className="rounded-full border border-white/20 px-4 py-2 text-xs font-semibold text-white/85 transition hover:bg-white/10"
                      >
                        Select all
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectMode(false);
                          setSelected(new Set());
                        }}
                        className="rounded-full border border-white/20 px-4 py-2 text-xs font-semibold text-white/85 transition hover:bg-white/10"
                      >
                        Cancel
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => void downloadMany(found.map((m) => m.photo))}
                        disabled={!!dl}
                        className="flex items-center gap-2 rounded-full bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground transition hover:bg-primary/90 disabled:opacity-50"
                      >
                        <Download className="h-4 w-4" /> Download all ({found.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectMode(true)}
                        className="rounded-full border border-white/20 px-4 py-2 text-xs font-semibold text-white/85 transition hover:bg-white/10"
                      >
                        Select
                      </button>
                    </>
                  )}
                </div>
              )}

              {foundItems.length > 0 ? (
                <ResultGrid
                  key="found"
                  items={foundItems}
                  isOwner={isOwner}
                  selectMode={selectMode}
                  selected={selected}
                  canDownload={canDownload}
                  onOpen={(i) => setViewer({ items: foundItems, i })}
                  onToggle={toggleSelect}
                  onDownload={(p) => void downloadOne(p)}
                />
              ) : (
                <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-8 text-center">
                  <ScanFace className="mx-auto h-10 w-10 text-white/30" />
                  <p className="mt-3 font-semibold">No sure matches</p>
                  <p className="mt-1 text-sm text-white/60">
                    {maybe.length > 0
                      ? 'A few less certain photos are available below.'
                      : 'Try a clearer photo facing the camera, or add more than one.'}
                  </p>
                </div>
              )}

              {maybe.length > 0 && (
                <div className="mt-6">
                  <button
                    type="button"
                    onClick={() => setShowMaybe((v) => !v)}
                    className="rounded-full border border-white/20 px-4 py-2 text-sm text-white/85 transition hover:bg-white/10"
                  >
                    {showMaybe
                      ? 'Hide less certain photos'
                      : `Show less certain photos (${maybe.length})`}
                  </button>

                  {showMaybe && (
                    <>
                      <p className="mb-3 mt-3 text-xs text-white/55">
                        These may include other people who look similar to you.
                      </p>
                      <ResultGrid
                        key="maybe"
                        items={maybeItems}
                        muted
                        isOwner={isOwner}
                        selectMode={false}
                        selected={selected}
                        canDownload={canDownload}
                        onOpen={(i) => setViewer({ items: maybeItems, i })}
                        onToggle={toggleSelect}
                        onDownload={(p) => void downloadOne(p)}
                      />
                    </>
                  )}
                </div>
              )}

              <p className="mt-6 text-center text-[11px] text-white/45">
                Face matching is not perfect. Please review the results.
              </p>
            </div>
          )}

          {/* Privacy (short) */}
          {requireConsent && (
            <p className="mt-6 flex items-start justify-center gap-2 text-center text-[11px] leading-relaxed text-white/45">
              <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary/70" />
              <span>
                Your photo is checked on your device only. It is never uploaded or saved, and it is
                removed when you leave this page.
              </span>
            </p>
          )}

          {/* Photographer tools (hidden from clients) */}
          {isOwner && (
            <details className="mt-6 rounded-2xl border border-white/10 bg-white/[0.03] p-4 text-sm">
              <summary className="flex cursor-pointer items-center gap-2 font-semibold text-white/90">
                <Wrench className="h-4 w-4 text-primary" /> Photographer tools
              </summary>
              <div className="mt-3 space-y-1 text-xs text-white/60">
                <p>Status: {status}</p>
                {backend && <p>Processing backend: {backend}</p>}
                <p>
                  Face index:{' '}
                  {indexState === 'stored'
                    ? `saved (${storedCount} faces)`
                    : indexState === 'loading'
                      ? 'checking…'
                      : 'not built yet'}
                </p>
                {pending > 0 && <p>Photos waiting for indexing: {pending}</p>}
                {info && (
                  <p>
                    Last search: best {pct(info.best)} · top-5 average {pct(info.top)} · threshold{' '}
                    {pct(info.floor)} · faces accepted {info.anchors} · faces compared {info.faces}
                  </p>
                )}
                {report && (
                  <p>
                    Photos: {report.total} · preview: {report.previewFields.join(', ') || 'none'} (
                    {report.withPreview}) · thumbnail: {report.thumbnailFields.join(', ') || 'none'} (
                    {report.withThumbnail}) · original-only: {report.originalOnly}
                  </p>
                )}
                {preparing && (
                  <p className="text-primary">
                    {progress.label || 'Working'}
                    {progress.total > 0 ? ` · ${progress.done} / ${progress.total}` : ''}
                  </p>
                )}
              </div>

              <div className="mt-4">
                <p className="mb-2 text-xs text-white/60">
                  Match strictness (re-checks your last search instantly)
                </p>
                <div className="inline-flex overflow-hidden rounded-full border border-white/15 text-xs font-semibold">
                  {[
                    { v: -1, label: 'Looser' },
                    { v: 0, label: 'Balanced' },
                    { v: 1, label: 'Stricter' },
                  ].map((option) => (
                    <button
                      key={option.v}
                      type="button"
                      onClick={() => void rematch(option.v)}
                      className={`px-4 py-2 transition ${
                        strict === option.v
                          ? 'bg-primary text-primary-foreground'
                          : 'text-white/80 hover:bg-white/10'
                      }`}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
                <p className="mt-2 text-[11px] text-white/40">
                  Wrong people showing up? Choose Stricter. Missing your own photos? Choose Looser.
                </p>
              </div>

              {ready && indexState === 'stored' && !busy && !savingIndex && (
                <button
                  type="button"
                  onClick={() => void indexNew()}
                  disabled={syncing}
                  className="mr-2 mt-4 rounded-full border border-primary/50 px-4 py-2 text-xs font-semibold text-primary transition hover:bg-primary/10 disabled:opacity-50"
                >
                  {syncing ? `Indexing… (${pending} left)` : 'Index new photos'}
                </button>
              )}

              {ready && !preparing && !busy && indexState !== 'loading' && (
                <button
                  type="button"
                  onClick={() => void saveIndex()}
                  disabled={savingIndex}
                  className="mt-4 rounded-full border border-primary/50 px-4 py-2 text-xs font-semibold text-primary transition hover:bg-primary/10 disabled:opacity-50"
                >
                  {savingIndex
                    ? 'Building index…'
                    : indexState === 'stored'
                      ? 'Rebuild face index'
                      : 'Build face index'}
                </button>
              )}
              <p className="mt-3 text-[11px] text-white/40">
                The face index stores numeric face data (not pictures) of this gallery&apos;s
                photos. Make sure your client consent covers face recognition.
              </p>
            </details>
          )}
        </div>

        {/* Download progress */}
        {dl && (
          <div className="absolute inset-x-4 bottom-4 z-20 rounded-2xl border border-white/10 bg-[#141414]/95 p-4 shadow-2xl backdrop-blur sm:inset-x-8">
            <div className="flex items-center justify-between gap-3 text-sm">
              <span className="flex items-center gap-2 font-medium">
                <Loader2 className="h-4 w-4 animate-spin text-primary" />
                {dl.label}
                {dl.total > 1 ? ` · ${dl.done} / ${dl.total}` : ''}
              </span>
              <button
                type="button"
                onClick={cancelDownload}
                className="text-xs font-semibold text-white/70 transition hover:text-white"
              >
                Cancel
              </button>
            </div>
            {dl.total > 1 && (
              <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/10">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-primary/70 to-primary transition-all"
                  style={{ width: `${dlPercent}%` }}
                />
              </div>
            )}
          </div>
        )}

        {/* Viewer */}
        {vItem && viewer && (
          <div
            className="absolute inset-0 z-10 flex items-center justify-center bg-black/95"
            onClick={() => setViewer(null)}
          >
            <img
              key={vItem.photo.id}
              src={vItem.photo.previewUrl}
              alt={vItem.photo.name}
              onClick={(e) => e.stopPropagation()}
              onError={(e) => {
                const el = e.currentTarget;
                if (el.src !== vItem.photo.thumbUrl) el.src = vItem.photo.thumbUrl;
              }}
              className="max-h-[88%] max-w-[94%] rounded-xl object-contain shadow-2xl"
            />

            <div className="absolute left-4 top-4 rounded-full bg-black/60 px-3 py-1 text-xs text-white/80">
              {viewer.i + 1} / {viewer.items.length}
            </div>

            <div className="absolute right-4 top-4 flex gap-2">
              {canDownload && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    void downloadOne(vItem.photo);
                  }}
                  disabled={!!dl}
                  aria-label="Save this photo"
                  className="flex h-10 items-center gap-2 rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground transition hover:bg-primary/90 disabled:opacity-60"
                >
                  {dl ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                  Save
                </button>
              )}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setViewer(null);
                }}
                aria-label="Close photo"
                className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {viewer.i > 0 && (
              <button
                type="button"
                aria-label="Previous"
                onClick={(e) => {
                  e.stopPropagation();
                  setViewer({ ...viewer, i: viewer.i - 1 });
                }}
                className="absolute left-3 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20"
              >
                <ChevronLeft className="h-6 w-6" />
              </button>
            )}
            {viewer.i < viewer.items.length - 1 && (
              <button
                type="button"
                aria-label="Next"
                onClick={(e) => {
                  e.stopPropagation();
                  setViewer({ ...viewer, i: viewer.i + 1 });
                }}
                className="absolute right-3 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20"
              >
                <ChevronRight className="h-6 w-6" />
              </button>
            )}
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}