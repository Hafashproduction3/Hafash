'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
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
  Camera,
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

export type ClusterInput = {
  photoId: string;
  faceIndex: number;
  stableId: string;
  embedding: Float32Array;
  quality: number;
  rel: number;
  score: number;
  crop?: string;
  cx?: number;
  cy?: number;
};

export type Person = {
  id: string;
  faces: { photoId: string; faceIndex: number; stableId: string }[];
  photoIds: string[];
  rep: { photoId: number | string; faceIndex: number; crop?: string } | null;
  listed: boolean;
  centroid?: Float32Array;
  focus?: Record<string, [number, number]>;
};

export type Thresholds = {
  found: number;
  strict: number;
  maybe: number;
  margin: number;
  floor: number;
};

export type Selection = {
  photos: Map<string, { score: number; tier: 'found' | 'maybe' }>;
  personIds: string[];
};
type Match = {
  photo: GalleryPhoto;
  score: number;
  tier: 'found' | 'maybe';
  focus?: [number, number];
};
type Progress = { done: number; total: number; failed: number; label: string };

type JobEvent =
  | { type: 'list'; photos: GalleryPhoto[] }
  | { type: 'photo'; photo: GalleryPhoto; faces: FaceEmbedding[] };

type IndexJob = {
  controller: AbortController;
  listeners: Set<(event: JobEvent) => void>;
  photos: GalleryPhoto[] | null;
  stats: { failed: number };
  promise: Promise<void>;
};

type Releasable = { width: number; height: number };

declare global {
  interface Window {
    Human?: { Human?: new (config: Record<string, unknown>) => HumanApi };
  }
}

/* -------------------------------------------------------------------------- */
/*  Settings (matching logic is unchanged)                                    */
/* -------------------------------------------------------------------------- */

const R2_PUBLIC_BASE = 'https://pub-e2f68400ff8d4c72ae59bfb7f78a2.r2.dev';
const HUMAN_SCRIPT = '/libs/human.js';
const MODEL_BASE = 'https://vladmandic.github.io/human-models/models/';
const BACK_DETECTOR = 'blazeface-back.json';

const PAGE_SIZE = 300;
const MAX_SELFIES = 3;

const FOUND_THRESHOLD = 0.53;
const MAYBE_THRESHOLD = 0.42;
const DEEP_MIN = 0.36;
const MIN_DETECTION_SCORE = 0.4;

const STRICT_DIRECT = 0.6;
const SAME_PERSON_MARGIN = 0.08;
const MEMBER_FLOOR = 0.45;

const PEOPLE_JOIN = 0.62;
const PEOPLE_MERGE = 0.48;
const MERGE_SHARED_MAX = 0.03;

const ABSORB_SMALL_PHOTOS = 30;
const ABSORB_MIN = 0.45;
const ABSORB_MARGIN = 0.03;
const ATTACH_MIN_REL = 0.03;
const CIRCLE_MIN_REL = 0.04;

const MEMBER_MIN = 0.45;
const MEMBER_SMALL_REL = 0.05;
const MEMBER_SMALL_EXTRA = 0.05;
const CORE_SEED = 0.55;
const CIRCLE_MIN_SCORE = 0.6;
const PAGE_SHOWN = 36;

const LIVE_PUBLISH_MS = 150;
const REBUILD_EVERY = 150;
const DETECT_TIMEOUT_MS = 20_000;

const DEEP_MAX = 0;

const CROP_SIZE = 64;
const CROP_MIN_PX = 28;

const MIN_USABLE_SIDE = 800;

const PHOTO_LIST_MAX_AGE_MS = 30_000;

const MAX_CACHED_GALLERIES = 2;
const MAX_CACHED_FACES = 20000;

type Tuning = { ahead: number; fastSide: number; deepSide: number };

