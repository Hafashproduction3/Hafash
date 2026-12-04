/**
 * face-match.ts  ->  put this file at  src/lib/face-match.ts
 *
 * Pure helpers used by FaceRecognitionPanel. No React, no Firebase, no Human.js
 * imports, so every function here can be tested on its own.
 *
 * What it adds on top of "compare selfie with every face":
 *  1. selfieEmbedding  - selfie + its mirror image are averaged (less sensitive to head turn)
 *  2. matchFaces       - sure matches become extra references (side faces, far faces),
 *                        two of them must agree, small faces need a higher score,
 *                        borderline matches that nobody supports are demoted (look-alikes)
 *  3. detectTiles      - group photos are scanned again in 4 overlapping tiles
 *                        so small faces in the crowd are found too
 */

export type Box = [number, number, number, number]; // x, y, width, height

export type SimLike = {
  score: (a: ArrayLike<number>, b: ArrayLike<number>) => number;
  atLeast: (a: ArrayLike<number>, b: ArrayLike<number>, min: number) => number;
};

export type FaceRow = {
  photoId: string;
  embedding: Float32Array;
  cx: number; // face centre, 0..1
  cy: number;
  rl: number; // smaller face side / longer photo side (0..1)
};

export type MatchHit = {
  photoId: string;
  score: number;
  tier: 'found' | 'maybe';
  cx: number;
  cy: number;
};

export type MatchConfig = {
  found: number; // direct score needed for "found"
  maybe: number; // direct score needed for "maybe"
  scanMin: number; // below this a face is ignored quickly
  seedMin: number; // "very sure" faces become extra references
  seedMinRel: number; // seeds must be at least this big
  seedMax: number;
  seedScanMin: number;
  expFound: number; // support from seeds needed to promote a face to found
  expBaseMin: number; // ...but the selfie must not be clearly against it
  expMaybe: number;
  smallRel: number; // faces smaller than this are noisy
  smallExtra: number; // extra score small faces need
  borderHi: number; // found below this is "borderline"
  borderSupport: number; // borderline needs at least this support from seeds
  borderMinSeeds: number; // ...only checked when we have this many seeds
};

export const MATCH_DEFAULTS: MatchConfig = {
  found: 0.6,
  maybe: 0.5,
  scanMin: 0.44,
  seedMin: 0.68,
  seedMinRel: 0.05,
  seedMax: 10,
  seedScanMin: 0.5,
  expFound: 0.62,
  expBaseMin: 0.48,
  expMaybe: 0.58,
  smallRel: 0.06,
  smallExtra: 0.04,
  borderHi: 0.66,
  borderSupport: 0.5,
  borderMinSeeds: 3,
};

export function meanVec(list: Float32Array[]): Float32Array {
  const out = new Float32Array(list[0].length);
  for (const v of list) for (let i = 0; i < out.length; i++) out[i] += v[i];
  for (let i = 0; i < out.length; i++) out[i] /= list.length;
  return out;
}

/* -------------------------------------------------------------------------- */
/*  Matcher                                                                   */
/* -------------------------------------------------------------------------- */

