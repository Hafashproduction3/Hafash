"use client";

import { useFirestore, useDoc, useUser } from '@/firebase';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  Heart, Download, Loader2, MessageCircle, Share2, ShieldAlert,
  ArrowLeft, CheckCircle2, Sparkles, Lock, Unlock, KeyRound, X,
  Camera, ChevronLeft, ChevronRight, Play, Pause, Volume2, VolumeX, ArrowUp,
  CheckSquare, Square, CheckCheck, Quote, PenTool, Package, PackageCheck, RefreshCw, ScanFace
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { useToast } from '@/hooks/use-toast';
import { useState, useEffect, useMemo, memo, useCallback, useRef } from 'react';
import {
  collection, query, where, getDocs, doc, updateDoc, increment,
  limit, orderBy, startAfter, onSnapshot
} from 'firebase/firestore';
import { HafashLoader } from '@/components/ui/hafash-loader';
import { cn } from '@/lib/utils';
import JSZip from 'jszip';
import { ReviewFormSection } from '@/components/gallery/ReviewFormSection';
import { saveAs } from 'file-saver';
import { type PlanId, isOwnerEmail } from '@/lib/plans';
import { getFreshMusicUrl, refreshPhotoUrls } from '@/app/actions/storage';
import { planAllowsFaceSearch } from '@/lib/face-index-store';
import CryptoJS from 'crypto-js';
import FaceRecognitionPanel from '@/components/gallery/FaceRecognitionPanel';

/* ───────────────────────── CONFIG ───────────────────────── */

const SLIDESHOW_INTERVAL = 4000;

// Pehla page chota = grid foran dikhta hai. Baad ke pages bade, background mein prefetch hote hain.
const FIRST_PAGE_SIZE = 24;
const PAGE_SIZE = 60;
const EAGER_COUNT = 12;                 // pehli itni images high priority
const SENTINEL_MARGIN = '3000px 0px';   // scroll se ~3 screen pehle hi agla page lagna shuru

// false = foran Firestore ke saved URLs se dikhao, URL expire ho to sirf wahi image refresh hogi (FAST).
// true  = har page render se pehle refreshPhotoUrls() ka intezar (purana, slow behaviour).
// Agar aap ke storage URLs presigned/short-lived hain aur har image fail hoti hai to isay true kar dein.
const REFRESH_URLS_UPFRONT = false;

const SELECT_CHUNK_DESKTOP = 100;
const SELECT_CHUNK_MOBILE = 30;
const DOWNLOAD_ALL_DESKTOP_BATCH_SIZE = 300;
const DOWNLOAD_ALL_MOBILE_BATCH_SIZE = 50;
const RESUME_TTL_MS = 2 * 60 * 60 * 1000;

const VIDEO_RE = /\.(mp4|webm|mov|avi|mkv)(\?|$)/i;
const COUPLE_FORMATS = ['wedding', 'mehndi', 'mayo', 'barat', 'walima', 'nikkah', 'engagement'];
const EVENT_LABELS: Record<string, string> = {
  wedding: 'The Wedding Of',
  mehndi: 'The Mehndi Of',
  mayo: 'The Mayo Of',
  barat: 'The Barat Of',
  walima: 'The Walima Of',
  nikkah: 'The Nikkah Of',
  engagement: 'The Engagement Of',
  birthday_girl: 'Birthday Girl',
  birthday_boy: 'Birthday Boy',
  maternity: 'Maternity Shoot',
};

/* ───────────────────────── HELPERS ───────────────────────── */

const eventLabel = (f?: string) => (f && EVENT_LABELS[f]) || 'Celebrating';
const isCoupleEvent = (f?: string) => !!f && COUPLE_FORMATS.includes(f);
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

// NOTE: purani regex `$` par khatam hoti thi, signed URL (?X-Amz...) par video detect nahi hoti thi.
const isVideoItem = (it: any) =>
  !!(it?.contentType?.startsWith('video/') || VIDEO_RE.test(it?.fileName || '') || VIDEO_RE.test(it?.url || ''));

const preloaded = new Set<string>();
const preloadImages = (urls: (string | undefined)[]) => {
  if (typeof window === 'undefined') return;
  urls.forEach(u => {
    if (!u || preloaded.has(u)) return;
    preloaded.add(u);
    const img = new window.Image();
    img.decoding = 'async';
    img.src = u;
  });
};

const applyUrls = (p: any, urls: Record<string, string>) => {
  const master = (p.storageKey && urls[p.storageKey]) || null;
  return {
    ...p,
    url: master || p.url,
    masterUrl: master || p.masterUrl,
    thumbUrl: p.thumbKey ? (urls[p.thumbKey] || p.thumbUrl) : (master || p.thumbUrl || p.url),
  };
};

const mergePhotos = (prev: any[], next: any[]) => {
  const seen = new Set(prev.map(p => p.id));
  const add = next.filter(p => !seen.has(p.id));
  if (!add.length) return prev;
  return [...prev, ...add].sort((a, b) => (a.order || 0) - (b.order || 0));
};

const uniqueName = (name: string, used: Set<string>) => {
  if (!used.has(name)) { used.add(name); return name; }
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  let n = 2;
  while (used.has(`${stem} (${n})${ext}`)) n++;
  const out = `${stem} (${n})${ext}`;
  used.add(out);
  return out;
};

async function fetchPage(fs: any, id: string, cursor: any, size: number) {
  const col = collection(fs, 'galleries', id, 'photos');
  const q = cursor
    ? query(col, orderBy('order', 'asc'), startAfter(cursor), limit(size))
    : query(col, orderBy('order', 'asc'), limit(size));
  const snap = await getDocs(q);
  let items: any[] = snap.docs.map(d => ({ id: d.id, ...d.data() }));

  if (REFRESH_URLS_UPFRONT && items.length) {
    const keys = items.flatMap((p: any) => [p.storageKey, p.thumbKey].filter(Boolean)) as string[];
    if (keys.length) {
      try {
        const r = await refreshPhotoUrls(keys);
        if (r.success) items = items.map(p => applyUrls(p, r.urls));
      } catch (e) { console.error('[REFRESH] Failed:', e); }
    }
  }
  return { items, last: snap.docs[snap.docs.length - 1] ?? null, end: snap.docs.length < size };
}

async function getOriginalUrl(item: any, filename: string): Promise<string | null> {
  try {
    const r = await fetch('/api/download-original', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: item.originalKey, filename }),
    });
    if (!r.ok) return null;
    const { url } = await r.json();
    return url || null;
  } catch { return null; }
}

async function fetchOriginalBlob(item: any, filename: string): Promise<Blob | null> {
  try {
    const url = await getOriginalUrl(item, filename);
    if (!url) return null;
    const f = await fetch(url);
    return f.ok ? await f.blob() : null;
  } catch (e) {
    console.error('[ZIP] Failed:', filename, e);
    return null;
  }
}

/* ───────────────────────── SMALL COMPONENTS ───────────────────────── */

const Watermark = memo(function Watermark({ custom, logo, name, className }: {
  custom: boolean; logo?: string; name?: string; className?: string;
}) {
  if (!custom) return <div className={cn('luxury-watermark watermark-default', className)} />;
  return (
    <div className={cn('luxury-watermark watermark-custom', className)}>
      <div className="watermark-custom-grid">
        {Array.from({ length: 9 }).map((_, i) => (
          <div key={i} className="watermark-custom-item">
            {logo && <img src={logo} alt="" className="watermark-custom-logo" />}
            {name && <span className="watermark-custom-text">{name}</span>}
          </div>
        ))}
      </div>
    </div>
  );
});

const SkeletonCard = () => (
  <div className="gallery-skeleton aspect-[4/5] rounded-2xl ring-1 ring-white/5" />
);

type GalleryItemProps = {
  item: any; index: number;
  showWatermark: boolean; canDownload: boolean;
  onFavorite: (id: string, current: boolean) => void;
  onDownload: (item: any) => void;
  onOpen: (index: number) => void;
  onImageError: (item: any) => void;
  eager: boolean;
  isSelectionMode: boolean; isSelected: boolean;
  onToggleSelect: (id: string) => void;
  customBranding: boolean; studioLogo?: string; studioName?: string;
};

const GalleryItem = memo(function GalleryItem({
  item, index, showWatermark, canDownload, onFavorite, onDownload, onOpen, onImageError, eager,
  isSelectionMode, isSelected, onToggleSelect, customBranding, studioLogo, studioName,
}: GalleryItemProps) {
  // src-based state: URL badalte hi (refresh ke baad) loaded/failed khud reset ho jata hai
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  if (!item?.url) return null;

  const video = isVideoItem(item);
  const src: string = item.thumbUrl || item.url;
  const loaded = loadedSrc === src;
  const failed = failedSrc === src;

  const handleError = () => {
    setFailedSrc(src);
    onImageError(item);
  };

  return (
    <div
      role="button"
      aria-pressed={isSelectionMode ? isSelected : undefined}
      className={cn(
        "relative group overflow-hidden rounded-2xl bg-card/30 cursor-pointer aspect-[4/5] ring-1 transition-all duration-500",
        isSelected
          ? "ring-2 ring-primary shadow-[0_0_0_4px_rgba(212,175,55,0.25)] scale-[0.97]"
          : "ring-white/5 hover:ring-primary/40 hover:shadow-[0_24px_60px_rgba(0,0,0,0.55)]"
      )}
      style={{
        contentVisibility: 'auto',
        containIntrinsicSize: 'auto 360px',
        backgroundImage: item.blurDataUrl ? `url(${item.blurDataUrl})` : undefined,
        backgroundSize: 'cover',
      }}
      onClick={() => (isSelectionMode ? onToggleSelect(item.id) : onOpen(index))}
    >
      {!loaded && !failed && <div className="absolute inset-0 gallery-skeleton" />}

      {failed ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-muted/10 text-muted-foreground">
          <Camera className="w-10 h-10 mb-2 opacity-30" />
          <span className="text-[10px] font-semibold tracking-widest opacity-50">Media unavailable</span>
        </div>
      ) : video ? (
        <video
          src={item.thumbUrl ? undefined : (item.masterUrl || item.url)}
          poster={item.thumbUrl || undefined}
          className={cn("absolute inset-0 w-full h-full object-cover transition-opacity duration-700", loaded || item.thumbUrl ? "opacity-100" : "opacity-0")}
          muted loop playsInline
          preload={item.thumbUrl ? "none" : "metadata"}
          onLoadedData={() => setLoadedSrc(src)}
          onMouseEnter={(e) => { if (item.thumbUrl && !e.currentTarget.src) e.currentTarget.src = item.masterUrl || item.url; e.currentTarget.play().catch(() => {}); }}
          onMouseLeave={(e) => e.currentTarget.pause()}
          onError={handleError}
        />
      ) : (
        <img
          src={src}
          alt={item.fileName || "Gallery photo"}
          className={cn(
            "absolute inset-0 w-full h-full object-cover transition-[opacity,transform] duration-700 ease-out",
            loaded ? "opacity-100" : "opacity-0",
            !isSelectionMode && "group-hover:scale-[1.06]"
          )}
          loading={eager ? "eager" : "lazy"}
          decoding="async"
          fetchPriority={eager ? "high" : "auto"}
          onLoad={() => setLoadedSrc(src)}
          onError={handleError}
        />
      )}

      {video && (
        <div className="absolute bottom-3 left-3 z-10 h-8 w-8 rounded-full bg-black/60 backdrop-blur-md border border-white/20 flex items-center justify-center pointer-events-none">
          <Play className="w-3.5 h-3.5 text-white fill-white" />
        </div>
      )}

      {item.isFavorite && !isSelectionMode && (
        <div className="absolute top-3 left-3 z-10 h-7 w-7 rounded-full bg-black/50 backdrop-blur-md flex items-center justify-center pointer-events-none">
          <Heart className="w-3.5 h-3.5 fill-primary text-primary" />
        </div>
      )}

      {isSelectionMode && (
        <div className="absolute top-3 right-3 z-20">
          <div className={cn(
            "h-8 w-8 rounded-full flex items-center justify-center shadow-2xl border-2 transition-all",
            isSelected ? "bg-primary border-primary scale-110" : "bg-white/90 border-white/50 backdrop-blur-md"
          )}>
            {isSelected ? <CheckCheck className="w-5 h-5 text-primary-foreground" /> : <Square className="w-4 h-4 text-black/40" />}
          </div>
        </div>
      )}

      {showWatermark && (
        <Watermark custom={customBranding && !!(studioName || studioLogo)} logo={studioLogo} name={studioName} />
      )}

      {!isSelectionMode && (
        <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/10 to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-500 flex items-end justify-end p-3 gap-2 pointer-events-none group-hover:pointer-events-auto">
          <Button
            size="icon"
            className={cn(
              "rounded-full h-11 w-11 border-none shadow-2xl transition-all",
              item.isFavorite ? "bg-primary text-primary-foreground" : "bg-white/20 text-white hover:bg-white/30 backdrop-blur-md"
            )}
            onClick={(e) => { e.stopPropagation(); onFavorite(item.id, !!item.isFavorite); }}
          >
            <Heart className={cn("w-5 h-5", item.isFavorite && "fill-current")} />
          </Button>
          {canDownload && (
            <Button
              size="icon"
              className="rounded-full h-11 w-11 bg-white text-black hover:bg-gray-100 shadow-2xl"
              onClick={(e) => { e.stopPropagation(); onDownload(item); }}
            >
              <Download className="w-5 h-5" />
            </Button>
          )}
        </div>
      )}
    </div>
  );
});