function getTuning(): Tuning {
  const nav =
    typeof navigator === 'undefined'
      ? undefined
      : (navigator as Navigator & { deviceMemory?: number });

  const lowEnd =
    !!nav &&
    ((nav.deviceMemory !== undefined && nav.deviceMemory <= 4) ||
      /Android|iPhone|iPad|Mobile/i.test(nav.userAgent));

  return lowEnd
    ? { ahead: 2, fastSide: 896, deepSide: 1440 }
    : { ahead: 4, fastSide: 960, deepSide: 1600 };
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

const ORIGINAL_FIELD = /(master|original|download|raw|storagekey)/i;
const PREVIEW_ORDER = ['medium', 'preview', 'display', 'large', 'web', 'optimi', 'resized', 'mid'];
const THUMB_ORDER = ['thumb', 'small', 'mini', 'tiny'];

function looksLikeUrl(value: string): boolean {
  return /^https?:\/\//i.test(value);
}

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
/*  Session caches                                                            */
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

      for (const backend of ['webgl', 'cpu']) {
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

/* -------------------------------------------------------------------------- */
/*  Saved face index (Firestore: galleries/{id}/faceIndex/{personDoc})        */
/* -------------------------------------------------------------------------- */

function f32ToB64(a: Float32Array): string {
  const u8 = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  let s = '';
  for (let i = 0; i < u8.length; i += 0x2000) {
    s += String.fromCharCode.apply(null, Array.from(u8.subarray(i, i + 0x2000)));
  }
  return btoa(s);
}

function b64ToF32(b64: string): Float32Array {
  const s = atob(b64);
  const u8 = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u8[i] = s.charCodeAt(i);
  return new Float32Array(u8.buffer);
}

const indexCol = (fs: Firestore, galleryId: string) =>
  collection(fs, 'galleries', galleryId, 'faceIndex');

export type StoredFace = {
  photoId: string;
  embedding: Float32Array;
  cx: number;
  cy: number;
};

const FACES_PER_DOC = 60;

// Every face of the gallery is saved (not just "people groups"), so a selfie is
// compared with each face directly. This is what keeps other people out.
export function collectFacesFromIndex(index: Map<string, Indexed>): StoredFace[] {
  const out: StoredFace[] = [];
  index.forEach((entry, photoId) => {
    const side = Math.max(entry.w, entry.h) || 1;
    for (const face of entry.faces) {
      if (Math.min(face.box[2], face.box[3]) / side < ATTACH_MIN_REL) continue;
      out.push({
        photoId,
        embedding: face.embedding,
        cx: Math.round(((face.box[0] + face.box[2] / 2) / (entry.w || 1)) * 1000) / 1000,
        cy: Math.round(((face.box[1] + face.box[3] / 2) / (entry.h || 1)) * 1000) / 1000,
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

    const all = b64ToF32(x.emb);
    if (all.length < n * dim) return;

    for (let i = 0; i < n; i++) {
      out.push({
        photoId: String(x.photoIds[i]),
        embedding: all.slice(i * dim, (i + 1) * dim),
        cx: Number(x.cx?.[i] ?? 0.5),
        cy: Number(x.cy?.[i] ?? 0.5),
      });
    }
  });

  return out;
}

// Writes the new index first, then removes leftover docs of an older index.
export async function saveStoredFaces(fs: Firestore, galleryId: string, faces: StoredFace[]) {
  const col = indexCol(fs, galleryId);
  const newIds = new Set<string>();

  for (let i = 0; i < faces.length; i += FACES_PER_DOC) {
    const dim = faces[i].embedding.length;
    const chunk = faces.slice(i, i + FACES_PER_DOC).filter((f) => f.embedding.length === dim);
    const merged = new Float32Array(chunk.length * dim);
    chunk.forEach((f, k) => merged.set(f.embedding, k * dim));

    const id = `f${i / FACES_PER_DOC}`;
    newIds.add(id);

    const batch = writeBatch(fs);
    batch.set(doc(col, id), {
      kind: 'faces',
      dim,
      photoIds: chunk.map((f) => f.photoId),
      cx: chunk.map((f) => f.cx),
      cy: chunk.map((f) => f.cy),
      emb: f32ToB64(merged),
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

/* -------------------------------------------------------------------------- */
/*  Gallery list                                                              */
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

function cropFace(canvas: HTMLCanvasElement, box: Box): string | undefined {
  if (typeof document === 'undefined') return undefined;

  try {
    const [x, y, w, h] = box;
    if (Math.min(w, h) < CROP_MIN_PX) return undefined;

    const side = Math.min(Math.max(w, h) * 1.6, canvas.width, canvas.height);
    const sx = Math.max(0, Math.min(canvas.width - side, x + w / 2 - side / 2));
    const sy = Math.max(0, Math.min(canvas.height - side, y + h / 2 - side / 2));

    const out = document.createElement('canvas');
    out.width = CROP_SIZE;
    out.height = CROP_SIZE;

    const ctx = out.getContext('2d');
    if (!ctx) return undefined;

    ctx.drawImage(canvas, sx, sy, side, side, 0, 0, CROP_SIZE, CROP_SIZE);
    const url = out.toDataURL('image/jpeg', 0.7);
    out.width = 0;
    return url;
  } catch {
    return undefined;
  }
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

  for (const face of faces) face.crop = cropFace(canvas, face.box);

  return { faces, w, h, src };
}

/* -------------------------------------------------------------------------- */
/*  Similarity                                                                */
/* -------------------------------------------------------------------------- */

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

/* -------------------------------------------------------------------------- */
/*  People grouping (still used internally for accurate "only me" matching)   */
/* -------------------------------------------------------------------------- */

export type ClusterOptions = {
  join: number;
  merge: number;
  minRel: number;
  goodRel: number;
  goodScore: number;
  absorbSmall: number;
  absorbMin: number;
};

type Cluster = { members: ClusterInput[]; centroid: Float32Array; photos: Set<string> };

function startCluster(item: ClusterInput): Cluster {
  return {
    members: [item],
    centroid: Float32Array.from(item.embedding),
    photos: new Set([item.photoId]),
  };
}

function addToCluster(cluster: Cluster, item: ClusterInput) {
  const n = cluster.members.length;
  const c = cluster.centroid;
  for (let i = 0; i < c.length; i++) c[i] = (c[i] * n + item.embedding[i]) / (n + 1);
  cluster.members.push(item);
  cluster.photos.add(item.photoId);
}

function recomputeCentroid(cluster: Cluster) {
  const c = cluster.centroid;
  c.fill(0);
  for (const m of cluster.members) for (let i = 0; i < c.length; i++) c[i] += m.embedding[i];
  for (let i = 0; i < c.length; i++) c[i] /= cluster.members.length;
}

function blocksMerge(a: Cluster, b: Cluster): boolean {
  const [small, large] = a.photos.size <= b.photos.size ? [a.photos, b.photos] : [b.photos, a.photos];
  const allowed = Math.floor(small.size * MERGE_SHARED_MAX);
  let shared = 0;
  for (const id of small) {
    if (large.has(id) && ++shared > allowed) return true;
  }
  return false;
}

function nearestCluster(
  item: ClusterInput,
  clusters: Cluster[],
  centroids: Float32Array[],
  photoSets: Set<string>[],
  sim: Similarity,
  min: number
): number {
  let best = -1;
  let bestScore = 0;

  for (let c = 0; c < clusters.length; c++) {
    if (photoSets[c].has(item.photoId)) continue;
    const s = sim.atLeast(item.embedding, centroids[c], min);
    if (s > bestScore) {
      bestScore = s;
      best = c;
    }
  }

  return best;
}

function focusOf(members: ClusterInput[]): Record<string, [number, number]> {
  const out: Record<string, [number, number]> = {};
  for (const m of members) {
    if (m.cx === undefined || m.cy === undefined) continue;
    out[m.photoId] = [Math.round(m.cx * 1000) / 1000, Math.round(m.cy * 1000) / 1000];
  }
  return out;
}

export async function clusterFaces(
  items: ClusterInput[],
  sim: Similarity,
  opts: ClusterOptions,
  signal?: AbortSignal
): Promise<Person[]> {
  const usable = items
    .filter((item) => item.rel >= opts.minRel)
    .sort((a, b) => b.quality - a.quality);
  const orphans = items.filter((item) => item.rel < opts.minRel);

  let tick = 0;
  const breathe = async () => {
    if (++tick % 200 === 0) {
      if (signal) throwIfAborted(signal);
      await waitForPaint();
    }
  };

  let clusters: Cluster[] = [];

  for (const item of usable) {
    await breathe();
    const at = nearestCluster(
      item,
      clusters,
      clusters.map((c) => c.centroid),
      clusters.map((c) => c.photos),
      sim,
      opts.join
    );
    if (at >= 0) addToCluster(clusters[at], item);
    else clusters.push(startCluster(item));
  }

  {
    const frozen = clusters.map((c) => c.centroid);
    const next: Cluster[] = frozen.map((c) => ({
      members: [],
      centroid: Float32Array.from(c),
      photos: new Set<string>(),
    }));

    for (const item of usable) {
      await breathe();
      const at = nearestCluster(item, next, frozen, next.map((c) => c.photos), sim, opts.join);
      if (at >= 0) {
        next[at].members.push(item);
        next[at].photos.add(item.photoId);
      } else {
        next.push({ members: [item], centroid: Float32Array.from(item.embedding), photos: new Set([item.photoId]) });
        frozen.push(item.embedding);
      }
    }

    clusters = next.filter((c) => c.members.length > 0);
    clusters.forEach(recomputeCentroid);
  }

  for (let round = 0; round < 8; round++) {
    let merged = false;
    clusters.sort((a, b) => b.members.length - a.members.length);

    for (let i = 0; i < clusters.length; i++) {
      await breathe();
      const a = clusters[i];
      let bestJ = -1;
      let bestScore = 0;

      for (let j = i + 1; j < clusters.length; j++) {
        const b = clusters[j];
        if (blocksMerge(a, b)) continue;
        const s = sim.atLeast(a.centroid, b.centroid, opts.merge);
        if (s > bestScore) {
          bestScore = s;
          bestJ = j;
        }
      }

      if (bestJ >= 0) {
        const b = clusters[bestJ];
        const na = a.members.length;
        const nb = b.members.length;
        for (let k = 0; k < a.centroid.length; k++) {
          a.centroid[k] = (a.centroid[k] * na + b.centroid[k] * nb) / (na + nb);
        }
        a.members.push(...b.members);
        b.photos.forEach((id) => a.photos.add(id));
        clusters.splice(bestJ, 1);
        i--;
        merged = true;
      }
    }

    if (!merged) break;
  }

  const absorbSmallGroups = async () => {
    const bestFaces = (c: Cluster, n: number) =>
      [...c.members].sort((a, b) => b.quality - a.quality).slice(0, n);
    const refsCache = new Map<Cluster, ClusterInput[]>();

    clusters.sort((a, b) => b.photos.size - a.photos.size);

    for (let s = clusters.length - 1; s >= 0; s--) {
      await breathe();
      const small = clusters[s];
      if (small.photos.size > opts.absorbSmall) continue;

      const probe = bestFaces(small, 5);
      let bestIdx = -1;
      let bestScore = 0;
      let second = 0;

      for (let l = 0; l < clusters.length; l++) {
        const big = clusters[l];
        if (l === s || big.photos.size < Math.max(15, small.photos.size * 2)) continue;
        if (blocksMerge(small, big)) continue;

        let refs = refsCache.get(big);
        if (!refs) {
          refs = bestFaces(big, 24);
          refsCache.set(big, refs);
        }

        let sum = 0;
        for (const p of probe) {
          let m = 0;
          for (const r of refs) {
            const v = sim.score(p.embedding, r.embedding);
            if (v > m) m = v;
          }
          sum += m;
        }

        const score = Math.max(sum / probe.length, sim.score(small.centroid, big.centroid));
        if (score > bestScore) {
          second = bestScore;
          bestScore = score;
          bestIdx = l;
        } else if (score > second) {
          second = score;
        }
      }

      if (bestIdx >= 0 && bestScore >= opts.absorbMin && bestScore - second >= ABSORB_MARGIN) {
        const big = clusters[bestIdx];
        big.members.push(...small.members);
        small.photos.forEach((id) => big.photos.add(id));
        recomputeCentroid(big);
        refsCache.delete(big);
        clusters.splice(s, 1);
      }
    }
  };

  await absorbSmallGroups();

  {
    const coreOf = (c: Cluster): Float32Array => {
      const sorted = [...c.members].sort((a, b) => b.quality - a.quality);
      const pool = sorted.slice(0, 40);

      const mean = (list: ClusterInput[]) => {
        const out = new Float32Array(list[0].embedding.length);
        for (const m of list) for (let i = 0; i < out.length; i++) out[i] += m.embedding[i];
        for (let i = 0; i < out.length; i++) out[i] /= list.length;
        return out;
      };

      if (pool.length < 3) return mean(pool);

      let medoid = pool[0];
      let medoidAvg = -1;
      for (let i = 0; i < pool.length; i++) {
        let sum = 0;
        for (let j = 0; j < pool.length; j++) {
          if (i !== j) sum += sim.score(pool[i].embedding, pool[j].embedding);
        }
        const avg = sum / (pool.length - 1);
        if (avg > medoidAvg) {
          medoidAvg = avg;
          medoid = pool[i];
        }
      }

      const seeds = sorted
        .filter((m) => m === medoid || sim.atLeast(m.embedding, medoid.embedding, CORE_SEED) > 0)
        .slice(0, 80);

      return mean(seeds.length ? seeds : [medoid]);
    };

    const cores = clusters.map(coreOf);
    const next: Cluster[] = cores.map((core) => ({
      members: [],
      centroid: Float32Array.from(core),
      photos: new Set<string>(),
    }));
    const leftovers: ClusterInput[] = [];

    for (const item of usable) {
      await breathe();
      const need = MEMBER_MIN + (item.rel < MEMBER_SMALL_REL ? MEMBER_SMALL_EXTRA : 0);
      let best = -1;
      let bestScore = 0;

      for (let c = 0; c < next.length; c++) {
        if (next[c].photos.has(item.photoId)) continue;
        const score = sim.atLeast(item.embedding, cores[c], need);
        if (score > bestScore) {
          bestScore = score;
          best = c;
        }
      }

      if (best >= 0) {
        next[best].members.push(item);
        next[best].photos.add(item.photoId);
      } else {
        leftovers.push(item);
      }
    }

    clusters = next.filter((c) => c.members.length > 0);
    clusters.forEach(recomputeCentroid);

    const extra: Cluster[] = [];
    for (const item of leftovers) {
      await breathe();
      const at = nearestCluster(
        item,
        extra,
        extra.map((c) => c.centroid),
        extra.map((c) => c.photos),
        sim,
        opts.join
      );
      if (at >= 0) addToCluster(extra[at], item);
      else extra.push(startCluster(item));
    }
    clusters.push(...extra);
  }

  await absorbSmallGroups();

  const people: Person[] = clusters.map((cluster) => {
    const byQuality = [...cluster.members].sort((a, b) => b.quality - a.quality);
    const first = byQuality[0];
    const isGood = (m: ClusterInput) => m.rel >= opts.goodRel && m.score >= opts.goodScore;
    const good = byQuality.filter(isGood);
    const rep = good.find((m) => m.crop) ?? byQuality.find((m) => m.crop) ?? first;

    return {
      id: `${first.photoId}:${first.faceIndex}`,
      faces: cluster.members.map((m) => ({
        photoId: m.photoId,
        faceIndex: m.faceIndex,
        stableId: m.stableId,
      })),
      photoIds: [...cluster.photos],
      rep: { photoId: rep.photoId, faceIndex: rep.faceIndex, crop: rep.crop },
      listed: good.length > 0,
      centroid: cluster.centroid,
      focus: focusOf(cluster.members),
    };
  });

  for (const item of orphans) {
    people.push({
      id: `${item.photoId}:${item.faceIndex}`,
      faces: [{ photoId: item.photoId, faceIndex: item.faceIndex, stableId: item.stableId }],
      photoIds: [item.photoId],
      rep: { photoId: item.photoId, faceIndex: item.faceIndex, crop: item.crop },
      listed: false,
    });
  }

  people.sort((a, b) => b.photoIds.length - a.photoIds.length);
  return people;
}

/* -------------------------------------------------------------------------- */
/*  "Only me" selection                                                       */
/* -------------------------------------------------------------------------- */

export function selectMyPhotos(
  people: Person[],
  faceScore: (photoId: string, faceIndex: number) => number,
  th: Thresholds
): Selection {
  const evidence = people.map((p) => {
    if (p.faces.length < 2) {
      const s = p.faces.length === 1 ? faceScore(p.faces[0].photoId, p.faces[0].faceIndex) : 0;
      return s * 0.85;
    }
    const scores = p.faces
      .map((f) => faceScore(f.photoId, f.faceIndex))
      .sort((a, b) => b - a);
    return (scores[0] + scores[1]) / 2;
  });

  const top = evidence.reduce((m, v) => Math.max(m, v), 0);
  const included = new Set<number>();

  if (top >= th.found) {
    const floor = Math.max(th.found, top - th.margin);
    evidence.forEach((value, i) => {
      if (value >= floor) included.add(i);
    });
  }

  const photos = new Map<string, { score: number; tier: 'found' | 'maybe' }>();

  const put = (id: string, score: number, tier: 'found' | 'maybe') => {
    const current = photos.get(id);
    if (
      !current ||
      (tier === 'found' && current.tier !== 'found') ||
      (tier === current.tier && score > current.score)
    ) {
      photos.set(id, { score, tier });
    }
  };

  people.forEach((person, i) => {
    const multi = person.photoIds.length >= 2;

    for (const face of person.faces) {
      const s = faceScore(face.photoId, face.faceIndex);

      if (included.has(i) && s >= th.floor) put(face.photoId, Math.max(s, th.found), 'found');
      else if (s >= th.strict && !multi) put(face.photoId, s, 'found');
      else if (s >= th.maybe) put(face.photoId, s, 'maybe');
    }
  });

  return { photos, personIds: [...included].map((i) => people[i].id) };
}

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
/*  UI helpers                                                                */
/* -------------------------------------------------------------------------- */

type GridItem = { photo: GalleryPhoto; score?: number; focus?: [number, number] };

function ResultTile({
  item,
  muted,
  showScore,
  onOpen,
}: {
  item: GridItem;
  muted?: boolean;
  showScore: boolean;
  onOpen: () => void;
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

  useEffect(() => {
    setStep(0);
  }, [chain]);

  const src = chain[Math.min(step, chain.length - 1)];

  return (
    <button
      type="button"
      onClick={onOpen}
      className={`group relative aspect-[4/5] overflow-hidden rounded-xl bg-white/5 ring-1 ring-white/10 transition hover:ring-primary/50 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
        muted ? 'opacity-80' : ''
      }`}
    >
      <img
        src={src}
        alt={photo.name}
        loading="lazy"
        decoding="async"
        onError={() => setStep((s) => (s < chain.length - 1 ? s + 1 : s))}
        style={
          focus
            ? { objectPosition: `${Math.round(focus[0] * 100)}% ${Math.round(focus[1] * 100)}%` }
            : undefined
        }
        className="h-full w-full object-cover transition duration-500 group-hover:scale-105"
      />
      {showScore && score !== undefined && (
        <span className="absolute left-2 top-2 rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold text-white">
          {(score * 100).toFixed(0)}%
        </span>
      )}
    </button>
  );
}

function ResultGrid({
  items,
  muted = false,
  isOwner,
  onOpen,
}: {
  items: GridItem[];
  muted?: boolean;
  isOwner: boolean;
  onOpen: (index: number) => void;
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
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-3 lg:grid-cols-4">
        {items.slice(0, shown).map((item, i) => (
          <ResultTile
            key={item.photo.id}
            item={item}
            muted={muted}
            showScore={isOwner}
            onOpen={() => onOpen(i)}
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

const THRESHOLDS: Thresholds = {
  found: FOUND_THRESHOLD,
  strict: STRICT_DIRECT,
  maybe: MAYBE_THRESHOLD,
  margin: SAME_PERSON_MARGIN,
  floor: MEMBER_FLOOR,
};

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
  const [backend, setBackend] = useState('');
  const [selfieThumbs, setSelfieThumbs] = useState<string[]>([]);
  const [report, setReport] = useState<FieldReport | null>(null);
  const [allPhotos, setAllPhotos] = useState<GalleryPhoto[]>([]);
  const [, setPeople] = useState<Person[]>([]);
  const [storedCount, setStoredCount] = useState(0);
  const [showMaybe, setShowMaybe] = useState(false);
  const [indexState, setIndexState] = useState<IndexState>('loading');
  const [savingIndex, setSavingIndex] = useState(false);
  const [viewer, setViewer] = useState<{ items: GridItem[]; i: number } | null>(null);

  const peopleJoin = PEOPLE_JOIN;

  const humanRef = useRef<HumanApi | null>(null);
  const simRef = useRef<Similarity | null>(null);
  const searchBusyRef = useRef(false);
  const searchCtlRef = useRef<AbortController | null>(null);
  const jobRef = useRef<IndexJob | null>(null);
  const thumbsRef = useRef<string[]>([]);
  const lastTickRef = useRef(0);
  const prewarmedRef = useRef<string | null>(null);
  const peopleRef = useRef<Person[]>([]);
  const builtVersionRef = useRef(-1);
  const buildingRef = useRef<Promise<Person[]> | null>(null);
  const builtJoinRef = useRef(PEOPLE_JOIN);
  const liveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const storedRef = useRef(false);
  const storedFacesRef = useRef<StoredFace[]>([]);

  const pushProgress = useCallback((next: Progress, force = false) => {
    const now = performance.now();
    if (force || now - lastTickRef.current > 80) {
      lastTickRef.current = now;
      setProgress(next);
    }
  }, []);

  const revokeThumbs = useCallback(() => {
    thumbsRef.current.forEach((url) => URL.revokeObjectURL(url));
    thumbsRef.current = [];
    setSelfieThumbs([]);
  }, []);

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

    // Reset refs immediately when the gallery changes. Otherwise a previous
    // gallery's saved embeddings can be searched against the newly opened gallery.
    storedRef.current = false;
    storedFacesRef.current = [];
    setStoredCount(0);
    setIndexState('loading');
    setAllPhotos([]);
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

      setReport(list.report);
      setAllPhotos(list.photos);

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
      thumbsRef.current.forEach((url) => URL.revokeObjectURL(url));
      thumbsRef.current = [];
      prewarmedRef.current = null;
      peopleRef.current = [];
      if (liveTimerRef.current) {
        clearTimeout(liveTimerRef.current);
        liveTimerRef.current = null;
      }
      clearGalleryCache(galleryId);
    };
  }, [galleryId]);

  // Modal: lock page scroll + Escape closes (viewer first).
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

  /* ------------------------------- grouping -------------------------------- */

  const rebuildPeople = useCallback(
    async (signal?: AbortSignal): Promise<Person[]> => {
      const sim = simRef.current;
      if (!sim) return peopleRef.current;
      if (builtVersionRef.current === getIndexVersion() && builtJoinRef.current === peopleJoin) {
        return peopleRef.current;
      }
      if (buildingRef.current) return buildingRef.current;

      const run = (async () => {
        try {
          const version = getIndexVersion();
          const join = peopleJoin;
          const items: ClusterInput[] = [];

          getIndex(galleryId).forEach((entry, photoId) => {
            entry.faces.forEach((face, faceIndex) => {
              const side = Math.max(entry.w, entry.h) || 1;
              items.push({
                photoId,
                faceIndex,
                stableId: face.stableId,
                embedding: face.embedding,
                quality: face.score * ((face.box[2] * face.box[3]) / (side * side)),
                rel: Math.min(face.box[2], face.box[3]) / side,
                score: face.score,
                crop: face.crop,
                cx: (face.box[0] + face.box[2] / 2) / (entry.w || 1),
                cy: (face.box[1] + face.box[3] / 2) / (entry.h || 1),
              });
            });
          });

          const result = await clusterFaces(
            items,
            sim,
            {
              join,
              merge: PEOPLE_MERGE,
              minRel: ATTACH_MIN_REL,
              goodRel: CIRCLE_MIN_REL,
              goodScore: CIRCLE_MIN_SCORE,
              absorbSmall: ABSORB_SMALL_PHOTOS,
              absorbMin: ABSORB_MIN,
            },
            signal
          );

          peopleRef.current = result;
          builtVersionRef.current = version;
          builtJoinRef.current = join;
          setPeople(result);
          return result;
        } finally {
          buildingRef.current = null;
        }
      })();

      buildingRef.current = run;
      return run;
    },
    [galleryId, peopleJoin]
  );

  /* ------------------------- gallery index (shared job) --------------------- */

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
      setReport(list.report);
      setAllPhotos(list.photos);
      emit({ type: 'list', photos: list.photos });

      if (!list.photos.length) {
        throw new Error('No accessible photos were found in this gallery.');
      }

      const index = getIndex(galleryId);
      const todo = list.photos.filter((photo) => !index.has(photo.id));

      let done = list.photos.length - todo.length;
      let failed = 0;
      const total = list.photos.length;
      let lastRebuildAt = 0;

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
              emit({ type: 'photo', photo, faces: out.faces });
            } else {
              failed++;
              job.stats.failed = failed;
            }

            pushProgress({ done, total, failed, label: 'Scanning photos' });

            const gap = Math.min(REBUILD_EVERY, Math.max(10, Math.floor(lastRebuildAt / 2)));
            if (done - lastRebuildAt >= gap) {
              lastRebuildAt = done;
              void rebuildPeople(signal).catch(() => undefined);
            }
          }
        );
      }

      pushProgress({ done, total, failed, label: 'Matching' }, true);

      if (todo.length && failed === todo.length) {
        throw new Error(
          isOwner
            ? 'None of the gallery photos could be downloaded for scanning. Check the R2 bucket CORS rules and that the photo URLs are public.'
            : 'The photos could not be loaded for scanning. Please try again later.'
        );
      }

      await rebuildPeople(signal);
      pushProgress({ done, total, failed, label: 'Done' }, true);
    })().finally(() => {
      if (jobRef.current === job) jobRef.current = null;
      setPreparing(false);
    });

    jobRef.current = job;
    return job;
  }, [firestore, galleryId, isOwner, pushProgress, rebuildPeople, tuning]);

  // Owner only: scan the gallery (if needed) and save the index to Firestore.
  const saveIndex = useCallback(async () => {
    setSavingIndex(true);
    setError('');
    try {
      const job = ensureJob();
      await job.promise;
      const faces = collectFacesFromIndex(getIndex(galleryId));
      if (!faces.length) throw new Error('No faces were found in this gallery.');
      await saveStoredFaces(firestore, galleryId, faces);
      storedFacesRef.current = faces;
      setStoredCount(faces.length);
      storedRef.current = true;
      setIndexState('stored');
      setStatus('Face index saved. Clients get instant results now.');
    } catch (e) {
      if (!isAbort(e)) {
        setError(e instanceof Error ? e.message : 'Could not save the face index.');
      }
    } finally {
      setSavingIndex(false);
    }
  }, [ensureJob, firestore, galleryId, rebuildPeople]);

  // No saved index: scan in the background (slow mode). Owner's scan is saved automatically.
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

  /* ------------------------ fast search (saved index) ----------------------- */

  const searchStored = useCallback(
    async (files: File[]) => {
      const human = humanRef.current;
      const sim = simRef.current;
      if (!human || !sim || searchBusyRef.current || !files.length) return;

      files = files.slice(0, MAX_SELFIES);
      searchBusyRef.current = true;

      setBusy(true);
      setError('');
      setMatches([]);
      setHasSearched(false);
      setShowMaybe(false);
      setStatus('Finding you…');

      revokeThumbs();
      thumbsRef.current = files.map((file) => URL.createObjectURL(file));
      setSelfieThumbs(thumbsRef.current);

      try {
        const embs: Float32Array[] = [];

        for (const file of files) {
          const url = URL.createObjectURL(file);
          let canvas: HTMLCanvasElement | null = null;

          try {
            ({ canvas } = await loadImageCanvas(url, 960));
            const faces = await withTimeout(serialDetect(human, canvas, true), DETECT_TIMEOUT_MS);
            if (faces.length) {
              embs.push([...faces].sort((a, b) => b.area - a.area)[0].embedding);
            }
          } catch (e) {
            console.warn('Selfie skipped:', e);
          } finally {
            URL.revokeObjectURL(url);
            if (canvas) releaseCanvas(canvas);
          }
        }

        if (!embs.length) {
          throw new Error('No face found. Try a clear, well-lit photo facing the camera.');
        }

        const byId = new Map(allPhotos.map((p) => [p.id, p]));
        const stored = storedFacesRef.current;

        // Rebuild the same person clusters used by the normal search path.
        // The old saved-index path compared every face independently and
        // returned any face over 0.50, which caused unrelated people to appear.
        const perPhoto = new Map<string, StoredFace[]>();
        stored.forEach((face) => {
          const bucket = perPhoto.get(face.photoId) ?? [];
          bucket.push(face);
          perPhoto.set(face.photoId, bucket);
        });

        const clusterInputs: ClusterInput[] = [];
        const faceScores = new Map<string, number[]>();

        perPhoto.forEach((faces, photoId) => {
          const scores = new Array<number>(faces.length).fill(0);
          faces.forEach((face, faceIndex) => {
            clusterInputs.push({
              photoId,
              faceIndex,
              stableId: `${photoId}:${faceIndex}`,
              embedding: face.embedding,
              // The saved format predates persisted face-box quality. Faces
              // were already filtered by ATTACH_MIN_REL when the index was built.
              quality: 1,
              rel: ATTACH_MIN_REL + 0.001,
              score: 1,
              cx: face.cx,
              cy: face.cy,
            });
          });
          faceScores.set(photoId, scores);
        });

        const crowd = await clusterFaces(
          clusterInputs,
          sim,
          {
            join: PEOPLE_JOIN,
            merge: PEOPLE_MERGE,
            minRel: ATTACH_MIN_REL,
            goodRel: CIRCLE_MIN_REL,
            goodScore: CIRCLE_MIN_SCORE,
            absorbSmall: ABSORB_SMALL_PHOTOS,
            absorbMin: ABSORB_MIN,
          }
        );

        perPhoto.forEach((faces, photoId) => {
          const scores = faceScores.get(photoId)!;
          faces.forEach((face, faceIndex) => {
            let best = 0;
            for (const selfie of embs) {
              best = Math.max(best, sim.score(selfie, face.embedding));
            }
            scores[faceIndex] = best;
          });
        });

        // Apply the exact same "Only me" selection rules as the full scan:
        // cluster-level consensus, top-person margin, and member floor.
        const selection = selectMyPhotos(
          crowd,
          (photoId, faceIndex) => faceScores.get(photoId)?.[faceIndex] ?? 0,
          THRESHOLDS
        );

        const list: Match[] = [];
        selection.photos.forEach((value, photoId) => {
          const photo = byId.get(photoId);
          if (!photo) return;
          list.push({ photo, score: value.score, tier: value.tier });
        });

        list.sort((a, b) => b.score - a.score);

        setMatches(list);
        setHasSearched(true);
        const n = list.filter((m) => m.tier === 'found').length;
        setStatus(n ? `${n} photos found` : 'No sure matches');
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Face search failed.');
        setStatus('Search could not be completed.');
      } finally {
        searchBusyRef.current = false;
        setBusy(false);
      }
    },
    [allPhotos, revokeThumbs]
  );

  /* ---------------------------- search (slow mode) --------------------------- */

  const search = useCallback(
    async (files: File[]) => {
      const human = humanRef.current;
      const sim = simRef.current;
      if (!human || !sim || searchBusyRef.current || !files.length) return;

      files = files.slice(0, MAX_SELFIES);

      const controller = new AbortController();
      const { signal } = controller;
      searchCtlRef.current = controller;
      searchBusyRef.current = true;

      const startedAt = performance.now();

      setBusy(true);
      setError('');
      setMatches([]);
      setHasSearched(false);
      setShowMaybe(false);
      setStatus('Analyzing your photo…');

      revokeThumbs();
      thumbsRef.current = files.map((file) => URL.createObjectURL(file));
      setSelfieThumbs(thumbsRef.current);

      const faceScores = new Map<string, number[]>();
      let photos: GalleryPhoto[] = [];
      let selfies: Float32Array[] = [];

      const scoreEntry = (id: string, faces: FaceEmbedding[]) => {
        faceScores.set(
          id,
          faces.map((face) => {
            let best = 0;
            for (const selfie of selfies) best = Math.max(best, sim.score(selfie, face.embedding));
            return best;
          })
        );
      };

      const photoBest = (id: string) => (faceScores.get(id) ?? []).reduce((m, v) => Math.max(m, v), 0);

      const scheduleLive = () => {
        if (liveTimerRef.current) return;
        liveTimerRef.current = setTimeout(() => {
          liveTimerRef.current = null;
          publishProvisional();
        }, LIVE_PUBLISH_MS);
      };

      const publishProvisional = () => {
        const list: Match[] = [];

        for (const photo of photos) {
          const score = photoBest(photo.id);
          if (score >= MAYBE_THRESHOLD) {
            list.push({ photo, score, tier: 'maybe' });
          }
        }

        list.sort((a, b) => b.score - a.score);
        setMatches(list);
      };

      let lastFound = new Set<string>();

      const publishFinal = (crowd: Person[]) => {
        const byId = new Map(photos.map((p) => [p.id, p]));
        const selection = selectMyPhotos(
          crowd,
          (photoId, faceIndex) => faceScores.get(photoId)?.[faceIndex] ?? 0,
          THRESHOLDS
        );

        const list: Match[] = [];
        lastFound = new Set<string>();

        selection.photos.forEach((value, id) => {
          const photo = byId.get(id);
          if (!photo) return;
          list.push({ photo, score: value.score, tier: value.tier });
          if (value.tier === 'found') lastFound.add(id);
        });

        list.sort((a, b) => b.score - a.score);
        setMatches(list);
      };

      let job: IndexJob | null = null;
      let listener: ((event: JobEvent) => void) | null = null;
      const stopJobOnAbort = () => jobRef.current?.controller.abort();
      signal.addEventListener('abort', stopJobOnAbort, { once: true });

      try {
        for (const file of files) {
          const url = URL.createObjectURL(file);
          let canvas: HTMLCanvasElement | null = null;

          try {
            ({ canvas } = await loadImageCanvas(url, 960, signal));
            const faces = await withTimeout(serialDetect(human, canvas, true), DETECT_TIMEOUT_MS);
            if (faces.length) {
              selfies.push([...faces].sort((a, b) => b.area - a.area)[0].embedding);
            }
          } catch (e) {
            if (isAbort(e)) throw e;
            console.warn('Selfie skipped:', e);
          } finally {
            URL.revokeObjectURL(url);
            if (canvas) releaseCanvas(canvas);
          }
        }

        if (!selfies.length) {
          throw new Error('No face found. Try a clear, well-lit photo facing the camera.');
        }

        throwIfAborted(signal);
        setStatus('Searching the gallery…');

        job = ensureJob();
        const index = getIndex(galleryId);

        listener = (event: JobEvent) => {
          if (event.type === 'list') {
            photos = event.photos;
            faceScores.clear();

            for (const photo of photos) {
              const entry = index.get(photo.id);
              if (entry) scoreEntry(photo.id, entry.faces);
            }

            publishProvisional();
          } else {
            scoreEntry(event.photo.id, event.faces);
            if (photoBest(event.photo.id) >= MAYBE_THRESHOLD) scheduleLive();
          }
        };

        job.listeners.add(listener);
        if (job.photos) listener({ type: 'list', photos: job.photos });

        await job.promise;

        setStatus('Matching you with the gallery…');
        let crowd = await rebuildPeople(signal);
        publishFinal(crowd);

        const close = photos
          .filter((photo) => {
            const score = photoBest(photo.id);
            return (
              score >= DEEP_MIN &&
              score < STRICT_DIRECT &&
              !lastFound.has(photo.id) &&
              !index.get(photo.id)?.deep
            );
          })
          .sort((a, b) => photoBest(b.id) - photoBest(a.id))
          .slice(0, DEEP_MAX);

        let deepFailed = 0;
        let deepChanged = false;

        if (close.length) {
          setStatus(`Double-checking ${close.length} close photos…`);
          pushProgress({ done: 0, total: close.length, failed: 0, label: 'Double-checking' }, true);

          await runPipeline<GalleryPhoto, HTMLCanvasElement, ScanOut>(
            close,
            tuning.ahead,
            signal,
            (photo) => loadForScan([{ url: photo.url, kind: 'original' }], tuning.deepSide, signal),
            (canvas) => scanDetect(human, canvas),
            (photo, out, count) => {
              if (out) {
                remember(index, photo.id, {
                  faces: out.faces,
                  deep: true,
                  rev: photo.rev,
                  w: out.w,
                  h: out.h,
                  src: out.src,
                });
                scoreEntry(photo.id, out.faces);
                deepChanged = true;
              } else {
                deepFailed++;
              }

              pushProgress({ done: count, total: close.length, failed: deepFailed, label: 'Double-checking' });
            }
          );

          if (deepChanged) {
            crowd = await rebuildPeople(signal);
            publishFinal(crowd);
          }
        }

        const took = (performance.now() - startedAt) / 1000;
        setHasSearched(true);
        setStatus(`${lastFound.size} photos found in ${took.toFixed(1)}s`);
      } catch (e) {
        if (isAbort(e)) {
          publishProvisional();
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
        selfies = [];
        searchCtlRef.current = null;
        searchBusyRef.current = false;
        setBusy(false);
      }
    },
    [ensureJob, galleryId, pushProgress, rebuildPeople, revokeThumbs, tuning]
  );

  const stopSearch = () => {
    searchCtlRef.current?.abort();
    jobRef.current?.controller.abort();
  };

  const clearSearch = () => {
    stopSearch();
    setMatches([]);
    setHasSearched(false);
    setError('');
    setViewer(null);
    revokeThumbs();
    setStatus('Ready');
  };

  /* --------------------------------- render -------------------------------- */

  const percent = progress.total ? Math.round((progress.done / progress.total) * 100) : 0;
  const found = useMemo(() => matches.filter((m) => m.tier === 'found'), [matches]);
  const maybe = useMemo(() => matches.filter((m) => m.tier === 'maybe'), [matches]);
  const locked = !ready || busy;
  const showBar = busy && indexState !== 'stored';

  // Let the gallery page show "N photos" on the button.
  useEffect(() => {
    onCountChange?.(hasSearched ? found.length : 0);
  }, [found.length, hasSearched, onCountChange]);

  const pick = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files || [])
      .filter((file) => file.type.startsWith('image/'))
      .slice(0, MAX_SELFIES);
    event.target.value = '';
    if (!files.length) return;
    void (storedRef.current ? searchStored(files) : search(files));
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

  const showStart = !busy && !hasSearched;
  const cardCls = `group flex flex-1 cursor-pointer flex-col items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-7 text-center transition hover:border-primary/60 hover:bg-primary/5 ${
    locked ? 'pointer-events-none opacity-50' : ''
  }`;

  const vItem = viewer ? viewer.items[viewer.i] : null;

  return createPortal(
    <div
      className="fixed inset-0 z-[130] flex items-end justify-center bg-black/80 backdrop-blur-md sm:items-center sm:p-6"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Find my photos"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative flex max-h-[94vh] w-full flex-col overflow-hidden rounded-t-3xl border border-white/10 bg-[#0d0d0d] text-white shadow-[0_40px_120px_rgba(0,0,0,0.7)] sm:max-w-3xl sm:rounded-3xl"
      >
        <div className="pointer-events-none absolute -top-24 left-1/2 h-48 w-[28rem] -translate-x-1/2 rounded-full bg-primary/20 blur-3xl" />

        {/* Header */}
        <div className="relative flex items-start justify-between gap-4 px-5 pb-3 pt-5 sm:px-8 sm:pt-7">
          <div className="flex items-center gap-3">
            <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-primary/15 ring-1 ring-primary/40">
              <ScanFace className="h-5 w-5 text-primary" />
            </span>
            <div>
              <h2 className="font-headline text-xl font-bold leading-tight sm:text-2xl">
                {hasSearched ? 'Your photos' : 'Find my photos'}
              </h2>
              <p className="text-xs text-white/60 sm:text-sm">
                {hasSearched
                  ? found.length
                    ? `${found.length} photo${found.length === 1 ? '' : 's'} with you in them`
                    : 'We could not find a match'
                  : 'Add a selfie and we will find every photo you are in.'}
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

          {/* Start */}
          {showStart && (
            <>
              <div className="flex flex-col gap-3 sm:flex-row">
                <label className={cardCls}>
                  <span className="flex h-14 w-14 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-[0_10px_30px_rgba(212,175,55,0.35)] transition group-hover:scale-105">
                    <Camera className="h-6 w-6" />
                  </span>
                  <span className="font-semibold">Take a selfie</span>
                  <span className="text-xs text-white/55">Use your front camera</span>
                  <input
                    className="sr-only"
                    type="file"
                    accept="image/*"
                    capture="user"
                    disabled={locked}
                    onChange={pick}
                  />
                </label>

                <label className={cardCls}>
                  <span className="flex h-14 w-14 items-center justify-center rounded-full border border-primary/50 text-primary transition group-hover:scale-105">
                    <ImagePlus className="h-6 w-6" />
                  </span>
                  <span className="font-semibold">Upload a photo</span>
                  <span className="text-xs text-white/55">Pick up to {MAX_SELFIES} from your gallery</span>
                  <input
                    className="sr-only"
                    type="file"
                    accept="image/*"
                    multiple
                    disabled={locked}
                    onChange={pick}
                  />
                </label>
              </div>

              {!ready && !error && (
                <p className="mt-4 flex items-center justify-center gap-2 text-xs text-white/55">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> Getting ready…
                </p>
              )}

              {ready && (
                <p className="mt-4 text-center text-xs text-white/55">
                  Tip: a clear, front-facing photo works best. Add more than one for better accuracy.
                </p>
              )}
            </>
          )}

          {/* Searching */}
          {busy && (
            <div className="flex flex-col items-center py-8 text-center">
              <div className="relative flex items-center justify-center">
                <span className="absolute h-28 w-28 animate-ping rounded-full bg-primary/20" />
                <div className="relative flex -space-x-3">
                  {selfieThumbs.map((src, i) => (
                    <img
                      key={src}
                      src={src}
                      alt={`Selfie ${i + 1}`}
                      className="h-20 w-20 rounded-full border-2 border-primary object-cover shadow-xl"
                    />
                  ))}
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

          {/* Live results while searching (slow mode) */}
          {busy && foundItems.length > 0 && (
            <div className="mt-2">
              <ResultGrid
                key="live"
                items={foundItems}
                isOwner={isOwner}
                onOpen={(i) => setViewer({ items: foundItems, i })}
              />
            </div>
          )}

          {/* Results */}
          {!busy && hasSearched && (
            <div>
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex -space-x-2">
                  {selfieThumbs.map((src, i) => (
                    <img
                      key={src}
                      src={src}
                      alt={`Selfie ${i + 1}`}
                      className="h-10 w-10 rounded-full border-2 border-primary object-cover"
                    />
                  ))}
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={clearSearch}
                    className="rounded-full bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground hover:bg-primary/90"
                  >
                    Search again
                  </button>
                </div>
              </div>

              {foundItems.length > 0 ? (
                <ResultGrid
                  key="found"
                  items={foundItems}
                  isOwner={isOwner}
                  onOpen={(i) => setViewer({ items: foundItems, i })}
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
                    className="rounded-full border border-white/20 px-4 py-2 text-sm text-white/85 hover:bg-white/10"
                  >
                    {showMaybe ? 'Hide less certain photos' : `Show less certain photos (${maybe.length})`}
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
                        onOpen={(i) => setViewer({ items: maybeItems, i })}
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
              {ready && !preparing && !busy && indexState !== 'loading' && (
                <button
                  type="button"
                  onClick={() => void saveIndex()}
                  disabled={savingIndex}
                  className="mt-3 rounded-full border border-primary/50 px-4 py-2 text-xs font-semibold text-primary hover:bg-primary/10 disabled:opacity-50"
                >
                  {savingIndex
                    ? 'Building index…'
                    : indexState === 'stored'
                      ? 'Rebuild face index'
                      : 'Build face index'}
                </button>
              )}
              <p className="mt-3 text-[11px] text-white/40">
                The face index stores small face thumbnails and average face data with this gallery.
                Make sure your client consent covers face recognition.
              </p>
            </details>
          )}
        </div>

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
              {canOpenOriginal && (
                <a
                  href={vItem.photo.url}
                  target="_blank"
                  rel="noreferrer"
                  onClick={(e) => e.stopPropagation()}
                  aria-label="Open full size"
                  className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20"
                >
                  <Download className="h-5 w-5" />
                </a>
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