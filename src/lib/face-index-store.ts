import { useSyncExternalStore } from 'react';

export type FaceIndexJob = {
  galleryId: string;
  runId: number;
  started: boolean;
  working: boolean;
  remaining: number;
  total: number;
  t0: number;
  r0: number;
  finished: boolean;
};

let job: FaceIndexJob | null = null;
let runCounter = 0;
const listeners = new Set<() => void>();

const emit = () => listeners.forEach((fn) => fn());

export function enqueueFaceIndex(galleryId: string) {
  if (job && job.galleryId === galleryId && !job.finished) return;
  job = {
    galleryId,
    runId: ++runCounter,
    started: false,
    working: false,
    remaining: 0,
    total: 0,
    t0: 0,
    r0: 0,
    finished: false,
  };
  emit();
}

export function reportFaceIndex(runId: number, remaining: number, working: boolean) {
  if (!job || job.runId !== runId || job.finished) return;

  const next = { ...job, remaining, working };
  if (working) next.started = true;

  if (remaining > next.total) {
    next.total = remaining;
    next.t0 = Date.now();
    next.r0 = remaining;
  }

  if (next.started && !working) next.finished = true;

  job = next;
  emit();
}

export function clearFaceIndex(runId: number) {
  if (job && job.runId === runId) {
    job = null;
    emit();
  }
}

export function etaSeconds(j: FaceIndexJob): number | null {
  const elapsed = (Date.now() - j.t0) / 1000;
  const done = j.r0 - j.remaining;
  if (!j.t0 || done < 2 || elapsed < 5) return null;
  return j.remaining / (done / elapsed);
}

export function useFaceIndexJob(): FaceIndexJob | null {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => job,
    () => null
  );
}

// Plans that include face search. Add more plan ids here if needed.
export const FACE_SEARCH_PLANS: string[] = ['enterprise'];

export function planAllowsFaceSearch(
  planId?: string | null,
  overrides?: { allowFaceSearch?: boolean } | null,
  isHafashOwner = false
): boolean {
  if (isHafashOwner) return true;
  if (overrides?.allowFaceSearch === false) return false;
  if (overrides?.allowFaceSearch === true) return true;
  return !!planId && FACE_SEARCH_PLANS.includes(planId);
}