/* ───────────────────────── PAGE ───────────────────────── */

export default function ClientGalleryPage() {
  const params = useParams();
  const galleryParam = (params?.id as string) || "";
  const firestore = useFirestore();
  const { user, loading: authLoading } = useUser();
  const { toast } = useToast();
  const router = useRouter();

  // STATES
  const [galleryId, setGalleryId] = useState<string | null>(null);
  const [isResolving, setIsResolving] = useState(true);
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const [lightboxLoaded, setLightboxLoaded] = useState<string | null>(null);
  const [isPreparing, setIsPreparing] = useState(false);
  const [preparationStep, setPreparationStep] = useState('');

  const [dbGallery, setDbGallery] = useState<any>(null);
  const [docLoading, setDocLoading] = useState(true);

  const [photos, setPhotos] = useState<any[]>([]);
  const [photosLoading, setPhotosLoading] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [initialLoadDone, setInitialLoadDone] = useState(false);
  const [loadError, setLoadError] = useState(false);

  const [isSelectionMode, setIsSelectionMode] = useState(false);
  const [selectedPhotos, setSelectedPhotos] = useState<Set<string>>(new Set());

  const [isUnlocked, setIsUnlocked] = useState(false);
  const [passwordInput, setPasswordInput] = useState('');
  const [passwordError, setPasswordError] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [showIntro, setShowIntro] = useState(true);
  const [introLeaving, setIntroLeaving] = useState(false);
  const [isSlideshowPlaying, setIsSlideshowPlaying] = useState(false);
  const [isMusicMuted, setIsMusicMuted] = useState(false);
  const [freshMusicUrl, setFreshMusicUrl] = useState('');
  const [freshBranding, setFreshBranding] = useState<{ studioLogo?: string; studioBanner?: string; photographerPhoto?: string }>({});
  const [brandingTimeout, setBrandingTimeout] = useState(false);
  const [showTop, setShowTop] = useState(false);
const [faceOpen, setFaceOpen] = useState(false);
const [faceMounted, setFaceMounted] = useState(false);
const [faceCount, setFaceCount] = useState(0);

  const [noteVisible, setNoteVisible] = useState(false);
  const [downloadAllActive, setDownloadAllActive] = useState(false);
  const [downloadAllBatch, setDownloadAllBatch] = useState(0);
  const [downloadAllTotalBatches, setDownloadAllTotalBatches] = useState(0);
  const [videoDownloadProgress, setVideoDownloadProgress] = useState<{ current: number; total: number } | null>(null);
  const [downloadAllProgress, setDownloadAllProgress] = useState(0);
  const [downloadAllCompleted, setDownloadAllCompleted] = useState(false);
  const [showBatchPopup, setShowBatchPopup] = useState(false);
  const [batchPopupMessage, setBatchPopupMessage] = useState('');
  const [autoContinueCountdown, setAutoContinueCountdown] = useState(0);

  // REFS
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const touchStartX = useRef(0);
  const touchStartY = useRef(0);
  const scrollPositionRef = useRef(0);
  const hasRestoredScrollRef = useRef(false);
  const lightboxOpenRef = useRef(false);
  const isClosingViaPopstateRef = useRef(false);
  const noteRef = useRef<HTMLDivElement | null>(null);
  const cancelDownloadAllRef = useRef(false);
  const progressRef = useRef<HTMLDivElement | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const saveScrollTimer = useRef<any>(null);
  // pagination engine (refs = koi stale closure nahi)
  const cursorRef = useRef<any>(null);
  const endRef = useRef(false);
  const busyRef = useRef(false);
  const genRef = useRef(0);
  const prefetchRef = useRef<Promise<{ items: any[]; last: any; end: boolean }> | null>(null);
  // lazy URL refresh
  const refreshedIdsRef = useRef<Set<string>>(new Set());
  const refreshQueueRef = useRef<Map<string, any>>(new Map());
  const refreshTimerRef = useRef<any>(null);
  const analyticsSentRef = useRef<string | null>(null);

  // CONSTANTS
  const isMobile = useMemo(() => {
    if (typeof navigator === 'undefined') return false;
    return /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
  }, []);

  const MAX_SELECT = isMobile ? 100 : 200;
  const BATCH_SIZE = isMobile ? DOWNLOAD_ALL_MOBILE_BATCH_SIZE : DOWNLOAD_ALL_DESKTOP_BATCH_SIZE;
  const DOWNLOAD_PARALLEL = isMobile ? 3 : 6;

  const demoItems = useMemo(() => Array.from({ length: 6 }).map((_, i) => ({
    id: `demo-${i + 1}`,
    url: `https://picsum.photos/seed/hafash-demo-${i + 1}/1200/1600`,
    thumbUrl: `https://picsum.photos/seed/hafash-demo-${i + 1}/400/500`,
    fileName: `demo-${i + 1}.jpg`,
    isFavorite: i === 1,
  })), []);

  const galleryRef = useMemo(() => {
    if (!firestore || !galleryId || galleryId === 'demo') return null;
    return doc(firestore, 'galleries', galleryId);
  }, [firestore, galleryId]);

  const gallery = useMemo(() => {
    if (galleryParam === 'demo' || galleryId === 'demo') {
      return {
        id: 'demo', title: 'Hafash Showcase', clientName: 'Luxury Experience', date: 'Dec 2024',
        category: 'Wedding', coverImage: 'https://picsum.photos/seed/hafash-demo-1/1920/1080',
        items: demoItems, mediaCount: 6, isPublic: true, isLocked: false, isPaid: true,
        photographerNote: "Every photograph here is a moment we held on to — a laugh, a tear, a promise whispered in the middle of the celebration. It was an honour to witness your story.",
        welcomeTitle: "Explore Your Moments", studioName: "Hafash.pk Studios",
        whatsappNumber: "+920000000000", musicUrl: ''
      } as any;
    }
    if (!dbGallery) return null;
    return { ...dbGallery, items: photos };
  }, [dbGallery, photos, galleryId, galleryParam, demoItems]);

  const photographerRef = useMemo(() => {
    if (!firestore || !gallery?.userId) return null;
    return doc(firestore, 'publicProfiles', gallery.userId);
  }, [firestore, gallery?.userId]);

  const { data: profile } = useDoc(photographerRef);

  // Purani file mein `!profile` par hero ka logo hamesha blank rehta tha agar profile exist hi na karti ho.
  const brandingReady = !!profile || !gallery?.userId || brandingTimeout;

  const isAvailable = useMemo(() => {
    if (galleryParam === 'demo') return true;
    if (isResolving || (galleryId && docLoading) || authLoading) return false;
    if (!gallery) return false;
    return gallery.isPublic === true;
  }, [gallery, isResolving, docLoading, authLoading, galleryId, galleryParam]);

  const canDownload = useMemo(() => {
    const o = profile?.featureOverrides || {};
    if (o.allowDownload === false) return false;
    if (o.allowDownload === true) return true;
    return gallery ? !!gallery.isPaid : false;
  }, [gallery, profile]);

  const showWatermark = useMemo(() => {
    const o = profile?.featureOverrides || {};
    if (o.allowWatermark === false) return false;
    if (o.allowWatermark === true) return true;
    return gallery ? !!gallery.isLocked : true;
  }, [gallery, profile]);

  const items: any[] = gallery?.items ?? [];
  const totalItems = items.length;
  const musicUrl = freshMusicUrl || gallery?.musicUrl || gallery?.backgroundMusic || '';

  const hasMusic = useMemo(() => {
    const o = profile?.featureOverrides || {};
    if (o.allowMusic === false) return false;
    if (o.allowMusic === true) return true;
    return !!musicUrl;
  }, [musicUrl, profile]);

  const isOwner = !!user?.uid && !!gallery?.userId && user.uid === gallery.userId;
  const photographerPlan = (profile?.planId || 'starter') as PlanId;
  const faceSearchAllowed = planAllowsFaceSearch(
    profile?.planId,
    profile?.featureOverrides,
    isOwnerEmail(user?.email)
  );

  const isCustomBrandingActive = useMemo(() => {
    if (gallery?.heroDesign) return true;
    const o = profile?.featureOverrides || {};
    if (o.allowCustomBranding === false) return false;
    if (o.allowCustomBranding === true) return true;
    return photographerPlan === 'enterprise';
  }, [photographerPlan, profile, gallery?.heroDesign]);

  const studioName = gallery?.studioName || profile?.studioName || 'Professional Studio';
  const studioLogo = freshBranding.studioLogo || profile?.studioLogo || gallery?.studioLogo;
  const whatsappNumber = gallery?.whatsappNumber || profile?.whatsappNumber;
  const effectiveHeroImage =
    (isCustomBrandingActive && (freshBranding.studioBanner || profile?.studioBanner))
      ? (freshBranding.studioBanner || profile?.studioBanner)
      : (gallery?.coverImage || 'https://picsum.photos/seed/hafash-hero/1920/1080');
  const hasNoteContent = !!(gallery?.photographerNote && gallery.photographerNote.trim().length > 0);
  const slideshowAllowed = profile?.featureOverrides?.allowSlideshow !== false;
  const customWatermark = isCustomBrandingActive && !!(studioName || studioLogo);

  const isLoading = galleryParam === 'demo'
    ? isResolving || authLoading
    : isResolving || (!!galleryId && docLoading) || authLoading;

  /* ───────────── PHOTO PAGINATION ENGINE ───────────── */

  const loadMore = useCallback(async () => {
    if (!firestore || !galleryId || galleryId === 'demo') return;
    if (busyRef.current || endRef.current) return;

    busyRef.current = true;
    setPhotosLoading(true);
    setLoadError(false);
    const gen = genRef.current;

    try {
      const isFirst = cursorRef.current === null;
      const pending = prefetchRef.current;
      prefetchRef.current = null;
      const res = await (pending ?? fetchPage(firestore, galleryId, cursorRef.current, isFirst ? FIRST_PAGE_SIZE : PAGE_SIZE));
      if (gen !== genRef.current) return;

      cursorRef.current = res.last ?? cursorRef.current;
      endRef.current = res.end;
      setHasMore(!res.end);
      setPhotos(prev => mergePhotos(prev, res.items));
      setInitialLoadDone(true);
      preloadImages(res.items.slice(0, 30).map((p: any) => p.thumbUrl || p.url));

      // Agla page background mein pehle se le aao + uski pehli thumbnails browser cache mein daal do
      if (!res.end && !prefetchRef.current) {
        const p = fetchPage(firestore, galleryId, cursorRef.current, PAGE_SIZE);
        p.catch(() => {});
        p.then(r => { if (gen === genRef.current) preloadImages(r.items.slice(0, 24).map((x: any) => x.thumbUrl || x.url)); }).catch(() => {});
        prefetchRef.current = p;
      }
    } catch (err) {
      if (gen === genRef.current) {
        console.error('[PHOTOS] load error:', err);
        setLoadError(true);
      }
    } finally {
      if (gen === genRef.current) {
        busyRef.current = false;
        setPhotosLoading(false);
      }
    }
  }, [firestore, galleryId]);

  // Image fail ho (URL expire) to sirf wahi keys refresh hongi, ek hi request mein batch karke
  const handleImageError = useCallback((item: any) => {
    if (!item?.id || refreshedIdsRef.current.has(item.id)) return;
    refreshedIdsRef.current.add(item.id);
    refreshQueueRef.current.set(item.id, item);
    if (refreshTimerRef.current) return;
    refreshTimerRef.current = setTimeout(async () => {
      refreshTimerRef.current = null;
      const batch = Array.from(refreshQueueRef.current.values());
      refreshQueueRef.current.clear();
      const keys = Array.from(new Set(batch.flatMap((p: any) => [p.storageKey, p.thumbKey].filter(Boolean)))) as string[];
      if (!keys.length) return;
      try {
        const r = await refreshPhotoUrls(keys);
        if (!r.success) return;
        const ids = new Set(batch.map((b: any) => b.id));
        setPhotos(prev => prev.map(p => (ids.has(p.id) ? applyUrls(p, r.urls) : p)));
      } catch (e) { console.error('[REFRESH]', e); }
    }, 120);
  }, []);

  /* ───────────── EFFECTS ───────────── */

  useEffect(() => {
    const t = setTimeout(() => setBrandingTimeout(true), 1500);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    if (!galleryRef) { setDocLoading(false); return; }
    setDocLoading(true);
    const unsub = onSnapshot(
      galleryRef,
      (snap) => {
        setDbGallery(snap.exists() ? { id: snap.id, ...snap.data() } : null);
        setDocLoading(false);
      },
      (err) => { console.error('[GALLERY_REALTIME]', err); setDocLoading(false); }
    );
    return () => unsub();
  }, [galleryRef]);

  // Gallery badalte hi reset + pehla page foran (gallery doc ka intezar nahi)
  useEffect(() => {
    genRef.current++;
    cursorRef.current = null;
    endRef.current = false;
    busyRef.current = false;
    prefetchRef.current = null;
    refreshedIdsRef.current = new Set();
    hasRestoredScrollRef.current = false;
    setPhotos([]);
    setHasMore(true);
    setInitialLoadDone(false);
    setLoadError(false);
    if (galleryId && galleryId !== 'demo' && firestore) loadMore();
  }, [galleryId, firestore, loadMore]);

  // Infinite scroll: IntersectionObserver (scroll listener se bohat halka)
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || !hasMore || showIntro || galleryId === 'demo' || loadError) return;
    const io = new IntersectionObserver(
      (entries) => { if (entries.some(e => e.isIntersecting)) loadMore(); },
      { rootMargin: SENTINEL_MARGIN }
    );
    io.observe(el);
    return () => io.disconnect();
    // photos.length: har page ke baad observer dobara banta hai, taake agar sentinel abhi bhi range mein ho to agla page lag jaye
  }, [hasMore, showIntro, galleryId, photos.length, loadMore, loadError, isUnlocked, isLoading, isAvailable]);

  // Scroll: progress bar + back-to-top + position save (rAF throttled, state sirf threshold par badalti hai)
  useEffect(() => {
    if (typeof window === 'undefined' || showIntro) return;
    let ticking = false;
    const onScroll = () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => {
        ticking = false;
        const y = window.scrollY;
        const max = document.documentElement.scrollHeight - window.innerHeight;
        if (progressRef.current) progressRef.current.style.transform = `scaleX(${max > 0 ? Math.min(1, y / max) : 0})`;
        setShowTop(prev => (prev === (y > 900) ? prev : y > 900));
        if (selectedIndex === null && y > 0 && galleryParam) {
          scrollPositionRef.current = y;
          clearTimeout(saveScrollTimer.current);
          saveScrollTimer.current = setTimeout(() => {
            try { sessionStorage.setItem(`gallery_scroll_${galleryParam}`, String(y)); } catch {}
          }, 250);
        }
      });
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => { window.removeEventListener('scroll', onScroll); clearTimeout(saveScrollTimer.current); };
  }, [showIntro, selectedIndex, galleryParam]);

  useEffect(() => {
    if (typeof window === 'undefined' || !galleryParam) return;
    try {
      const saved = sessionStorage.getItem(`gallery_scroll_${galleryParam}`);
      if (saved) scrollPositionRef.current = parseInt(saved, 10);
    } catch {}
  }, [galleryParam]);

  // Browser back = lightbox band
  useEffect(() => {
    const handlePopState = () => {
      if (!lightboxOpenRef.current) return;
      lightboxOpenRef.current = false;
      isClosingViaPopstateRef.current = true;
      const saved = scrollPositionRef.current;
      setSelectedIndex(null);
      setIsSlideshowPlaying(false);
      if (saved > 0) requestAnimationFrame(() => window.scrollTo({ top: saved, behavior: 'instant' as any }));
      setTimeout(() => { isClosingViaPopstateRef.current = false; }, 100);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  useEffect(() => {
    document.body.style.overflow = (selectedIndex !== null || (showIntro && !introLeaving)) ? 'hidden' : '';
    return () => { document.body.style.overflow = ''; };
  }, [selectedIndex, showIntro, introLeaving]);

  // Slug/ID resolve
  useEffect(() => {
    async function resolve() {
      if (!firestore || !galleryParam) { setIsResolving(false); return; }
      if (galleryParam === 'demo') { setGalleryId('demo'); setIsResolving(false); return; }
      setIsResolving(true);
      const clean = galleryParam.trim();
      try {
        const snap = await getDocs(query(
          collection(firestore, 'galleries'),
          where('slug', '==', clean.toLowerCase()),
          limit(1)
        ));
        if (!snap.empty) { setGalleryId(snap.docs[0].id); return; }
        if (/^[a-zA-Z0-9]{20}$/.test(clean)) { setGalleryId(clean); return; }
        setGalleryId(null);
      } catch (err) {
        console.error('Gallery resolution error:', err);
        setGalleryId(null);
      } finally {
        setIsResolving(false);
      }
    }
    resolve();
  }, [firestore, galleryParam]);

  useEffect(() => {
    if (!galleryId) return;
    try {
      if (sessionStorage.getItem(`unlocked_gallery_${galleryId}`) === 'true') setIsUnlocked(true);
      if (sessionStorage.getItem(`intro_seen_${galleryId}`) === 'true') setShowIntro(false);
    } catch {}
  }, [galleryId]);

  useEffect(() => {
    if (!gallery?.musicStorageKey) return;
    getFreshMusicUrl(gallery.musicStorageKey)
      .then(r => { if (r.success && r.url) setFreshMusicUrl(r.url); })
      .catch(() => {});
  }, [gallery?.musicStorageKey]);

  // Scroll position wapas: agar saved jagah tak page abhi lamba nahi hai to photos load karte raho
  useEffect(() => {
    if (hasRestoredScrollRef.current || showIntro || selectedIndex !== null || !gallery) return;
    if (galleryId !== 'demo' && !initialLoadDone) return;
    const saved = scrollPositionRef.current;
    if (!saved) { hasRestoredScrollRef.current = true; return; }
    const tallEnough = document.documentElement.scrollHeight >= saved + window.innerHeight;
    if (tallEnough || !hasMore || loadError) {
      requestAnimationFrame(() => window.scrollTo({ top: saved, behavior: 'instant' as any }));
      hasRestoredScrollRef.current = true;
    } else {
      loadMore();
    }
  }, [photos.length, hasMore, loadError, showIntro, selectedIndex, gallery, galleryId, initialLoadDone, loadMore]);

  useEffect(() => {
    if (!hasNoteContent || showIntro || !noteRef.current) return;
    const obs = new IntersectionObserver(
      (es) => { if (es.some(e => e.isIntersecting)) { setNoteVisible(true); obs.disconnect(); } },
      { threshold: 0.15 }
    );
    obs.observe(noteRef.current);
    return () => obs.disconnect();
  }, [hasNoteContent, showIntro, isLoading]);

  useEffect(() => {
    if (!profile) return;
    const keys = [profile.studioLogoKey, profile.studioBannerKey, profile.photographerPhotoKey].filter(Boolean) as string[];
    if (!keys.length) return;
    refreshPhotoUrls(keys)
      .then(r => {
        if (!r.success) return;
        setFreshBranding({
          studioLogo: profile.studioLogoKey ? r.urls[profile.studioLogoKey] : undefined,
          studioBanner: profile.studioBannerKey ? r.urls[profile.studioBannerKey] : undefined,
          photographerPhoto: profile.photographerPhotoKey ? r.urls[profile.photographerPhotoKey] : undefined,
        });
      })
      .catch(err => console.error('[GALLERY_BRANDING_REFRESH]', err));
  }, [profile]);

  // Analytics: React strict-mode mein double count hota tha
  useEffect(() => {
    if (!firestore || !galleryId || galleryId === 'demo') return;
    if (analyticsSentRef.current === galleryId) return;
    analyticsSentRef.current = galleryId;

    const updates: any = { viewCount: increment(1), lastViewedAt: new Date().toISOString() };
    try {
      const key = `hafash_visitor_${galleryId}`;
      if (!localStorage.getItem(key)) { localStorage.setItem(key, 'true'); updates.uniqueVisitors = increment(1); }
    } catch {}
    updates[`devices.${/iPhone|iPad|iPod|Android/i.test(navigator.userAgent) ? 'mobile' : 'desktop'}`] = increment(1);

    const ref = document.referrer || '';
    let source = 'direct';
    if (ref.includes('whatsapp') || ref.includes('wa.me')) source = 'whatsapp';
    else if (ref.includes('instagram')) source = 'instagram';
    else if (ref.includes('facebook')) source = 'facebook';
    else if (ref.includes('google')) source = 'google';
    updates[`sources.${source}`] = increment(1);

    updateDoc(doc(firestore, 'galleries', galleryId), updates).catch(err => console.error('[ANALYTICS]', err));
  }, [firestore, galleryId]);

  /* ───────────── LIGHTBOX / NAVIGATION ───────────── */

  const goNext = useCallback(() => {
    if (totalItems === 0) return;
    setSelectedIndex(prev => (prev === null ? 0 : prev < totalItems - 1 ? prev + 1 : 0));
  }, [totalItems]);

  const goPrev = useCallback(() => {
    if (totalItems === 0) return;
    setSelectedIndex(prev => (prev === null ? 0 : prev > 0 ? prev - 1 : totalItems - 1));
  }, [totalItems]);

  // Side-effects (preload / loadMore) ab state updater ke andar nahi, effect mein hain
  useEffect(() => {
    if (selectedIndex === null || totalItems === 0) return;
    const at = (i: number) => items[(i + totalItems) % totalItems];
    preloadImages([at(selectedIndex + 1), at(selectedIndex + 2), at(selectedIndex - 1)]
      .map(t => (t && !isVideoItem(t) ? (t.masterUrl || t.url) : undefined)));
    if (hasMore && selectedIndex >= totalItems - 8) loadMore();
  }, [selectedIndex, totalItems, hasMore, loadMore]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!isSlideshowPlaying || selectedIndex === null) return;
    const t = setInterval(goNext, SLIDESHOW_INTERVAL);
    return () => clearInterval(t);
  }, [isSlideshowPlaying, selectedIndex, goNext]);

  const openLightbox = useCallback((index: number) => {
    if (typeof window !== 'undefined') {
      const y = window.scrollY;
      scrollPositionRef.current = y;
      try { sessionStorage.setItem(`gallery_scroll_${galleryParam}`, String(y)); } catch {}
      window.history.pushState({ lightbox: true }, '');
      lightboxOpenRef.current = true;
    }
    setSelectedIndex(index);
    setIsSlideshowPlaying(false);
  }, [galleryParam]);

  const closeLightbox = useCallback(() => {
    const saved = scrollPositionRef.current;
    if (!isClosingViaPopstateRef.current && lightboxOpenRef.current) {
      lightboxOpenRef.current = false;
      try { window.history.back(); } catch {}
    }
    setSelectedIndex(null);
    setIsSlideshowPlaying(false);
    if (saved > 0) requestAnimationFrame(() => window.scrollTo({ top: saved, behavior: 'instant' as any }));
  }, []);

  useEffect(() => {
    if (selectedIndex === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeLightbox();
      if (e.key === 'ArrowRight') { setIsSlideshowPlaying(false); goNext(); }
      if (e.key === 'ArrowLeft') { setIsSlideshowPlaying(false); goPrev(); }
      if (e.key === ' ') { e.preventDefault(); setIsSlideshowPlaying(p => !p); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedIndex, closeLightbox, goNext, goPrev]);

  // Swipe: pehle IMG par swipe bilkul block tha (isliye photo par swipe kabhi chalta hi nahi tha). Ab sirf pinch (2 ungliyan) ignore hota hai.
  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length !== 1) { touchStartX.current = 0; return; }
    touchStartX.current = e.touches[0].clientX;
    touchStartY.current = e.touches[0].clientY;
  };
  const handleTouchEnd = (e: React.TouchEvent) => {
    if (touchStartX.current === 0) return;
    const dx = touchStartX.current - e.changedTouches[0].clientX;
    const dy = touchStartY.current - e.changedTouches[0].clientY;
    touchStartX.current = 0;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy)) {
      setIsSlideshowPlaying(false);
      dx > 0 ? goNext() : goPrev();
    }
  };

  /* ───────────── ACTIONS ───────────── */

  const handleEnterGallery = useCallback(() => {
    setIntroLeaving(true);
    if (hasMusic && audioRef.current) {
      audioRef.current.volume = 0.5;
      audioRef.current.play().catch(err => console.log('Music autoplay blocked:', err));
    }
    setTimeout(() => {
      setShowIntro(false);
      try { if (galleryId) sessionStorage.setItem(`intro_seen_${galleryId}`, 'true'); } catch {}
    }, 800);
  }, [galleryId, hasMusic]);

  const toggleMusic = useCallback(() => {
    if (!audioRef.current) return;
    audioRef.current.muted = !isMusicMuted;
    setIsMusicMuted(!isMusicMuted);
  }, [isMusicMuted]);

  // Share: subdomain wala link har jagah same (pehle sirf ek button mein tha, baqi window.location copy karte the)
  const shareGallery = useCallback(async () => {
    const subdomain = gallery?.photographerSubdomain || profile?.subdomain;
    const shareUrl = subdomain
      ? `https://${subdomain}.hafash.pk/gallery/${gallery?.slug || gallery?.id}`
      : window.location.href;
    try {
      if (isMobile && navigator.share) {
        await navigator.share({ title: gallery?.title, url: shareUrl });
        return;
      }
    } catch (e: any) { if (e?.name === 'AbortError') return; }
    try {
      await navigator.clipboard.writeText(shareUrl);
      toast({ title: "Link Copied", description: "Gallery access link is ready to share." });
    } catch {
      toast({ variant: "destructive", title: "Copy failed", description: shareUrl });
    }
  }, [gallery, profile, isMobile, toast]);

  const bumpDownloadCount = useCallback(() => {
    if (firestore && galleryId && galleryId !== 'demo') {
      updateDoc(doc(firestore, 'galleries', galleryId), { downloadCount: increment(1) })
        .catch(err => console.error('[DOWNLOAD_COUNT]', err));
    }
  }, [firestore, galleryId]);

  const handleFavorite = useCallback((itemId: string, current: boolean) => {
    if (!firestore || !galleryId || galleryId === 'demo') return;
    setPhotos(prev => prev.map(p => (p.id === itemId ? { ...p, isFavorite: !current } : p)));
    updateDoc(doc(firestore, 'galleries', galleryId, 'photos', itemId), { isFavorite: !current })
      .catch(() => {
        // fail hua to optimistic change wapas
        setPhotos(prev => prev.map(p => (p.id === itemId ? { ...p, isFavorite: current } : p)));
      });
  }, [firestore, galleryId]);

  const togglePhotoSelection = useCallback((photoId: string) => {
    setSelectedPhotos(prev => {
      const next = new Set(prev);
      if (next.has(photoId)) { next.delete(photoId); return next; }
      if (next.size >= MAX_SELECT) {
        toast({
          variant: "destructive",
          title: `⚠️ Max ${MAX_SELECT} photos`,
          description: isMobile ? "Mobile pe 100 se zyada select nahi." : "Desktop pe 200 se zyada select nahi.",
        });
        return prev;
      }
      next.add(photoId);
      return next;
    });
  }, [MAX_SELECT, isMobile, toast]);

  const handleSelectAll = useCallback(() => {
    const ids = items.map((it: any) => it.id);
    setSelectedPhotos(new Set(ids.slice(0, MAX_SELECT)));
    if (ids.length > MAX_SELECT) {
      toast({
        title: `Max ${MAX_SELECT} photos selected`,
        description: isMobile ? "Mobile pe 100 max — baaki manually select karein." : "Desktop pe 200 max — baaki manually select karein.",
      });
    }
  }, [items, MAX_SELECT, isMobile, toast]);

  const handleClearSelection = useCallback(() => {
    setSelectedPhotos(new Set());
    setIsSelectionMode(false);
  }, []);

  /* ───────────── DOWNLOADS ───────────── */

  const downloadBatch = useCallback(async (
    batchItems: any[], batchIndex: number, totalBatches: number,
    title: string, suffix: string,
    onProgress?: (current: number, total: number) => void
  ): Promise<number> => {
    const zip = new JSZip();
    const used = new Set<string>();   // same naam ki photos ab overwrite nahi hoti
    let ok = 0, next = 0, done = 0;

    const worker = async () => {
      while (true) {
        if (cancelDownloadAllRef.current) return;
        const i = next++;
        if (i >= batchItems.length) return;
        const item = batchItems[i];
        const filename = item.fileName || `photo-${batchIndex + 1}-${i + 1}.jpg`;
        const blob = await fetchOriginalBlob(item, filename);
        if (blob) { zip.file(uniqueName(filename, used), blob); ok++; }
        done++;
        onProgress?.(done, batchItems.length);
      }
    };

    await Promise.all(Array.from({ length: Math.min(DOWNLOAD_PARALLEL, batchItems.length) }, worker));
    if (cancelDownloadAllRef.current) throw new Error('CANCELLED');
    if (ok === 0) throw new Error('No photos downloaded');

    const content = await zip.generateAsync({ type: 'blob', compression: 'STORE' });
    const base = title?.replace(/[^a-z0-9]/gi, '_') || 'gallery';
    saveAs(content, totalBatches > 1 ? `${base}_part${batchIndex + 1}of${totalBatches}.zip` : `${base}_${suffix}.zip`);
    return ok;
  }, [DOWNLOAD_PARALLEL]);

  const downloadVideos = useCallback(async (videoItems: any[]) => {
    cancelDownloadAllRef.current = false;
    setVideoDownloadProgress({ current: 0, total: videoItems.length });
    for (let i = 0; i < videoItems.length; i++) {
      if (cancelDownloadAllRef.current) break;
      const item = videoItems[i];
      if (!item.originalKey) continue;
      setVideoDownloadProgress({ current: i + 1, total: videoItems.length });
      const filename = item.fileName || `video-${i + 1}.mp4`;
      const url = await getOriginalUrl(item, filename);
      if (url) {
        const a = document.createElement('a');
        a.href = url; a.download = filename; a.style.display = 'none';
        document.body.appendChild(a); a.click(); document.body.removeChild(a);
      }
      await sleep(2000);
    }
    setVideoDownloadProgress(null);
    toast({ title: "✅ Videos Download Complete!", description: "Saari videos download ho gayi hain." });
  }, [toast]);

  const handleDownloadAll = useCallback(async () => {
    if (!gallery || !galleryId || galleryId === 'demo' || !firestore || !canDownload) return;
    bumpDownloadCount();
    setIsPreparing(true);

    let allPhotos: any[] = [];
    try {
      if (endRef.current) {
        allPhotos = photos;              // sab pehle hi load hain, dobara Firestore read nahi
      } else {
        const col = collection(firestore, 'galleries', galleryId, 'photos');
        let last: any = null;
        const FETCH = 500;
        while (true) {
          const q = last
            ? query(col, orderBy('order', 'asc'), startAfter(last), limit(FETCH))
            : query(col, orderBy('order', 'asc'), limit(FETCH));
          const snap = await getDocs(q);
          allPhotos = allPhotos.concat(snap.docs.map(d => ({ id: d.id, ...d.data() })));
          last = snap.docs[snap.docs.length - 1] || null;
          if (snap.docs.length < FETCH) break;
        }
      }
    } catch (err) {
      console.error('[DOWNLOAD_ALL] Fetch failed:', err);
      setIsPreparing(false);
      toast({ variant: "destructive", title: "Fetch Failed", description: "Photos load nahi ho sakin." });
      return;
    }
    setIsPreparing(false);

    const allItems = allPhotos.filter((it: any) => it.originalReady && it.originalKey && !isVideoItem(it));
    const videoItems = allPhotos.filter((it: any) => isVideoItem(it));

    if (allItems.length === 0) {
      if (videoItems.length > 0) await downloadVideos(videoItems);
      else toast({ variant: "destructive", title: "⏳ Koi Media Nahi", description: "Gallery mein koi photo ya video nahi hai." });
      return;
    }
    if (videoItems.length > 0) {
      toast({ title: "🎬 Videos Alag Hain", description: `${videoItems.length} video(s) ZIP mein nahi aayengi. Unhein alag se download karein.` });
    }

    const totalBatches = Math.ceil(allItems.length / BATCH_SIZE);

    // Resume progress ab expire hota hai aur photo count match karna zaroori hai (pehle hamesha ke liye batch skip ho jate the)
    const storageKey = `hafash_download_progress_${galleryId}`;
    let saved = { completedBatches: [] as number[], total: allItems.length, ts: Date.now() };
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed.total === allItems.length && Date.now() - parsed.ts < RESUME_TTL_MS) saved = parsed;
      }
    } catch {}

    cancelDownloadAllRef.current = false;
    setDownloadAllActive(true);
    setDownloadAllCompleted(false);
    setDownloadAllTotalBatches(totalBatches);
    setDownloadAllProgress(0);

    let completed = 0, doneThisSession = 0;

    try {
      for (let b = 0; b < totalBatches; b++) {
        if (cancelDownloadAllRef.current) break;
        if (saved.completedBatches.includes(b)) continue;

        const slice = allItems.slice(b * BATCH_SIZE, Math.min((b + 1) * BATCH_SIZE, allItems.length));
        setDownloadAllBatch(b + 1);
        setDownloadAllProgress(0);

        try {
          completed += await downloadBatch(slice, b, totalBatches, gallery.title || 'Gallery', 'all',
            (cur, total) => setDownloadAllProgress(Math.round((cur / total) * 100)));
          doneThisSession++;
          saved.completedBatches.push(b);
          saved.ts = Date.now();
          try { localStorage.setItem(storageKey, JSON.stringify(saved)); } catch {}
        } catch (err: any) {
          if (err.message === 'CANCELLED') break;
          console.error(`[DOWNLOAD_ALL] Batch ${b + 1} failed:`, err);
        }

        if (b < totalBatches - 1 && !cancelDownloadAllRef.current) {
          setBatchPopupMessage(`Batch ${b + 1} of ${totalBatches} complete!`);
          setShowBatchPopup(true);
          setAutoContinueCountdown(1);
          await sleep(1000);
          setShowBatchPopup(false);
          setAutoContinueCountdown(0);
        }
      }

      if (!cancelDownloadAllRef.current) {
        setDownloadAllCompleted(true);
        toast(doneThisSession > 0
          ? { title: "✅ Download Complete!", description: `${completed} photos successfully downloaded.` }
          : { title: "✅ All Batches Already Downloaded", description: "Saari ZIP files pehle hi download ho chuki hain." });
        try { localStorage.removeItem(storageKey); } catch {}
        setTimeout(() => { setDownloadAllActive(false); setDownloadAllCompleted(false); }, 5000);
      } else {
        setDownloadAllActive(false);
      }
    } catch (error) {
      console.error('[DOWNLOAD_ALL] Error:', error);
      toast({ variant: "destructive", title: "Download Interrupted", description: "Kuch masla hua. Dobara try karein." });
      setDownloadAllActive(false);
    }
  }, [gallery, galleryId, firestore, canDownload, photos, BATCH_SIZE, downloadBatch, downloadVideos, bumpDownloadCount, toast]);

  const handleCancelDownloadAll = useCallback(() => {
    cancelDownloadAllRef.current = true;
    setShowBatchPopup(false);
    setDownloadAllActive(false);
    setDownloadAllCompleted(false);
    setAutoContinueCountdown(0);
    toast({ title: "Download Cancelled", description: "Aapne download cancel kar diya." });
  }, [toast]);

  const handleDownloadSelected = useCallback(async () => {
    if (selectedPhotos.size === 0) {
      toast({ variant: "destructive", title: "No photos selected", description: "Photos select karein pehle." });
      return;
    }
    if (!gallery) return;

    const selectedItems = items.filter((it: any) => selectedPhotos.has(it.id) && it.originalReady && it.originalKey);
    if (selectedItems.length === 0) {
      toast({ variant: "destructive", title: "⏳ Photos processing", description: "Selected photos abhi upload ho rahi hain." });
      return;
    }

    bumpDownloadCount();
    const CHUNK = isMobile ? SELECT_CHUNK_MOBILE : SELECT_CHUNK_DESKTOP;
    const totalChunks = Math.ceil(selectedItems.length / CHUNK);
    cancelDownloadAllRef.current = false;
    setIsPreparing(true);

    let failedChunks = 0;
    try {
      for (let c = 0; c < totalChunks; c++) {
        setPreparationStep(`ZIP ${c + 1}/${totalChunks} • 0%`);
        try {
          await downloadBatch(
            selectedItems.slice(c * CHUNK, (c + 1) * CHUNK), c, totalChunks, gallery.title, 'selected',
            (cur, total) => setPreparationStep(`ZIP ${c + 1}/${totalChunks} • ${Math.round((cur / total) * 100)}%`)
          );
        } catch (err: any) {
          if (err.name === 'RangeError' || err.message?.includes('memory')) throw err;
          console.error('[ZIP] chunk failed:', err);
          failedChunks++;
        }
        if (c < totalChunks - 1) await sleep(800);
      }

      if (failedChunks === totalChunks) {
        toast({ variant: "destructive", title: "Download Failed", description: "Koi photo download nahi ho saki. Dobara try karein." });
      } else {
        toast({ title: "✅ Download Complete", description: `${selectedItems.length} photos downloaded.` });
        setSelectedPhotos(new Set());
        setIsSelectionMode(false);
      }
    } catch (error: any) {
      console.error('[ZIP] Error:', error);
      toast({
        variant: "destructive",
        title: error.name === 'RangeError' || error.message?.includes('memory') ? "⚠️ Memory Issue" : "Download Failed",
        description: error.name === 'RangeError' || error.message?.includes('memory')
          ? "Photos kam karein ya desktop pe try karein."
          : (error.message || "Please try again."),
      });
    } finally {
      setIsPreparing(false);
      setPreparationStep('');
    }
  }, [gallery, items, selectedPhotos, isMobile, downloadBatch, bumpDownloadCount, toast]);

  const handleDownloadSingle = useCallback(async (item: any) => {
    if (!canDownload) return;
    bumpDownloadCount();

    if (!item.originalReady || !item.originalKey) {
      toast({ variant: "destructive", title: "⏳ Original Processing", description: "Full quality media abhi upload ho rahi hai. Thora wait karein." });
      return;
    }
    const filename = item.fileName || `media-${item.id}.${isVideoItem(item) ? 'mp4' : 'jpg'}`;
    const url = await getOriginalUrl(item, filename);
    if (!url) {
      toast({ variant: "destructive", title: "Download Failed", description: "Please try again" });
      return;
    }
    toast({ title: "✅ Download Started", description: `${filename} download ho rahi hai. Browser ke downloads mein check karein.` });
    const a = document.createElement('a');
    a.href = url; a.download = filename; a.style.display = 'none';
    document.body.appendChild(a);
    setTimeout(() => { a.click(); document.body.removeChild(a); }, 100);
  }, [canDownload, bumpDownloadCount, toast]);

  // ⚠️ Yeh check browser mein hota hai (hashedPassword client ko bheja ja raha hai) — sirf "soft lock" hai, asli security nahi.
  // Asli protection ke liye server-side verify + Firestore rules chahiye.
  const handlePasswordSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!gallery?.hashedPassword || verifying) return;
    setVerifying(true);
    setPasswordError(false);
    try {
      if (CryptoJS.SHA256(passwordInput).toString() === gallery.hashedPassword) {
        setIsUnlocked(true);
        try { if (galleryId) sessionStorage.setItem(`unlocked_gallery_${galleryId}`, 'true'); } catch {}
        toast({ title: "Access Granted" });
      } else {
        setPasswordError(true);
        toast({ variant: "destructive", title: "Access Denied", description: "Incorrect password. Please try again." });
      }
    } catch (err) {
      console.error(err);
      toast({ variant: "destructive", title: "Security Error" });
    } finally {
      setVerifying(false);
    }
  };

  const scrollToTop = useCallback(() => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
    scrollPositionRef.current = 0;
    try { sessionStorage.removeItem(`gallery_scroll_${galleryParam}`); } catch {}
  }, [galleryParam]);

  /* ───────────── STYLES ───────────── */

  const styles = (
    <style jsx global>{`
      @keyframes slow-zoom { from { transform: scale(1); } to { transform: scale(1.15); } }
      @keyframes kenburns { from { transform: scale(1.1) translate(0, 0); } to { transform: scale(1.25) translate(-1%, -1%); } }
      @keyframes gallery-shimmer { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }
      @keyframes scroll-hint { 0%, 100% { transform: translateY(0); opacity: .5; } 50% { transform: translateY(8px); opacity: 1; } }
      .gallery-skeleton {
        background: linear-gradient(110deg, rgba(255,255,255,0.03) 8%, rgba(212,175,55,0.12) 18%, rgba(255,255,255,0.03) 33%);
        background-size: 200% 100%;
        animation: gallery-shimmer 1.6s linear infinite;
      }
      @media (prefers-reduced-motion: reduce) {
        .gallery-skeleton { animation: none; }
      }
    `}</style>
  );

  /* ───────────── EARLY RETURNS ───────────── */

  if (isLoading) return <HafashLoader text="Synchronizing Luxury Assets..." />;

  if (!isAvailable) {
    return (
      <div className="flex flex-col items-center justify-center min-h-screen p-10 text-center animate-in fade-in zoom-in-95 duration-700">
        <div className="bg-destructive/10 p-10 rounded-full mb-10 ring-4 ring-destructive/5">
          <ShieldAlert className="w-16 h-16 text-destructive" />
        </div>
        <h1 className="text-4xl lg:text-5xl font-headline font-bold mb-6 uppercase tracking-tighter">Gallery Restricted</h1>
        <p className="text-muted-foreground mb-12 max-w-sm mx-auto italic text-lg leading-relaxed">
          Access to this collection has been restricted by the studio. Please contact the photographer for access.
        </p>
        <Link href="/">
          <Button className="rounded-full px-12 h-14 bg-primary font-bold text-lg shadow-2xl shadow-primary/20 transition-all hover:scale-105 active:scale-95">
            Return to Hafash
          </Button>
        </Link>
      </div>
    );
  }

  const isPasswordProtectionAllowed = profile?.featureOverrides?.allowPasswordProtection !== false;

  if (!!gallery?.isPasswordProtected && !isUnlocked && isPasswordProtectionAllowed) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center p-6 relative overflow-hidden">
        <div className="absolute inset-0 z-0 opacity-15">
          {gallery.coverImage && <img src={gallery.coverImage} className="w-full h-full object-cover grayscale blur-md scale-110" alt="" decoding="async" />}
        </div>
        <div className="w-full max-w-md relative z-10 space-y-12 animate-in fade-in zoom-in-95 duration-1000">
          <div className="text-center space-y-4">
            <div className="bg-primary/10 w-24 h-24 rounded-full flex items-center justify-center mx-auto mb-8 ring-8 ring-primary/5 shadow-2xl">
              <KeyRound className="w-12 h-12 text-primary" />
            </div>
            <h1 className="text-4xl lg:text-5xl font-headline font-bold uppercase tracking-tight text-white">{gallery.title}</h1>
            <p className="text-muted-foreground text-sm uppercase tracking-[0.4em] font-bold">Private Workspace Access</p>
          </div>
          <div className="bg-card/80 backdrop-blur-2xl border border-border/50 rounded-[3rem] shadow-2xl overflow-hidden ring-1 ring-white/10">
            <div className="p-10 lg:p-12 space-y-8">
              <p className="text-center text-sm text-muted-foreground italic leading-relaxed">
                This private session is protected by studio security. Please enter the unique access key.
              </p>
              <form onSubmit={handlePasswordSubmit} className="space-y-8">
                <div className="space-y-3">
                  <Label className="text-[11px] font-bold uppercase tracking-widest text-muted-foreground ml-1">Access Password</Label>
                  <div className="relative">
                    <Lock className="absolute left-4 top-4 w-5 h-5 text-primary" />
                    <Input
                      type="password"
                      placeholder="••••••••••••"
                      className={cn(
                        "pl-12 h-14 rounded-2xl bg-background/50 border-border/50 focus:border-primary/50 text-lg tracking-widest",
                        passwordError && "border-destructive/50 ring-4 ring-destructive/10"
                      )}
                      value={passwordInput}
                      onChange={(e) => setPasswordInput(e.target.value)}
                      autoFocus
                    />
                  </div>
                </div>
                <Button
                  type="submit"
                  className="w-full h-16 bg-primary text-primary-foreground hover:bg-primary/90 rounded-2xl font-bold text-xl shadow-2xl shadow-primary/20 gap-4 transition-all hover:scale-105 active:scale-95"
                  disabled={verifying || !passwordInput}
                >
                  {verifying ? <Loader2 className="w-6 h-6 animate-spin" /> : <Unlock className="w-6 h-6" />}
                  {verifying ? "Verifying..." : "Unlock Vault"}
                </Button>
              </form>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (!gallery) return null;

  /* ───────────── INTRO ───────────── */

  if (showIntro) {
    return (
      <div
        className={cn(
          "fixed inset-0 z-[999] bg-black flex flex-col justify-end p-8 lg:p-16 overflow-hidden",
          introLeaving ? "animate-out fade-out zoom-out-105 duration-800" : "animate-in fade-in duration-1000"
        )}
      >
        {hasMusic && <audio ref={audioRef} src={musicUrl} loop preload="auto" />}
        <div className="absolute inset-0">
          {effectiveHeroImage && (
            <img
              src={effectiveHeroImage}
              className="w-full h-full object-cover opacity-60 scale-110 animate-[kenburns_15s_ease-out_infinite_alternate]"
              alt=""
              loading="eager"
              fetchPriority="high"
            />
          )}
          <div className="absolute inset-0 bg-gradient-to-tr from-black via-black/60 to-transparent" />
        </div>

        <div className="relative z-10 max-w-3xl space-y-6">
          <div className="animate-in fade-in slide-in-from-left-8 duration-1200 delay-200">
            {!brandingReady ? (
              <div className="h-16 w-16 mb-4" />
            ) : isCustomBrandingActive && studioLogo ? (
              <img src={studioLogo} className="h-20 lg:h-28 w-auto object-contain drop-shadow-[0_10px_40px_rgba(212,175,55,0.5)] mb-4" alt="Logo" />
            ) : (
              <div className="flex items-center gap-3 mb-4">
                <img src="/hafash-logo.png" className="h-10 w-auto drop-shadow-2xl" alt="Logo" />
                <span className="text-2xl lg:text-4xl font-headline font-bold text-white italic drop-shadow-2xl">Hafash.pk</span>
              </div>
            )}
            <p className="text-primary italic font-headline tracking-[0.4em] text-xs lg:text-sm uppercase drop-shadow-lg mb-2">{studioName}</p>
          </div>

          <div className="space-y-4 animate-in fade-in slide-in-from-left-8 duration-1200 delay-400">
            <div className="flex flex-col items-start">
              <span className="text-primary italic font-headline tracking-[0.4em] text-xs lg:text-sm uppercase drop-shadow-lg mb-2">
                {eventLabel(gallery.eventFormat)}
              </span>
              <h1 className="font-headline drop-shadow-2xl flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-4 mt-2">
                {isCoupleEvent(gallery.eventFormat) ? (
                  <>
                    <span className="text-4xl sm:text-6xl lg:text-7xl font-bold uppercase tracking-tight text-white">{gallery.groomName || 'Groom'}</span>
                    <span className="text-3xl sm:text-4xl lg:text-5xl text-primary italic font-light px-1 sm:px-2">&amp;</span>
                    <span className="text-4xl sm:text-6xl lg:text-7xl font-bold uppercase tracking-tight text-white">{gallery.brideName || 'Bride'}</span>
                  </>
                ) : (
                  <span className="text-4xl sm:text-6xl lg:text-7xl font-bold uppercase tracking-tight text-white">
                    {gallery.celebrantName || gallery.title}
                  </span>
                )}
              </h1>
            </div>
            <p className="text-xl lg:text-3xl italic text-primary/90 font-headline drop-shadow-xl">Dear {gallery.clientName},</p>
            <div className="flex items-center gap-6 text-white/60 uppercase tracking-[0.4em] text-[10px] lg:text-xs font-bold pt-2">
              <span>{gallery.category}</span>
              <div className="w-1.5 h-1.5 rounded-full bg-primary" />
              <span>{gallery.date}</span>
            </div>
          </div>

          <div className="pt-8 animate-in fade-in slide-in-from-left-8 duration-1200 delay-600">
            <Button
              onClick={handleEnterGallery}
              className="group relative rounded-full px-12 lg:px-16 h-14 lg:h-16 bg-primary text-primary-foreground hover:bg-primary/90 font-bold gap-4 shadow-[0_20px_60px_rgba(212,175,55,0.4)] text-base lg:text-lg transition-all hover:scale-105 active:scale-95 overflow-hidden"
            >
              <span className="relative z-10">Enter Gallery</span>
              <ChevronRight className="w-5 h-5 lg:w-6 lg:h-6 relative z-10 group-hover:translate-x-1 transition-transform" />
            </Button>
            <p className="mt-4 text-white/40 text-[10px] uppercase tracking-[0.4em] font-bold">
              {gallery.photoCount || totalItems} Masterpieces {hasMusic && "• 🎵 Music On"}
            </p>
          </div>
        </div>
        {styles}
      </div>
    );
  }

  /* ───────────── MAIN ───────────── */

  const current = selectedIndex !== null ? items[selectedIndex] : null;
  const currentIsVideo = current ? isVideoItem(current) : false;
  const currentMaster: string = current ? (current.masterUrl || current.url) : '';
  const masterLoaded = lightboxLoaded === currentMaster;
  const showInitialSkeleton = galleryId !== 'demo' && !initialLoadDone && !loadError;

  return (
    <div className="min-h-screen bg-background pb-32 animate-in fade-in duration-700">
      {hasMusic && <audio ref={audioRef} src={musicUrl} loop preload="auto" />}

      {/* Scroll progress */}
      <div className="fixed top-0 inset-x-0 h-[3px] z-[80] pointer-events-none">
        <div ref={progressRef} className="h-full origin-left will-change-transform bg-gradient-to-r from-primary/30 via-primary to-primary/30" style={{ transform: 'scaleX(0)' }} />
      </div>

      {hasMusic && !isSelectionMode && !downloadAllActive && (
        <Button
          variant="ghost" size="icon"
          className="fixed top-6 right-6 lg:top-10 lg:right-10 z-[70] h-12 w-12 lg:h-14 lg:w-14 rounded-full bg-black/40 backdrop-blur-xl text-white border border-white/20 hover:bg-primary hover:text-primary-foreground transition-all shadow-2xl"
          onClick={toggleMusic}
          aria-label={isMusicMuted ? "Unmute music" : "Mute music"}
        >
          {isMusicMuted ? <VolumeX className="w-5 h-5 lg:w-6 lg:h-6" /> : <Volume2 className="w-5 h-5 lg:w-6 lg:h-6" />}
        </Button>
      )}

      <Button
        variant="ghost" size="icon"
        className="fixed top-4 left-4 lg:top-8 lg:left-8 z-[70] h-10 w-10 lg:h-12 lg:w-12 rounded-full bg-black/40 backdrop-blur-xl text-white border border-white/20 hover:bg-primary hover:text-primary-foreground transition-all shadow-2xl"
        onClick={() => (isSelectionMode ? handleClearSelection() : router.back())}
        aria-label="Back"
      >
        <ArrowLeft className="w-5 h-5 lg:w-6 lg:h-6" />
      </Button>

      {isSelectionMode && (
        <div className="fixed top-0 left-0 right-0 z-[65] bg-gradient-to-b from-primary/95 to-primary/90 backdrop-blur-xl border-b border-primary-foreground/20 shadow-2xl">
          <div className="max-w-7xl mx-auto pl-16 pr-4 lg:pl-24 py-3 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 flex-wrap">
              <span className="text-primary-foreground font-bold text-sm lg:text-base">{selectedPhotos.size} selected</span>
              <span className="text-primary-foreground/70 text-xs">(Max {MAX_SELECT})</span>
            </div>
            <div className="flex items-center gap-2">
              <Button size="sm" variant="ghost" className="text-primary-foreground hover:bg-primary-foreground/20 text-xs" onClick={handleSelectAll}>Select All</Button>
              <Button size="sm" variant="ghost" className="text-primary-foreground hover:bg-primary-foreground/20 text-xs" onClick={handleClearSelection}>Cancel</Button>
            </div>
          </div>
        </div>
      )}

      {/* HERO */}
      <div className={cn(
        "h-[85vh] lg:h-[90vh] relative overflow-hidden flex flex-col justify-between bg-card shadow-2xl",
        isCustomBrandingActive && profile?.studioBanner && "rounded-b-[4rem] lg:rounded-b-[6rem]"
      )}>
        {effectiveHeroImage && (
          <img
            src={effectiveHeroImage}
            alt=""
            className="absolute inset-0 w-full h-full object-cover object-center opacity-80 scale-105 animate-[slow-zoom_20s_infinite_alternate]"
            loading="eager"
            fetchPriority="high"
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-tr from-black/90 via-black/40 to-transparent" />
        <div className="absolute inset-x-0 bottom-0 h-40 bg-gradient-to-t from-background to-transparent pointer-events-none" />

        {!brandingReady ? (
          <div className="relative z-10 w-full h-full opacity-0" />
        ) : isCustomBrandingActive && gallery?.heroDesign ? (
          <>
            <div
              className="absolute z-10 flex flex-col items-center justify-center animate-in fade-in zoom-in-95 duration-700 w-full"
              style={{ left: `${gallery.heroDesign.brandPos?.x || 50}%`, top: `${gallery.heroDesign.brandPos?.y || 30}%`, transform: 'translate(-50%, -50%)' }}
            >
              {studioLogo && gallery.heroDesign.showLogo !== false && (
                <img src={studioLogo} className={cn(
                  "h-16 lg:h-28 w-auto object-contain drop-shadow-[0_10px_30px_rgba(0,0,0,0.8)] mb-3",
                  gallery.heroDesign.logoAnimation === 'breathing' && "animate-breathing",
                  gallery.heroDesign.logoAnimation === 'spin-360' && "animate-spin-360",
                  gallery.heroDesign.logoAnimation === 'shimmer' && "animate-shimmer"
                )} alt="Logo" />
              )}
              {gallery.heroDesign.showStudioName !== false && (
                <span
                  className={`${gallery.heroDesign.premiumStyle || 'premium-style-1'} text-center whitespace-nowrap`}
                  style={{ fontSize: `${gallery.heroDesign.brandSize || 50}px` }}
                >
                  {gallery.heroDesign.photographerName || studioName}
                </span>
              )}
            </div>

            <div
              className="absolute z-10 flex flex-col items-center justify-center text-center animate-in fade-in zoom-in-95 duration-700 delay-200 w-full"
              style={{ left: `${gallery.heroDesign.detailPos?.x || 50}%`, top: `${gallery.heroDesign.detailPos?.y || 80}%`, transform: 'translate(-50%, -50%)' }}
            >
              <p className="text-primary tracking-[0.3em] text-[10px] lg:text-xs font-bold uppercase mb-1 drop-shadow-md">
                {eventLabel(gallery.eventFormat)}
              </p>
              <h1
                className="font-headline drop-shadow-2xl flex flex-col sm:flex-row sm:items-center justify-center gap-1 sm:gap-2 whitespace-nowrap"
                style={{ fontSize: `${gallery.heroDesign.detailSize || 50}px` }}
              >
                {isCoupleEvent(gallery.eventFormat) ? (
                  <>
                    <span className="font-bold uppercase tracking-tight text-white drop-shadow-lg">{gallery.groomName || 'Groom'}</span>
                    <span className="text-primary italic font-light px-1 drop-shadow-lg">&amp;</span>
                    <span className="font-bold uppercase tracking-tight text-white drop-shadow-lg">{gallery.brideName || 'Bride'}</span>
                  </>
                ) : (
                  <span className="font-bold uppercase tracking-tight text-white drop-shadow-lg">{gallery.celebrantName || gallery.title}</span>
                )}
              </h1>
              <p className="text-sm lg:text-base text-white/90 italic mt-2 drop-shadow-md">
                {gallery.heroDesign.emoji || ''} {gallery.date} {gallery.heroDesign.emoji || ''}
              </p>
            </div>
          </>
        ) : (
          <>
            <div className="relative z-10 w-full pt-12 lg:pt-16 pl-8 lg:pl-16 flex flex-col items-start justify-start text-left">
              {isCustomBrandingActive && studioLogo ? (
                <div className="flex flex-col items-start space-y-2 animate-in fade-in slide-in-from-top-6 duration-1000">
                  <img src={studioLogo} className="h-20 lg:h-32 w-auto object-contain drop-shadow-[0_10px_30px_rgba(212,175,55,0.5)]" alt="Logo" decoding="async" />
                  <span className="premium-hero-name text-3xl lg:text-5xl">{studioName}</span>
                </div>
              ) : (
                <div className="flex flex-col items-start space-y-2 animate-in fade-in slide-in-from-top-6 duration-1000">
                  <div className="flex items-center gap-3 mt-10 lg:mt-0">
                    <img src="/hafash-logo.png" className="h-[45px] lg:h-[60px] w-auto drop-shadow-2xl" alt="Logo" />
                    <span className="text-4xl sm:text-5xl lg:text-6xl font-headline font-bold text-white italic drop-shadow-2xl">Hafash.pk</span>
                  </div>
                  <span className="text-[10px] lg:text-[13px] font-bold tracking-[0.4em] text-primary/80 uppercase drop-shadow-lg">Luxury gallery delivery</span>
                </div>
              )}
            </div>

            <div className="relative z-10 w-full pb-16 lg:pb-20 pl-8 lg:pl-16 pr-8 lg:pr-16">
              <div className="w-full max-w-4xl space-y-2">
                <span className="text-primary tracking-[0.3em] text-[10px] lg:text-xs font-bold uppercase mb-1 block">
                  {eventLabel(gallery.eventFormat)}
                </span>
                <h1 className="font-headline drop-shadow-2xl">
                  <span className="text-3xl sm:text-4xl lg:text-5xl font-bold uppercase tracking-tight text-white">
                    {isCoupleEvent(gallery.eventFormat) && gallery.groomName && gallery.brideName
                      ? `${gallery.groomName} & ${gallery.brideName}`
                      : (gallery.groomName || gallery.celebrantName || gallery.title)}
                  </span>
                </h1>
                <p className="text-lg lg:text-xl italic text-primary font-headline drop-shadow-xl pt-2">Dear {gallery.clientName},</p>
                <div className="flex items-center gap-4 text-white/80 uppercase tracking-[0.3em] text-[10px] lg:text-xs font-bold pt-1">
                  <span>{gallery.category}</span>
                  <div className="w-1.5 h-1.5 rounded-full bg-primary" />
                  <span>{gallery.date}</span>
                </div>
              </div>
            </div>
          </>
        )}

        <div className="absolute bottom-6 left-1/2 -translate-x-1/2 z-10 text-white/60 pointer-events-none animate-[scroll-hint_2.2s_ease-in-out_infinite]">
          <ChevronRight className="w-6 h-6 rotate-90" />
        </div>
      </div>

      {/* STICKY TOOLBAR */}
      {!isSelectionMode && (
        <div className="sticky top-0 z-[55] mt-10 bg-background/70 backdrop-blur-2xl border-b border-white/10">
          <div className="max-w-7xl mx-auto pl-16 pr-4 lg:pl-24 lg:pr-28 py-3 flex flex-col sm:flex-row items-center justify-between gap-3">
            <div className="shrink-0 text-center sm:text-left">
              <h2 className="text-lg sm:text-2xl font-headline font-bold text-white uppercase tracking-tight leading-none">The Gallery</h2>
              <p className="text-[10px] text-muted-foreground font-bold tracking-[0.25em] uppercase mt-1">
                {totalItems}{gallery.photoCount && gallery.photoCount > totalItems ? ` / ${gallery.photoCount}` : ''} moments
              </p>
            </div>

            <div className="flex flex-wrap justify-center sm:justify-end items-center gap-2 ml-auto">
              {whatsappNumber && (
                <Button
                  className="rounded-full px-4 h-9 bg-primary text-primary-foreground hover:bg-primary/90 font-bold gap-1.5 shadow-xl text-[10px] lg:text-xs transition-all hover:scale-105"
                  onClick={() => window.open(`https://wa.me/${whatsappNumber.replace(/\D/g, '')}`, '_blank')}
                >
                  <MessageCircle className="w-3 h-3" /> Contact
                </Button>
              )}

              {totalItems > 0 && slideshowAllowed && (
                <Button
                  className="rounded-full px-4 h-9 bg-transparent border border-white/30 text-white hover:bg-white/10 font-bold gap-1.5 backdrop-blur-md text-[10px] lg:text-xs transition-all hover:scale-105"
                  onClick={() => { openLightbox(0); setIsSlideshowPlaying(true); }}
                >
                  <Play className="w-3 h-3" /> Slideshow
                </Button>
              )}

              {totalItems > 0 && galleryId !== 'demo' && gallery.enableFaceSearch !== false && faceSearchAllowed && (
                <Button
                  className="rounded-full px-4 h-9 bg-primary/15 border border-primary/50 text-primary hover:bg-primary/25 font-bold gap-1.5 text-[10px] lg:text-xs transition-all hover:scale-105"
                  onClick={() => { setFaceMounted(true); setFaceOpen(true); }}
                >
                  <ScanFace className="w-3 h-3" /> Find my photos
                  {faceCount > 0 && (
                    <span className="ml-1 rounded-full bg-primary text-primary-foreground px-1.5 text-[9px]">{faceCount}</span>
                  )}
                </Button>
              )}

              {canDownload && totalItems > 0 && (
                <Button
                  className="rounded-full px-4 h-9 bg-gradient-to-r from-primary to-primary/80 text-primary-foreground font-bold gap-1.5 shadow-xl text-[10px] lg:text-xs transition-all hover:scale-105"
                  onClick={handleDownloadAll}
                  disabled={downloadAllActive || isPreparing}
                >
                  {isPreparing && !isSelectionMode ? <Loader2 className="w-3 h-3 animate-spin" /> : <Package className="w-3 h-3" />} Download
                </Button>
              )}

              {canDownload && totalItems > 0 && (
                <Button
                  className="rounded-full px-4 h-9 bg-transparent border border-white/30 text-white hover:bg-white/10 font-bold gap-1.5 backdrop-blur-md text-[10px] lg:text-xs transition-all hover:scale-105"
                  onClick={() => { setIsSelectionMode(true); setSelectedPhotos(new Set()); }}
                >
                  <CheckSquare className="w-3 h-3" /> Select
                </Button>
              )}

              <Button
                variant="outline"
                className="rounded-full px-4 h-9 bg-transparent border border-white/30 text-white hover:bg-white/10 font-bold gap-1.5 backdrop-blur-md text-[10px] lg:text-xs transition-all hover:scale-105"
                onClick={shareGallery}
              >
                <Share2 className="w-3 h-3" /> Share
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* PHOTOGRAPHER NOTE */}
      {hasNoteContent && (
        <div
          ref={noteRef}
          className={cn(
            "relative max-w-5xl mx-auto px-6 pt-28 lg:pt-36 transition-all duration-1000 ease-out",
            noteVisible ? "opacity-100 translate-y-0" : "opacity-0 translate-y-12"
          )}
        >
          <div className="absolute inset-0 pointer-events-none overflow-hidden">
            <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[600px] h-[600px] bg-[radial-gradient(circle,rgba(212,175,55,0.15)_0%,transparent_70%)] blur-3xl" />
          </div>

          <div className="relative">
            <div className="flex items-center justify-center gap-6 mb-12">
              <div className="h-px w-20 lg:w-32 bg-gradient-to-r from-transparent to-primary/60" />
              <div className="relative">
                <div className="absolute inset-0 bg-primary/30 blur-xl rounded-full" />
                <div className="relative h-16 w-16 rounded-full bg-primary/10 border border-primary/40 flex items-center justify-center backdrop-blur-sm">
                  <PenTool className="w-7 h-7 text-primary" />
                </div>
              </div>
              <div className="h-px w-20 lg:w-32 bg-gradient-to-l from-transparent to-primary/60" />
            </div>

            <div className="relative bg-gradient-to-br from-card/60 via-card/40 to-card/20 backdrop-blur-2xl border border-primary/20 rounded-[3rem] p-10 lg:p-16 shadow-[0_30px_80px_rgba(0,0,0,0.4)] overflow-hidden">
              <div className="absolute inset-4 border border-primary/10 rounded-[2.5rem] pointer-events-none" />
              <div className="absolute -top-4 left-8 lg:left-16 -translate-y-2">
                <Quote className="w-16 h-16 lg:w-24 lg:h-24 text-primary/30 fill-primary/10" />
              </div>

              <div className="relative pt-8 lg:pt-12 space-y-8">
                <div className="flex items-center justify-center gap-3">
                  <div className="h-px w-8 bg-primary/40" />
                  <span className="text-[10px] lg:text-xs font-bold uppercase tracking-[0.5em] text-primary">A Note From The Studio</span>
                  <div className="h-px w-8 bg-primary/40" />
                </div>

                <p className="text-center text-lg lg:text-2xl xl:text-3xl italic font-headline leading-[1.7] text-white/90 whitespace-pre-wrap px-2 lg:px-8">
                  “{gallery.photographerNote}”
                </p>

                <div className="flex flex-col items-center gap-6 pt-8">
                  <div className="flex items-center justify-center gap-4">
                    <div className="h-px w-12 bg-gradient-to-r from-transparent to-primary/60" />
                    <Sparkles className="w-4 h-4 text-primary" />
                    <div className="h-px w-12 bg-gradient-to-l from-transparent to-primary/60" />
                  </div>

                  {isCustomBrandingActive && studioLogo ? (
                    <img src={studioLogo} className="h-14 lg:h-16 w-auto object-contain drop-shadow-2xl" alt={studioName} />
                  ) : (
                    <div className="text-center space-y-2">
                      <p className="text-primary italic font-headline text-2xl lg:text-3xl tracking-wide">{studioName}</p>
                      {profile?.photographerName && (
                        <p className="text-[10px] lg:text-xs font-bold uppercase tracking-[0.4em] text-muted-foreground">{profile.photographerName}</p>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-center gap-4 mt-12">
              <div className="h-px w-12 bg-gradient-to-r from-transparent to-primary/40" />
              <div className="w-1.5 h-1.5 rounded-full bg-primary/60" />
              <div className="w-2 h-2 rounded-full bg-primary" />
              <div className="w-1.5 h-1.5 rounded-full bg-primary/60" />
              <div className="h-px w-12 bg-gradient-to-l from-transparent to-primary/40" />
            </div>
          </div>
        </div>
      )}

      {/* GRID */}
      <div className="max-w-[1800px] mx-auto px-3 lg:px-6 mt-16 space-y-10">
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7 gap-2 lg:gap-3">
          {items.map((item: any, idx: number) => (
            <GalleryItem
              key={item.id}
              item={item}
              index={idx}
              eager={idx < EAGER_COUNT}
              showWatermark={showWatermark}
              canDownload={canDownload}
              onFavorite={handleFavorite}
              onDownload={handleDownloadSingle}
              onOpen={openLightbox}
              onImageError={handleImageError}
              isSelectionMode={isSelectionMode}
              isSelected={selectedPhotos.has(item.id)}
              onToggleSelect={togglePhotoSelection}
              customBranding={isCustomBrandingActive}
              studioLogo={studioLogo}
              studioName={studioName}
            />
          ))}

          {/* Loading niche chalti rehti hai: skeleton cards sirf grid ke end mein */}
          {(showInitialSkeleton || (photosLoading && hasMore)) &&
            Array.from({ length: showInitialSkeleton ? 12 : 6 }).map((_, i) => <SkeletonCard key={`sk-${i}`} />)}
        </div>

        {/* Sentinel: yahan pahunchne se ~3 screen pehle hi agla page lagna shuru */}
        <div ref={sentinelRef} className="h-px w-full" aria-hidden />

        {loadError && (
          <div className="flex flex-col items-center gap-3 py-8">
            <p className="text-sm text-muted-foreground">Photos load nahi ho sakin. Internet check karke dobara try karein.</p>
            <Button className="rounded-full gap-2" onClick={() => loadMore()}>
              <RefreshCw className="w-4 h-4" /> Retry
            </Button>
          </div>
        )}

        {!hasMore && initialLoadDone && totalItems > FIRST_PAGE_SIZE && (
          <div className="text-center py-8">
            <p className="text-muted-foreground text-sm italic font-headline">— End of Gallery —</p>
          </div>
        )}

        {initialLoadDone && totalItems === 0 && !photosLoading && (
          <div className="text-center py-24 text-muted-foreground">
            <Camera className="w-12 h-12 mx-auto mb-4 opacity-30" />
            <p className="italic font-headline">Photos jald hi yahan aayengi.</p>
          </div>
        )}
      </div>

      {/* BACK TO TOP */}
      {showTop && !isSelectionMode && selectedIndex === null && (
        <Button
          size="icon"
          className="fixed bottom-6 right-6 z-[60] h-12 w-12 rounded-full bg-black/50 backdrop-blur-xl text-white border border-white/20 hover:bg-primary hover:text-primary-foreground shadow-2xl animate-in fade-in zoom-in-90 duration-300"
          onClick={scrollToTop}
          aria-label="Back to top"
        >
          <ArrowUp className="w-5 h-5" />
        </Button>
      )}

      {isSelectionMode && selectedPhotos.size > 0 && (
        <div className="fixed bottom-6 left-4 right-4 lg:left-1/2 lg:-translate-x-1/2 lg:right-auto z-[70]">
          <Button
            onClick={handleDownloadSelected}
            disabled={isPreparing}
            className="w-full lg:w-auto rounded-2xl h-16 px-10 font-bold gap-3 bg-primary text-primary-foreground hover:bg-primary/90 shadow-[0_20px_60px_rgba(212,175,55,0.5)] text-base transition-all hover:scale-105 active:scale-95 disabled:opacity-70"
          >
            {isPreparing ? (
              <><Loader2 className="w-5 h-5 animate-spin" />{preparationStep || "Preparing..."}</>
            ) : (
              <><Download className="w-5 h-5" />Download {selectedPhotos.size} Photos</>
            )}
          </Button>
        </div>
      )}

      {/* DOWNLOAD ALL OVERLAY */}
      {downloadAllActive && (
        <div className="fixed inset-0 z-[100] bg-background/95 backdrop-blur-3xl flex items-center justify-center p-6 animate-in fade-in duration-500">
          <div className="w-full max-w-lg space-y-8">
            <div className="text-center space-y-6">
              <div className="inline-flex items-center justify-center w-24 h-24 rounded-full bg-primary/10 border-2 border-primary/30 relative">
                {downloadAllCompleted ? (
                  <PackageCheck className="w-12 h-12 text-primary" />
                ) : (
                  <>
                    <Package className="w-12 h-12 text-primary" />
                    <div className="absolute inset-0 rounded-full border-4 border-primary/30 border-t-primary animate-spin" />
                  </>
                )}
              </div>
              <div className="space-y-3">
                <h2 className="text-3xl lg:text-4xl font-headline font-bold text-white">
                  {downloadAllCompleted ? "Download Complete! 🎉" : "Downloading All Photos"}
                </h2>
                {!downloadAllCompleted && (
                  <p className="text-primary text-lg font-bold">Batch {downloadAllBatch} of {downloadAllTotalBatches}</p>
                )}
              </div>
            </div>

            {!downloadAllCompleted && (
              <>
                <div className="space-y-4">
                  <div className="h-3 bg-white/10 rounded-full overflow-hidden">
                    <div className="h-full bg-gradient-to-r from-primary to-primary/70 transition-all duration-300" style={{ width: `${downloadAllProgress}%` }} />
                  </div>
                  <div className="flex justify-between text-xs font-bold uppercase tracking-widest text-muted-foreground">
                    <span>Preparing photos...</span>
                    <span>{downloadAllProgress}%</span>
                  </div>
                </div>
                <div className="flex justify-center pt-4">
                  <Button variant="outline" onClick={handleCancelDownloadAll} className="rounded-full px-8 h-12 border-white/20 text-white hover:bg-white/10">
                    Cancel Download
                  </Button>
                </div>
              </>
            )}

            {downloadAllCompleted && (
              <div className="text-center space-y-2">
                <p className="text-muted-foreground text-sm italic">Saari photos successfully download ho gayi hain.</p>
                <p className="text-primary text-xs font-bold uppercase tracking-widest">Files ke liye apna Downloads folder check karein</p>
              </div>
            )}
          </div>
        </div>
      )}

      {showBatchPopup && (
        <div className="fixed inset-0 z-[110] bg-black/80 backdrop-blur-2xl flex items-center justify-center p-6 animate-in fade-in duration-500">
          <div className="w-full max-w-md bg-card border border-primary/30 rounded-[2.5rem] p-10 space-y-8 shadow-[0_50px_100px_rgba(0,0,0,0.6)]">
            <div className="text-center space-y-4">
              <div className="inline-flex items-center justify-center w-20 h-20 rounded-full bg-green-500/10 border-2 border-green-500/30">
                <CheckCircle2 className="w-10 h-10 text-green-500" />
              </div>
              <h3 className="text-2xl font-headline font-bold text-white">Batch Complete!</h3>
              <p className="text-muted-foreground text-sm italic leading-relaxed">{batchPopupMessage}</p>
            </div>
            <div className="text-center space-y-3">
              <div className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-primary/10 border-2 border-primary/30">
                <span className="text-3xl font-headline font-bold text-primary">{autoContinueCountdown}</span>
              </div>
              <p className="text-muted-foreground text-xs uppercase tracking-widest font-bold">Next batch automatic shuru ho raha hai...</p>
              <Button variant="ghost" onClick={handleCancelDownloadAll} className="rounded-full px-6 h-10 text-muted-foreground hover:bg-white/5 text-xs">Cancel</Button>
            </div>
          </div>
        </div>
      )}

      {videoDownloadProgress && (
        <div className="fixed inset-0 z-[100] bg-background/95 backdrop-blur-3xl flex items-center justify-center p-6 animate-in fade-in duration-500">
          <div className="w-full max-w-md bg-card border border-primary/30 rounded-[2.5rem] p-10 space-y-8 shadow-[0_50px_100px_rgba(0,0,0,0.6)] text-center">
            <div className="inline-flex items-center justify-center w-20 h-20 rounded-full bg-primary/10 border-2 border-primary/30 relative">
              <Package className="w-10 h-10 text-primary" />
              <div className="absolute inset-0 rounded-full border-4 border-primary/30 border-t-primary animate-spin" />
            </div>
            <div className="space-y-2">
              <h3 className="text-2xl font-headline font-bold text-white">Downloading Videos...</h3>
              <p className="text-primary text-lg font-bold">{videoDownloadProgress.current} / {videoDownloadProgress.total}</p>
              <p className="text-muted-foreground text-sm italic">Har video ke beech 2 second ka gap hai taake browser block na kare.</p>
            </div>
            <Button
              variant="outline"
              onClick={() => { cancelDownloadAllRef.current = true; setVideoDownloadProgress(null); }}
              className="rounded-full px-8 h-12 border-white/20 text-white hover:bg-white/10"
            >
              Cancel Downloads
            </Button>
          </div>
        </div>
      )}

      {/* THANK YOU — sirf jab saari photos load ho chuki hon, taake scroll ke beech mein na aaye */}
      {totalItems > 0 && !isSelectionMode && !hasMore && (
        <div className="relative mt-32 py-28 lg:py-36 overflow-hidden">
          <div className="absolute inset-0 bg-gradient-to-b from-background via-primary/5 to-background" />
          <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(212,175,55,0.08)_0%,transparent_70%)]" />
          <div className="relative z-10 max-w-4xl mx-auto px-6 text-center space-y-10">
            <div className="inline-flex items-center justify-center w-20 h-20 rounded-full bg-primary/10 border border-primary/30 shadow-2xl">
              <Sparkles className="w-9 h-9 text-primary" />
            </div>
            <div className="space-y-6">
              <div className="flex items-center justify-center gap-4">
                <div className="h-px w-16 bg-gradient-to-r from-transparent to-primary/60" />
                <span className="text-[10px] font-bold uppercase tracking-[0.6em] text-primary">The End</span>
                <div className="h-px w-16 bg-gradient-to-l from-transparent to-primary/60" />
              </div>
              <h2 className="text-4xl sm:text-6xl lg:text-7xl font-headline font-bold text-white uppercase tracking-tight leading-[1.1] drop-shadow-2xl">
                Thank You,<br />
                <span className="text-primary italic">{gallery.clientName}</span>
              </h2>
              <p className="text-lg lg:text-xl text-muted-foreground italic font-headline max-w-2xl mx-auto leading-relaxed pt-4">
                {gallery.thankYouMessage || `It was an honor to capture your beautiful moments. Thank you for choosing ${studioName}.`}
              </p>
            </div>
            <div className="pt-4">
              {isCustomBrandingActive && studioLogo ? (
                <img src={studioLogo} className="h-16 w-auto mx-auto object-contain opacity-80" alt="Studio Logo" />
              ) : (
                <p className="text-primary italic font-headline tracking-[0.4em] text-sm uppercase">— {studioName}</p>
              )}
            </div>
            <div className="flex flex-wrap justify-center items-center gap-4 pt-8">
              {whatsappNumber && (
                <Button
                  className="rounded-full px-10 h-14 bg-primary text-primary-foreground hover:bg-primary/90 font-bold gap-3 shadow-2xl transition-all hover:scale-105 active:scale-95"
                  onClick={() => window.open(`https://wa.me/${whatsappNumber.replace(/\D/g, '')}`, '_blank')}
                >
                  <MessageCircle className="w-5 h-5" /> Contact Studio
                </Button>
              )}
              <Button variant="outline" className="rounded-full px-10 h-14 border-white/20 text-white hover:bg-white/10 gap-3 backdrop-blur-xl font-bold transition-all hover:scale-105" onClick={shareGallery}>
                <Share2 className="w-5 h-5" /> Share Gallery
              </Button>
              <Button variant="outline" className="rounded-full px-10 h-14 border-white/20 text-white hover:bg-white/10 gap-3 backdrop-blur-xl font-bold transition-all hover:scale-105" onClick={scrollToTop}>
                <ArrowUp className="w-5 h-5" /> Back to Top
              </Button>
            </div>
          </div>
        </div>
      )}

      <footer className="mt-16 pt-16 pb-12 border-t border-border/20 px-8">
        <div className="max-w-4xl mx-auto text-center space-y-8">
          <div className="flex flex-col items-center gap-6">
            <div className="flex items-center gap-4 opacity-50 hover:opacity-100 transition-all duration-700 cursor-default">
              <img src="/hafash-logo.png" alt="Hafash" className="h-10 w-auto grayscale brightness-200" />
              <div className="h-8 w-px bg-border/50" />
              <span className="text-[11px] font-bold uppercase tracking-[0.6em] text-muted-foreground">Deliver Memories Beautifully</span>
            </div>
            <p className="text-muted-foreground text-xs font-bold uppercase tracking-[0.2em] italic">
              © {new Date().getFullYear()} {studioName}. Powered by Hafash.pk
            </p>
          </div>
        </div>
      </footer>

      {/* LIGHTBOX */}
      {current && (
        <div
          className="fixed inset-0 z-[100] bg-background/98 backdrop-blur-3xl flex items-center justify-center p-4 lg:p-10 animate-in fade-in duration-300"
          onClick={closeLightbox}
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
        >
          <div className="absolute top-6 lg:top-10 left-1/2 -translate-x-1/2 z-30 px-6 py-2 rounded-full bg-black/60 backdrop-blur-xl border border-white/10 text-white text-[11px] font-bold uppercase tracking-[0.3em]">
            {(selectedIndex ?? 0) + 1} / {gallery.photoCount && gallery.photoCount > totalItems ? gallery.photoCount : totalItems}
          </div>

          <Button
            variant="ghost" size="icon"
            className="absolute top-6 right-6 lg:top-10 lg:right-10 z-30 text-white h-12 w-12 lg:h-16 lg:w-16 hover:bg-primary hover:text-primary-foreground rounded-full transition-all shadow-2xl bg-black/40 backdrop-blur-xl border border-white/20"
            onClick={(e) => { e.stopPropagation(); closeLightbox(); }}
            aria-label="Close"
          >
            <X className="w-6 h-6 lg:w-8 lg:h-8" />
          </Button>

          {totalItems > 1 && (
            <>
              <Button
                variant="ghost" size="icon"
                className="absolute left-4 lg:left-10 top-1/2 -translate-y-1/2 z-30 text-white h-12 w-12 lg:h-16 lg:w-16 hover:bg-primary hover:text-primary-foreground rounded-full transition-all shadow-2xl bg-black/40 backdrop-blur-xl border border-white/20"
                onClick={(e) => { e.stopPropagation(); setIsSlideshowPlaying(false); goPrev(); }}
                aria-label="Previous"
              >
                <ChevronLeft className="w-7 h-7 lg:w-9 lg:h-9" />
              </Button>
              <Button
                variant="ghost" size="icon"
                className="absolute right-4 lg:right-10 top-1/2 -translate-y-1/2 z-30 text-white h-12 w-12 lg:h-16 lg:w-16 hover:bg-primary hover:text-primary-foreground rounded-full transition-all shadow-2xl bg-black/40 backdrop-blur-xl border border-white/20"
                onClick={(e) => { e.stopPropagation(); setIsSlideshowPlaying(false); goNext(); }}
                aria-label="Next"
              >
                <ChevronRight className="w-7 h-7 lg:w-9 lg:h-9" />
              </Button>
            </>
          )}

          <div className="relative w-full h-full flex items-center justify-center">
            {currentIsVideo ? (
              <video
                key={current.id}
                src={currentMaster}
                poster={current.thumbUrl}
                controls autoPlay playsInline
                onClick={(e) => e.stopPropagation()}
                onError={() => handleImageError(current)}
                className="relative max-w-full max-h-[85vh] object-contain rounded-2xl shadow-[0_0_80px_rgba(0,0,0,0.5)] border border-white/5"
              />
            ) : (
              <>
                {/* Thumbnail grid se already cache mein hai = lightbox foran khulta hai, HD upar fade-in hoti hai */}
                <img
                  src={current.thumbUrl || current.url}
                  alt=""
                  className={cn(
                    "absolute inset-0 m-auto max-w-[95vw] max-h-[90vh] object-contain rounded-2xl shadow-2xl transition-opacity duration-300",
                    masterLoaded ? "opacity-0" : "opacity-100"
                  )}
                />
                <img
                  key={current.id}
                  src={currentMaster}
                  alt=""
                  onClick={(e) => e.stopPropagation()}
                  onLoad={() => setLightboxLoaded(currentMaster)}
                  onError={() => handleImageError(current)}
                  decoding="async"
                  className={cn(
                    "absolute inset-0 m-auto max-w-[95vw] max-h-[90vh] object-contain rounded-2xl shadow-[0_0_80px_rgba(0,0,0,0.5)] border border-white/5 transition-opacity duration-300",
                    masterLoaded ? "opacity-100" : "opacity-0"
                  )}
                />
                {!masterLoaded && (
                  <div className="absolute bottom-28 left-1/2 -translate-x-1/2 flex items-center gap-2 px-4 py-2 rounded-full bg-black/60 backdrop-blur-xl border border-white/10 text-white/80 text-[10px] font-bold uppercase tracking-widest pointer-events-none">
                    <Loader2 className="w-3 h-3 animate-spin" /> HD loading
                  </div>
                )}
              </>
            )}

            {showWatermark && (
              <Watermark custom={customWatermark} logo={studioLogo} name={studioName} className="pointer-events-none" />
            )}
          </div>

          <div
            className="absolute bottom-6 lg:bottom-10 left-1/2 -translate-x-1/2 z-30 flex items-center gap-3 px-4 py-3 rounded-full bg-black/60 backdrop-blur-xl border border-white/10 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {totalItems > 1 && slideshowAllowed && (
              <Button
                variant="ghost" size="icon"
                className={cn("h-12 w-12 rounded-full text-white hover:bg-primary hover:text-primary-foreground transition-all", isSlideshowPlaying && "bg-primary text-primary-foreground")}
                onClick={() => setIsSlideshowPlaying(p => !p)}
                aria-label={isSlideshowPlaying ? "Pause slideshow" : "Play slideshow"}
              >
                {isSlideshowPlaying ? <Pause className="w-6 h-6" /> : <Play className="w-6 h-6" />}
              </Button>
            )}

            <Button
              variant="ghost" size="icon"
              className={cn("h-12 w-12 rounded-full text-white hover:bg-primary hover:text-primary-foreground transition-all", current.isFavorite && "bg-primary text-primary-foreground")}
              onClick={() => handleFavorite(current.id, !!current.isFavorite)}
              aria-label="Favorite"
            >
              <Heart className={cn("w-6 h-6", current.isFavorite && "fill-current")} />
            </Button>

            {canDownload && (
              <Button
                variant="ghost" size="icon"
                className="h-12 w-12 rounded-full text-white hover:bg-primary hover:text-primary-foreground transition-all"
                onClick={() => handleDownloadSingle(current)}
                aria-label="Download"
              >
                <Download className="w-6 h-6" />
              </Button>
            )}

            <div className="w-px h-6 bg-white/20 mx-1" />

            <Button
              variant="ghost" size="icon"
              className="h-12 w-12 rounded-full text-white hover:bg-primary hover:text-primary-foreground transition-all"
              onClick={shareGallery}
              aria-label="Share"
            >
              <Share2 className="w-5 h-5" />
            </Button>
          </div>

          {isSlideshowPlaying && slideshowAllowed && (
            <div className="absolute bottom-0 left-0 right-0 h-1 bg-white/10 z-40">
              <div
                key={selectedIndex}
                className="h-full bg-primary"
                style={{ width: '100%', transformOrigin: 'left', animation: `slideshow-fill ${SLIDESHOW_INTERVAL}ms linear` }}
              />
              <style jsx global>{`@keyframes slideshow-fill { from { transform: scaleX(0); } to { transform: scaleX(1); } }`}</style>
            </div>
          )}
        </div>
      )}

      {styles}

      {faceMounted && faceSearchAllowed && galleryId && gallery && !isLoading && (
        <FaceRecognitionPanel
          galleryId={galleryId}
          firestore={firestore}
          isOwner={isOwner}
          user={user}
          open={faceOpen}
          onClose={() => setFaceOpen(false)}
          onCountChange={setFaceCount}
          canOpenOriginal={canDownload && !showWatermark}
        />
      )}

      {!isSelectionMode && galleryId && gallery && (
        <ReviewFormSection
          galleryId={galleryId}
          galleryTitle={gallery.title}
          clientName={gallery.clientName}
          eventType={gallery.category}
          photographerId={gallery.userId || profile?.userId || null}
        />
      )}
    </div>
  );
}