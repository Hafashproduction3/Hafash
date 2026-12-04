'use client';

import { useEffect, useState } from 'react';
import { Loader2, CheckCircle2, ScanFace } from 'lucide-react';
import { useFirestore } from '@/firebase';
import FaceRecognitionPanel from '@/components/gallery/FaceRecognitionPanel';
import {
  useFaceIndexJob,
  reportFaceIndex,
  clearFaceIndex,
  etaSeconds,
} from '@/lib/face-index-store';

function eta(seconds: number | null): string {
  if (seconds === null) return 'time andaza ho raha hai…';
  if (seconds < 60) return `takriban ${Math.max(5, Math.round(seconds))} second baqi`;
  return `takriban ${Math.round(seconds / 60)} minute baqi`;
}

export default function GlobalFaceIndexer() {
  const firestore = useFirestore();
  const job = useFaceIndexJob();
  const [, tick] = useState(0);

  useEffect(() => {
    if (!job || job.finished) return;
    const t = setInterval(() => tick((n) => n + 1), 3000);
    return () => clearInterval(t);
  }, [job]);

  useEffect(() => {
    if (!job?.finished) return;
    const runId = job.runId;
    const t = setTimeout(() => clearFaceIndex(runId), 6000);
    return () => clearTimeout(t);
  }, [job?.finished, job?.runId]);

  if (!job || !firestore) return null;

  const done = Math.max(0, job.total - job.remaining);
  const percent = job.total ? Math.min(100, Math.round((done / job.total) * 100)) : 0;

  return (
    <>
      {!job.finished && (
        <FaceRecognitionPanel
          key={`${job.galleryId}-${job.runId}`}
          galleryId={job.galleryId}
          firestore={firestore}
          isOwner
          open={false}
          onClose={() => {}}
          requireConsent={false}
          onIndexProgress={(remaining, working) =>
            reportFaceIndex(job.runId, remaining, working)
          }
        />
      )}

      <div className="fixed bottom-4 right-4 z-[120] w-80 max-w-[calc(100vw-2rem)] rounded-2xl border border-primary/30 bg-background/95 p-4 shadow-2xl backdrop-blur">
        {job.finished ? (
          <div className="flex items-center gap-3">
            <CheckCircle2 className="h-5 w-5 text-green-500" />
            <div>
              <p className="text-sm font-bold">Face search ready ✅</p>
              <p className="text-xs text-muted-foreground">Ab link client ko bhej sakte hain.</p>
            </div>
          </div>
        ) : (
          <>
            <div className="flex items-center gap-3">
              {job.started ? (
                <Loader2 className="h-5 w-5 animate-spin text-primary" />
              ) : (
                <ScanFace className="h-5 w-5 text-primary" />
              )}
              <div className="min-w-0">
                <p className="text-sm font-bold">Photos index ho rahi hain</p>
                <p className="text-xs text-muted-foreground">
                  {job.total > 0
                    ? `${done} / ${job.total} · ${eta(etaSeconds(job))}`
                    : 'Shuru ho raha hai…'}
                </p>
              </div>
            </div>
            <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full bg-primary transition-all"
                style={{ width: `${job.total ? percent : 5}%` }}
              />
            </div>
            <p className="mt-2 text-[10px] text-muted-foreground">
              Hafash ke dusre pages par ja sakte hain. Tab band ya refresh na karein.
            </p>
          </>
        )}
      </div>
    </>
  );
}