export function matchFaces(
  faces: FaceRow[],
  refs: Float32Array[],
  sim: SimLike,
  cfg: MatchConfig = MATCH_DEFAULTS
): MatchHit[] {
  if (!refs.length || !faces.length) return [];

  const dim = refs[0].length;
  const queries = refs.length > 1 ? [...refs, meanVec(refs)] : refs;

  // 1) direct score of every saved face against the selfie(s)
  const direct = new Float32Array(faces.length);
  for (let i = 0; i < faces.length; i++) {
    const emb = faces[i].embedding;
    if (emb.length !== dim) continue;

    let best = 0;
    for (const q of queries) {
      const v = sim.atLeast(q, emb, cfg.scanMin);
      if (v > best) best = v;
    }
    direct[i] = best;
  }

  // 2) very sure faces (one per photo) become extra references
  const seedAt = new Map<string, number>();
  for (let i = 0; i < faces.length; i++) {
    if (direct[i] < cfg.seedMin || faces[i].rl < cfg.seedMinRel) continue;
    const cur = seedAt.get(faces[i].photoId);
    if (cur === undefined || direct[i] > direct[cur]) seedAt.set(faces[i].photoId, i);
  }

  const seeds = [...seedAt.values()]
    .sort((a, b) => direct[b] - direct[a])
    .slice(0, cfg.seedMax)
    .map((i) => faces[i].embedding);

  // 3) decide face by face, keep the best face of every photo
  const bestOfPhoto = new Map<string, MatchHit>();

  const put = (face: FaceRow, score: number, tier: 'found' | 'maybe') => {
    const cur = bestOfPhoto.get(face.photoId);
    const better =
      !cur ||
      (tier === 'found' && cur.tier !== 'found') ||
      (tier === cur.tier && score > cur.score);

    if (better) bestOfPhoto.set(face.photoId, { photoId: face.photoId, score, tier, cx: face.cx, cy: face.cy });
  };

  for (let i = 0; i < faces.length; i++) {
    const face = faces[i];
    if (face.embedding.length !== dim) continue;

    const small = face.rl < cfg.smallRel;
    const foundBar = cfg.found + (small ? cfg.smallExtra : 0);
    const maybeBar = cfg.maybe + (small ? cfg.smallExtra : 0);
    const d = direct[i];

    // support from the sure matches: the two best seeds must agree
    let support = 0;
    if (seeds.length && d < cfg.seedMin) {
      let t1 = 0;
      let t2 = 0;
      for (const seed of seeds) {
        const v = sim.atLeast(seed, face.embedding, cfg.seedScanMin);
        if (v > t1) {
          t2 = t1;
          t1 = v;
        } else if (v > t2) {
          t2 = v;
        }
      }
      support = seeds.length > 1 ? (t1 + t2) / 2 : t1 * 0.95;
    }

    if (d >= foundBar) {
      // borderline match that none of the sure matches supports: probably a look-alike
      const lookAlike =
        d < cfg.borderHi && seeds.length >= cfg.borderMinSeeds && support < cfg.borderSupport;
      put(face, d, lookAlike ? 'maybe' : 'found');
    } else if (!small && d >= cfg.expBaseMin && support >= cfg.expFound) {
      put(face, Math.max(d, support * 0.97), 'found');
    } else if (d >= maybeBar) {
      put(face, d, 'maybe');
    } else if (support >= cfg.expMaybe) {
      put(face, support * 0.95, 'maybe');
    }
  }

  return [...bestOfPhoto.values()].sort((a, b) => b.score - a.score);
}

/* -------------------------------------------------------------------------- */
/*  Selfie                                                                    */
/* -------------------------------------------------------------------------- */

export type DetectedFace = { embedding: Float32Array; area: number };

function flipCanvas(src: HTMLCanvasElement): HTMLCanvasElement | null {
  const out = document.createElement('canvas');
  out.width = src.width;
  out.height = src.height;

  const ctx = out.getContext('2d');
  if (!ctx) {
    out.width = 0;
    out.height = 0;
    return null;
  }

  ctx.translate(src.width, 0);
  ctx.scale(-1, 1);
  ctx.drawImage(src, 0, 0);
  return out;
}

/**
 * Biggest face of the selfie. The mirrored selfie is scanned too and both
 * embeddings are averaged, which makes the search less sensitive to head turn.
 * If the mirror result does not look like the same face, only the original is used.
 */
export async function selfieEmbedding(
  detect: (canvas: HTMLCanvasElement) => Promise<DetectedFace[]>,
  sim: SimLike,
  canvas: HTMLCanvasElement
): Promise<Float32Array | null> {
  const faces = await detect(canvas);
  if (!faces.length) return null;

  const main = [...faces].sort((a, b) => b.area - a.area)[0].embedding;

  const mirror = flipCanvas(canvas);
  if (!mirror) return main;

  try {
    const mirrored = await detect(mirror);
    if (!mirrored.length) return main;

    const other = [...mirrored].sort((a, b) => b.area - a.area)[0].embedding;
    if (other.length !== main.length || sim.score(main, other) < 0.5) return main;

    return meanVec([main, other]);
  } catch {
    return main;
  } finally {
    mirror.width = 0;
    mirror.height = 0;
  }
}

/* -------------------------------------------------------------------------- */
/*  Tiles for group photos                                                    */
/* -------------------------------------------------------------------------- */

export type TileFace = { box: Box; score: number };

export function sameFace(a: Box, b: Box): boolean {
  const x1 = Math.max(a[0], b[0]);
  const y1 = Math.max(a[1], b[1]);
  const x2 = Math.min(a[0] + a[2], b[0] + b[2]);
  const y2 = Math.min(a[1] + a[3], b[1] + b[3]);

  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  const areaA = a[2] * a[3];
  const areaB = b[2] * b[3];
  const union = areaA + areaB - inter;

  if (union > 0 && inter / union > 0.3) return true;

  const aCx = a[0] + a[2] / 2;
  const aCy = a[1] + a[3] / 2;
  const bCx = b[0] + b[2] / 2;
  const bCy = b[1] + b[3] / 2;

  const aInB = aCx >= b[0] && aCx <= b[0] + b[2] && aCy >= b[1] && aCy <= b[1] + b[3];
  const bInA = bCx >= a[0] && bCx <= a[0] + a[2] && bCy >= a[1] && bCy <= a[1] + a[3];
  const ratio = Math.min(areaA, areaB) / (Math.max(areaA, areaB) || 1);

  return aInB && bInA && ratio > 0.35;
}

/**
 * Detector input is small, so far-away faces in a big group photo are missed.
 * This scans 4 overlapping tiles (each ~62% of the photo) and adds the faces
 * that were not found yet. Faces cut by an artificial tile edge are dropped.
 */
export async function detectTiles<T extends TileFace>(
  detect: (canvas: HTMLCanvasElement) => Promise<T[]>,
  work: HTMLCanvasElement,
  base: T[],
  rebox: (face: T, box: Box) => T,
  ratio = 0.62
): Promise<T[]> {
  const W = work.width;
  const H = work.height;
  const tw = Math.round(W * ratio);
  const th = Math.round(H * ratio);

  if (tw < 64 || th < 64) return base;

  const scratch = document.createElement('canvas');
  scratch.width = tw;
  scratch.height = th;

  const ctx = scratch.getContext('2d');
  if (!ctx) {
    scratch.width = 0;
    scratch.height = 0;
    return base;
  }

  const out = base.slice();
  const margin = Math.max(6, 0.02 * Math.min(tw, th));

  try {
    for (let gy = 0; gy < 2; gy++) {
      for (let gx = 0; gx < 2; gx++) {
        const rx = (W - tw) * gx;
        const ry = (H - th) * gy;

        ctx.clearRect(0, 0, tw, th);
        ctx.drawImage(work, rx, ry, tw, th, 0, 0, tw, th);

        const found = await detect(scratch);

        for (const face of found) {
          const [lx, ly, lw, lh] = face.box;
          if (lw <= 0 || lh <= 0) continue;

          const cutLeft = lx < margin && rx > 0;
          const cutTop = ly < margin && ry > 0;
          const cutRight = lx + lw > tw - margin && rx + tw < W - 1;
          const cutBottom = ly + lh > th - margin && ry + th < H - 1;
          if (cutLeft || cutTop || cutRight || cutBottom) continue;

          const box: Box = [rx + lx, ry + ly, lw, lh];
          const candidate = rebox(face, box);
          const dup = out.findIndex((existing) => sameFace(existing.box, box));

          if (dup === -1) out.push(candidate);
          else if (candidate.score > out[dup].score) out[dup] = candidate;
        }
      }
    }
  } finally {
    scratch.width = 0;
    scratch.height = 0;
  }

  return out;
}