"use client";

import { useFirestore, useDoc, useUser, useCollection } from '@/firebase';
import { useParams, useRouter } from 'next/navigation';
import {
  Trash2 as Trash2Icon, Image as ImageIcon, ArrowLeft as ArrowLeftIcon,
  Eye as EyeIcon, Loader2 as Loader2Icon, FileText as FileTextIcon,
  Copy as CopyIcon, Check as CheckIcon, LayoutGrid as LayoutGridIcon,
  AlertCircle as AlertCircleIcon, User as UserIcon, Calendar as CalendarIcon,
  ExternalLink as ExternalLinkIcon, Music as MusicIcon, Play as PlayIcon,
  Pause as PauseIcon, Upload as UploadIcon, X as XIcon, Search as SearchIcon,
  Crown as CrownIcon, Zap, Star as StarIcon, Settings as SettingsIcon,
  Palette as PaletteIcon, Heart as HeartIcon, ChevronLeft as ChevronLeftIcon,
  ChevronRight as ChevronRightIcon, Smartphone as SmartphoneIcon,
  Monitor as MonitorIcon, CheckCircle2 as CheckCircleIcon, Circle as CircleIcon,
  Globe as GlobeIcon, CheckSquare as CheckSquareIcon, Wand2 as WandIcon,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { useToast } from '@/hooks/use-toast';
import {
  doc, deleteDoc, updateDoc, collection, query, orderBy, getDocs, writeBatch,
} from 'firebase/firestore';
import { deleteGalleryFiles, requestUploadUrl, getMusicSignedUrl, refreshPhotoUrls } from '@/app/actions/storage';
import Link from 'next/link';
import { useMemo, useEffect, useState, useCallback, useRef } from 'react';
import { cn } from '@/lib/utils';
import { HafashLoader } from '@/components/ui/hafash-loader';
import HeroDesigner from '@/components/dashboard/HeroDesigner';

/* ----------------------------------------------------------------------------
   Helpers
---------------------------------------------------------------------------- */

const OWNER_EMAILS = ['hafashgroup60@gmail.com'];
const COUPLE_FORMATS = ['wedding', 'mehndi', 'mayo', 'barat', 'walima', 'nikkah', 'engagement'];
const PREVIEW_COUNT = 23;
const nowIso = () => new Date().toISOString();

/** Cover ko storage key se match karte hain, kyun ke signed URLs refresh hoke badalte rehte hain. */
const isCoverOf = (event: any, item: any) => {
  if (!event || !item) return false;
  if (event.coverKey) return item.storageKey === event.coverKey;
  return !!event.coverImage && event.coverImage === item.url;
};

const keyFromUrl = (url: string) => {
  try {
    const p = new URL(url).pathname;
    return p.startsWith('/') ? p.slice(1) : p;
  } catch {
    return '';
  }
};

const coverTitleOf = (event: any) => {
  if (COUPLE_FORMATS.includes(event?.eventFormat) && (event?.groomName || event?.brideName)) {
    return [event.groomName, event.brideName].filter(Boolean).join(' & ');
  }
  return event?.celebrantName || event?.title || 'Untitled gallery';
};

/* ----------------------------------------------------------------------------
   PhotoTile: dono grids (dashboard + full view) ek hi component use karte hain
---------------------------------------------------------------------------- */

function PhotoTile({
  item, isCover, isProcessing, selectMode, selected, aspect,
  onOpen, onSetCover, onDelete, onToggleSelect,
}: {
  item: any; isCover: boolean; isProcessing: boolean; selectMode: boolean;
  selected: boolean; aspect: string;
  onOpen: () => void; onSetCover: () => void; onDelete: () => void; onToggleSelect: () => void;
}) {
  return (
    <div
      className={cn(
        "group relative rounded-xl overflow-hidden border bg-black transition-all",
        aspect,
        selected ? "border-primary ring-2 ring-primary/50" : isCover ? "border-primary/70" : "border-white/10 hover:border-white/30"
      )}
    >
      <button
        type="button"
        onClick={selectMode ? onToggleSelect : onOpen}
        className="absolute inset-0 w-full h-full focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        aria-label={selectMode ? "Select photo" : "Open photo"}
      >
        <img
          src={item.thumbUrl || item.url}
          alt={item.fileName || "Gallery photo"}
          loading="lazy"
          className={cn(
            "w-full h-full object-cover transition duration-500",
            selected ? "scale-95 opacity-80" : "group-hover:scale-105"
          )}
        />
      </button>

      {selectMode && (
        <div className="absolute top-2 left-2 pointer-events-none">
          {selected
            ? <CheckCircleIcon className="w-6 h-6 text-primary fill-black" />
            : <CircleIcon className="w-6 h-6 text-white/70" />}
        </div>
      )}

      {!selectMode && (
        <>
          <div className="absolute inset-x-0 top-0 p-2 flex items-start justify-between opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity bg-gradient-to-b from-black/70 to-transparent">
            <div className="flex gap-1 bg-black/70 backdrop-blur-md p-1 rounded-lg border border-white/20">
              <button
                onClick={(e) => { e.stopPropagation(); if (!isCover) onSetCover(); }}
                className={cn("p-1.5 rounded-md transition-colors", isCover ? "text-primary" : "text-white hover:bg-white/20")}
                title={isCover ? "Current cover" : "Use as cover"}
              >
                <StarIcon className={cn("w-3.5 h-3.5", isCover && "fill-primary")} />
              </button>
              <button
                onClick={(e) => { e.stopPropagation(); onDelete(); }}
                disabled={isProcessing}
                className="p-1.5 rounded-md text-white hover:bg-destructive/90 transition-colors"
                title="Delete photo"
              >
                {isProcessing ? <Loader2Icon className="w-3.5 h-3.5 animate-spin" /> : <Trash2Icon className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>
          <div className="absolute bottom-2 left-2 flex gap-1 pointer-events-none">
            {isCover && (
              <span className="bg-primary text-primary-foreground rounded-md px-1.5 py-1 text-[10px] font-bold flex items-center gap-1 shadow-lg">
                <CrownIcon className="w-3 h-3" /> Cover
              </span>
            )}
            {item.isFavorite && (
              <span className="bg-black/70 backdrop-blur-md rounded-md p-1 border border-white/20">
                <HeartIcon className="w-3 h-3 text-rose-400 fill-rose-400" />
              </span>
            )}
          </div>
        </>
      )}
    </div>
  );
}

/* ----------------------------------------------------------------------------
   CoverStudio: live preview, focal point, overlay, desktop/phone toggle
---------------------------------------------------------------------------- */

function CoverStudio({
  event, profile, onPickCover, onOpenDesigner, onSaveFraming,
}: {
  event: any; profile: any;
  onPickCover: () => void; onOpenDesigner: () => void;
  onSaveFraming: (v: { x: number; y: number; dim: number }) => Promise<void>;
}) {
  const [device, setDevice] = useState<'desktop' | 'phone'>('desktop');
  const [focus, setFocus] = useState({ x: 50, y: 50 });
  const [dim, setDim] = useState(35);
  const [saving, setSaving] = useState(false);
  const dragging = useRef(false);
  const frameRef = useRef<HTMLDivElement | null>(null);

  const savedX = event?.coverFocus?.x ?? 50;
  const savedY = event?.coverFocus?.y ?? 50;
  const savedDim = event?.coverDim ?? 35;

  useEffect(() => {
    setFocus({ x: savedX, y: savedY });
    setDim(savedDim);
  }, [savedX, savedY, savedDim, event?.coverKey]);

  const dirty = focus.x !== savedX || focus.y !== savedY || dim !== savedDim;

  const moveFocus = (e: React.PointerEvent) => {
    const el = frameRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const x = Math.min(100, Math.max(0, ((e.clientX - r.left) / r.width) * 100));
    const y = Math.min(100, Math.max(0, ((e.clientY - r.top) / r.height) * 100));
    setFocus({ x: Math.round(x), y: Math.round(y) });
  };

  const save = async () => {
    setSaving(true);
    try { await onSaveFraming({ x: focus.x, y: focus.y, dim }); }
    finally { setSaving(false); }
  };

  const hasCover = !!event?.coverImage;
  const studioName = event?.heroDesign?.photographerName || profile?.studioName || '';

  return (
    <Card className="bg-[#111] border border-white/10 rounded-3xl overflow-hidden shadow-2xl">
      <CardHeader className="border-b border-white/10 px-5 py-4 flex flex-row items-center justify-between bg-[#161616]">
        <div>
          <CardTitle className="text-base font-headline font-bold flex items-center gap-2 text-white">
            <PaletteIcon className="w-4 h-4 text-primary" /> Cover & design
          </CardTitle>
          <p className="text-xs text-muted-foreground mt-1">
            {hasCover ? "Client ko gallery khulte hi yehi nazar aayega." : "Pehle ek cover photo choose karein."}
          </p>
        </div>
        <div className="flex items-center gap-1 bg-black rounded-lg p-1 border border-white/10">
          <button
            onClick={() => setDevice('desktop')}
            className={cn("p-1.5 rounded-md transition-colors", device === 'desktop' ? "bg-white/15 text-white" : "text-muted-foreground hover:text-white")}
            aria-label="Desktop preview"
          ><MonitorIcon className="w-4 h-4" /></button>
          <button
            onClick={() => setDevice('phone')}
            className={cn("p-1.5 rounded-md transition-colors", device === 'phone' ? "bg-white/15 text-white" : "text-muted-foreground hover:text-white")}
            aria-label="Phone preview"
          ><SmartphoneIcon className="w-4 h-4" /></button>
        </div>
      </CardHeader>

      <CardContent className="p-5">
        <div className="grid grid-cols-1 xl:grid-cols-5 gap-5 items-start">
          {/* Preview */}
          <div className="xl:col-span-3 flex justify-center bg-black rounded-2xl border border-white/10 p-4">
            <div
              ref={frameRef}
              onPointerDown={(e) => {
                if (!hasCover) return;
                dragging.current = true;
                (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                moveFocus(e);
              }}
              onPointerMove={(e) => dragging.current && moveFocus(e)}
              onPointerUp={() => { dragging.current = false; }}
              className={cn(
                "relative overflow-hidden rounded-xl bg-[#0A0A0A] border border-white/10 select-none touch-none transition-all duration-500",
                hasCover && "cursor-crosshair",
                device === 'desktop' ? "w-full aspect-video" : "w-[210px] aspect-[9/16]"
              )}
            >
              {hasCover ? (
                <>
                  <img
                    src={event.coverImage}
                    alt="Cover preview"
                    draggable={false}
                    className="absolute inset-0 w-full h-full object-cover"
                    style={{ objectPosition: `${focus.x}% ${focus.y}%` }}
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black via-black/30 to-transparent" style={{ opacity: dim / 100 + 0.35 }} />
                  <div className="absolute inset-0 bg-black pointer-events-none" style={{ opacity: dim / 250 }} />

                  <div className={cn("absolute inset-x-0 bottom-0 text-white", device === 'desktop' ? "p-6 md:p-8" : "p-4")}>
                    {studioName && (
                      <p className={cn("text-white/70 mb-1.5", device === 'desktop' ? "text-xs" : "text-[10px]")}>{studioName}</p>
                    )}
                    <h3 className={cn("font-headline font-bold leading-tight", device === 'desktop' ? "text-3xl md:text-4xl" : "text-xl")}>
                      {coverTitleOf(event)}
                    </h3>
                    {event.date && (
                      <p className={cn("text-white/70 mt-1.5", device === 'desktop' ? "text-sm" : "text-[11px]")}>{event.date}</p>
                    )}
                  </div>

                  <div
                    className="absolute w-7 h-7 -ml-3.5 -mt-3.5 rounded-full border-2 border-white shadow-[0_0_0_2px_rgba(0,0,0,0.5)] pointer-events-none flex items-center justify-center"
                    style={{ left: `${focus.x}%`, top: `${focus.y}%` }}
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-white" />
                  </div>
                </>
              ) : (
                <button
                  onClick={onPickCover}
                  className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-muted-foreground hover:text-white transition-colors"
                >
                  <ImageIcon className="w-10 h-10 opacity-40" />
                  <span className="text-sm font-bold">Gallery se cover choose karein</span>
                </button>
              )}
            </div>
          </div>

          {/* Controls */}
          <div className="xl:col-span-2 space-y-5">
            <div className="space-y-2">
              <Button onClick={onPickCover} className="w-full h-11 rounded-xl font-bold bg-white text-black hover:bg-gray-200">
                <ImageIcon className="w-4 h-4 mr-2" /> {hasCover ? "Change cover photo" : "Choose cover photo"}
              </Button>
              <Button onClick={onOpenDesigner} variant="outline" className="w-full h-11 rounded-xl font-bold border-primary/40 text-primary hover:bg-primary/10">
                <WandIcon className="w-4 h-4 mr-2" /> Open full designer
                {profile?.planId === 'enterprise' && (
                  <Badge className="ml-2 bg-primary/20 text-primary border-primary/30 text-[9px]">PRO</Badge>
                )}
              </Button>
            </div>

            <div className={cn("space-y-4 rounded-2xl border border-white/10 bg-black p-4", !hasCover && "opacity-40 pointer-events-none")}>
              <div>
                <div className="flex items-center justify-between mb-1">
                  <Label className="text-xs font-bold text-white">Focus point</Label>
                  <span className="text-[11px] text-muted-foreground tabular-nums">{focus.x}% · {focus.y}%</span>
                </div>
                <p className="text-[11px] text-muted-foreground">Preview par click ya drag karein. Chehra kabhi crop nahi hoga.</p>
              </div>

              <div>
                <div className="flex items-center justify-between mb-2">
                  <Label className="text-xs font-bold text-white">Text readability</Label>
                  <span className="text-[11px] text-muted-foreground tabular-nums">{dim}%</span>
                </div>
                <input
                  type="range" min={0} max={80} value={dim}
                  onChange={(e) => setDim(Number(e.target.value))}
                  className="w-full accent-[hsl(var(--primary))]"
                  aria-label="Overlay darkness"
                />
              </div>

              <div className="flex gap-2">
                <Button
                  variant="ghost" size="sm" className="h-9 rounded-lg text-xs font-bold text-muted-foreground hover:text-white"
                  disabled={!dirty || saving}
                  onClick={() => { setFocus({ x: savedX, y: savedY }); setDim(savedDim); }}
                >Reset</Button>
                <Button size="sm" className="flex-1 h-9 rounded-lg text-xs font-bold" disabled={!dirty || saving} onClick={save}>
                  {saving ? <Loader2Icon className="w-3.5 h-3.5 animate-spin" /> : "Save framing"}
                </Button>
              </div>
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

/* ----------------------------------------------------------------------------
   Page
---------------------------------------------------------------------------- */

export default function EventManagementPage() {
  const params = useParams();
  const id = params?.id as string;
  const firestore = useFirestore();
  const { user, loading: authLoading } = useUser();
  const { toast } = useToast();
  const router = useRouter();

  const [origin, setOrigin] = useState('');
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [isDeleting, setIsDeleting] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [processingItems, setProcessingItems] = useState<Set<string>>(new Set());

  const [showAllAssets, setShowAllAssets] = useState(false);
  const [assetSearch, setAssetSearch] = useState('');
  const [assetFilter, setAssetFilter] = useState<'all' | 'favorites'>('all');
  const [displayLimit, setDisplayLimit] = useState(60);

  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [showBulkDelete, setShowBulkDelete] = useState(false);
  const [isBulkDeleting, setIsBulkDeleting] = useState(false);

  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [showCoverPicker, setShowCoverPicker] = useState(false);

  const [refreshedPhotos, setRefreshedPhotos] = useState<any[]>([]);
  const [refreshedCover, setRefreshedCover] = useState<string>('');

  const [isUploadingMusic, setIsUploadingMusic] = useState(false);
  const [musicUploadProgress, setMusicUploadProgress] = useState(0);
  const [isPlayingMusic, setIsPlayingMusic] = useState(false);
  const [currentMusicUrl, setCurrentMusicUrl] = useState<string>('');
  const audioPreviewRef = useRef<HTMLAudioElement | null>(null);
  const musicInputRef = useRef<HTMLInputElement | null>(null);

  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [activeModalTab, setActiveModalTab] = useState<'main' | 'favorites' | 'products' | 'reviews' | 'privacy'>('main');
  const [showHeroDesigner, setShowHeroDesigner] = useState(false);

  const [modalSettings, setModalSettings] = useState({
    title: '', slug: '', date: '', isPaid: false, isLocked: false,
    enableFavorites: true, favoritesLimit: 50, enableProducts: false,
    digitalDownloadPrice: 0, enableReviews: true, autoApproveReviews: false,
    isPasswordProtected: false, password: '', eventFormat: 'wedding',
    groomName: '', brideName: '', celebrantName: '',
    enableFaceSearch: true,
  });

  const [settings, setSettings] = useState({
    photographerNote: '', albumStatus: 'New Selection',
    isPublic: true, isPaid: false, isLocked: false,
  });

  useEffect(() => {
    if (typeof window !== 'undefined') setOrigin(window.location.origin);
  }, []);

  useEffect(() => {
    if (!authLoading && !user) router.push('/login');
  }, [user, authLoading, router]);

  const eventRef = useMemo(() => {
    if (!firestore || !id) return null;
    return doc(firestore, 'galleries', id);
  }, [firestore, id]);

  const { data: eventRaw, loading: dataLoading, error } = useDoc(eventRef);

  const profileRef = useMemo(() => {
    if (!firestore || !eventRaw?.userId) return null;
    return doc(firestore, 'publicProfiles', eventRaw.userId);
  }, [firestore, eventRaw?.userId]);

  const { data: profile } = useDoc(profileRef);

  const photosQuery = useMemo(() => {
    if (!firestore || !id) return null;
    return query(collection(firestore, 'galleries', id, 'photos'), orderBy('order', 'asc'));
  }, [firestore, id]);

  const { data: subcollectionPhotos } = useCollection(photosQuery);

  /* ---- Signed URL refresh (photos) ---- */
  useEffect(() => {
    let cancelled = false;
    async function refreshUrls() {
      if (!subcollectionPhotos || subcollectionPhotos.length === 0) {
        setRefreshedPhotos([]);
        return;
      }
      const keys: string[] = [];
      subcollectionPhotos.forEach((p: any) => {
        if (p.storageKey) keys.push(p.storageKey);
        if (p.thumbKey) keys.push(p.thumbKey);
      });

      const urlMap: Record<string, string> = {};
      const BATCH_SIZE = 200;
      const batches: string[][] = [];
      for (let i = 0; i < keys.length; i += BATCH_SIZE) batches.push(keys.slice(i, i + BATCH_SIZE));

      // Batches parallel chalate hain, pehle sequential the (bohat slow).
      await Promise.all(batches.map(async (batch) => {
        try {
          const result = await refreshPhotoUrls(batch);
          if (result.success) Object.assign(urlMap, result.urls);
        } catch (err) {
          console.error('[REFRESH_MANAGE] Batch failed:', err);
        }
      }));

      if (cancelled) return;
      setRefreshedPhotos(subcollectionPhotos.map((p: any) => ({
        ...p,
        url: urlMap[p.storageKey] || p.url,
        masterUrl: urlMap[p.storageKey] || p.masterUrl,
        thumbUrl: p.thumbKey ? (urlMap[p.thumbKey] || p.thumbUrl) : (urlMap[p.storageKey] || p.url),
      })));
    }
    refreshUrls();
    return () => { cancelled = true; };
  }, [subcollectionPhotos]);

  /* ---- Signed URL refresh (cover) ---- */
  useEffect(() => {
    let cancelled = false;
    async function refreshCover() {
      if (!eventRaw?.coverImage) { setRefreshedCover(''); return; }
      const key = eventRaw.coverKey || keyFromUrl(eventRaw.coverImage);
      if (!key) { setRefreshedCover(eventRaw.coverImage); return; }
      try {
        const result = await refreshPhotoUrls([key]);
        if (cancelled) return;
        setRefreshedCover(result.success && result.urls[key] ? result.urls[key] : eventRaw.coverImage);
      } catch (err) {
        console.error('[REFRESH_COVER] Failed:', err);
        if (!cancelled) setRefreshedCover(eventRaw.coverImage);
      }
    }
    refreshCover();
    return () => { cancelled = true; };
  }, [eventRaw?.coverImage, eventRaw?.coverKey]);

  const event: any = useMemo(() => {
    if (!eventRaw) return null;
    const eventData = eventRaw as any;
    const photos: any[] = refreshedPhotos.length > 0 ? refreshedPhotos : (eventData.items || []);
    return { ...eventData, items: photos, coverImage: refreshedCover || eventData.coverImage };
  }, [eventRaw, refreshedPhotos, refreshedCover]);

  /* ---- Form sync: sirf asal document badalne par, photo refresh par nahi.
         (Pehle note likhte waqt URL refresh se text reset ho sakta tha.) ---- */
  useEffect(() => {
    if (!eventRaw) return;
    const e = eventRaw as any;
    setSettings({
      photographerNote: e.photographerNote || '',
      albumStatus: e.albumStatus || 'New Selection',
      isPublic: e.isPublic === undefined ? true : !!e.isPublic,
      isPaid: !!e.isPaid,
      isLocked: !!e.isLocked,
    });
    setCurrentMusicUrl(e.musicUrl || '');
    setModalSettings({
      title: e.title || '', slug: e.slug || e.id || '', date: e.date || '',
      isPaid: !!e.isPaid, isLocked: !!e.isLocked,
      enableFavorites: e.enableFavorites ?? true, favoritesLimit: e.favoritesLimit ?? 50,
      enableProducts: e.enableProducts ?? false, digitalDownloadPrice: e.digitalDownloadPrice ?? 0,
      enableReviews: e.enableReviews ?? true, autoApproveReviews: e.autoApproveReviews ?? false,
      isPasswordProtected: e.isPasswordProtected ?? false, password: '',
      eventFormat: e.eventFormat || 'wedding',
      groomName: e.groomName || '', brideName: e.brideName || '', celebrantName: e.celebrantName || '',
      enableFaceSearch: e.enableFaceSearch ?? true,
    });
  }, [eventRaw]);

  useEffect(() => {
    return () => {
      if (audioPreviewRef.current) { audioPreviewRef.current.pause(); audioPreviewRef.current = null; }
    };
  }, []);

  // Music URL badle to purana audio object dobara na chale
  useEffect(() => {
    if (audioPreviewRef.current) {
      audioPreviewRef.current.pause();
      audioPreviewRef.current = null;
      setIsPlayingMusic(false);
    }
  }, [currentMusicUrl]);

  /* ---- Derived ---- */
  const filteredAssets = useMemo(() => {
    if (!event?.items) return [];
    const search = assetSearch.toLowerCase().trim();
    return event.items.filter((item: any) => {
      if (assetFilter === 'favorites' && !item.isFavorite) return false;
      if (search && !item.fileName?.toLowerCase().includes(search)) return false;
      return true;
    });
  }, [event?.items, assetSearch, assetFilter]);

  // Lightbox ke liye poori list (search ke saath nahi, jo grid mein dikh raha hai wahi)
  const lightboxList: any[] = showAllAssets ? filteredAssets : (event?.items?.slice(0, PREVIEW_COUNT) || []);

  useEffect(() => {
    if (lightboxIndex === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') setLightboxIndex((i) => (i === null ? i : Math.min(i + 1, lightboxList.length - 1)));
      if (e.key === 'ArrowLeft') setLightboxIndex((i) => (i === null ? i : Math.max(i - 1, 0)));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightboxIndex, lightboxList.length]);

  /* ---- Actions ---- */
  const handleSaveHeroDesign = async (newSettings: any) => {
    if (!eventRef) return;
    try {
      await updateDoc(eventRef, {
        heroDesign: {
          ...newSettings,
          photographerName: profile?.studioName || 'Professional Studio',
          studioLogo: profile?.studioLogo || '',
        },
        updatedAt: nowIso(),
      });
      toast({ title: "Design saved" });
      setShowHeroDesigner(false);
    } catch (err: any) {
      toast({ variant: "destructive", title: "Save failed", description: err.message });
    }
  };

  const handleSaveFraming = useCallback(async ({ x, y, dim }: { x: number; y: number; dim: number }) => {
    if (!eventRef) return;
    try {
      await updateDoc(eventRef, { coverFocus: { x, y }, coverDim: dim, updatedAt: nowIso() });
      toast({ title: "Cover framing saved" });
    } catch (err: any) {
      toast({ variant: "destructive", title: "Save failed", description: err.message });
    }
  }, [eventRef, toast]);

  const handleSaveModalSettings = async () => {
    if (!eventRef) return;
    try {
      const updateData: any = {
        title: modalSettings.title, slug: modalSettings.slug.trim(), date: modalSettings.date,
        isPaid: modalSettings.isPaid, isLocked: modalSettings.isLocked,
        enableFavorites: modalSettings.enableFavorites,
        favoritesLimit: Number(modalSettings.favoritesLimit),
        enableProducts: modalSettings.enableProducts,
        digitalDownloadPrice: Number(modalSettings.digitalDownloadPrice),
        enableReviews: modalSettings.enableReviews,
        autoApproveReviews: modalSettings.autoApproveReviews,
        isPasswordProtected: modalSettings.isPasswordProtected,
        eventFormat: modalSettings.eventFormat,
        groomName: modalSettings.groomName, brideName: modalSettings.brideName,
        celebrantName: modalSettings.celebrantName,
        enableFaceSearch: modalSettings.enableFaceSearch,
        updatedAt: nowIso(),
      };

      if (modalSettings.isPasswordProtected && modalSettings.password) {
        const data = new TextEncoder().encode(modalSettings.password);
        const hashBuffer = await crypto.subtle.digest('SHA-256', data);
        updateData.hashedPassword = Array.from(new Uint8Array(hashBuffer))
          .map((b) => b.toString(16).padStart(2, '0')).join('');
      } else if (!modalSettings.isPasswordProtected) {
        updateData.hashedPassword = '';
      }

      await updateDoc(eventRef, updateData);
      toast({ title: "Settings saved" });
      setShowSettingsModal(false);
    } catch (err: any) {
      toast({ variant: "destructive", title: "Save failed", description: err.message });
    }
  };

  const handleUpdateNote = useCallback(async () => {
    if (!eventRef) return;
    try {
      await updateDoc(eventRef, { photographerNote: settings.photographerNote, updatedAt: nowIso() });
      toast({ title: "Note saved" });
    } catch {
      toast({ variant: "destructive", title: "Couldn't save note" });
    }
  }, [eventRef, settings.photographerNote, toast]);

  const handleSetCover = useCallback(async (item: any) => {
    if (!eventRef || !item?.url) return;
    try {
      const coverKey = item.storageKey || keyFromUrl(item.url);
      await updateDoc(eventRef, {
        coverImage: item.url, coverKey,
        coverFocus: { x: 50, y: 50 }, // naye cover par focus reset
        updatedAt: nowIso(),
      });
      setRefreshedCover(item.url);
      toast({ title: "Cover updated" });
    } catch {
      toast({ variant: "destructive", title: "Couldn't update cover" });
    }
  }, [eventRef, toast]);

  const handleDeletePhoto = useCallback(async (item: any) => {
    if (!eventRef || !event || !id || processingItems.has(item.id)) return;
    setProcessingItems((prev) => new Set(prev).add(item.id));
    try {
      await deleteDoc(doc(firestore, 'galleries', id, 'photos', item.id));
      const currentCount = event.photoCount || event.items?.length || 0;
      const patch: any = { photoCount: Math.max(currentCount - 1, 0), updatedAt: nowIso() };
      if (isCoverOf(event, item)) { patch.coverImage = ''; patch.coverKey = ''; setRefreshedCover(''); }
      await updateDoc(eventRef, patch);

      const keys = [item.storageKey, item.thumbKey, item.originalKey].filter(Boolean);
      if (keys.length > 0) void deleteGalleryFiles(keys).catch((e) => console.error('[PHOTO_DELETE] R2:', e));
      toast({ title: "Photo removed" });
    } catch (err) {
      console.error('[PHOTO_DELETE] Error:', err);
      toast({ variant: "destructive", title: "Couldn't remove photo" });
    } finally {
      setProcessingItems((prev) => { const n = new Set(prev); n.delete(item.id); return n; });
    }
  }, [firestore, eventRef, event, id, processingItems, toast]);

  const toggleSelect = useCallback((photoId: string) => {
    setSelectedIds((prev) => {
      const n = new Set(prev);
      n.has(photoId) ? n.delete(photoId) : n.add(photoId);
      return n;
    });
  }, []);

  const exitSelectMode = useCallback(() => { setSelectMode(false); setSelectedIds(new Set()); }, []);

  const handleBulkDelete = useCallback(async () => {
    if (!eventRef || !event || selectedIds.size === 0) return;
    setIsBulkDeleting(true);
    try {
      const items = (event.items as any[]).filter((i) => selectedIds.has(i.id));
      for (let i = 0; i < items.length; i += 400) {
        const batch = writeBatch(firestore);
        items.slice(i, i + 400).forEach((it) => batch.delete(doc(firestore, 'galleries', id, 'photos', it.id)));
        await batch.commit();
      }
      const currentCount = event.photoCount || event.items?.length || 0;
      const patch: any = { photoCount: Math.max(currentCount - items.length, 0), updatedAt: nowIso() };
      if (items.some((it) => isCoverOf(event, it))) { patch.coverImage = ''; patch.coverKey = ''; setRefreshedCover(''); }
      await updateDoc(eventRef, patch);

      const keys = items.flatMap((it) => [it.storageKey, it.thumbKey, it.originalKey]).filter(Boolean);
      if (keys.length > 0) void deleteGalleryFiles(keys).catch((e) => console.error('[BULK_DELETE] R2:', e));

      toast({ title: `${items.length} photos removed` });
      setShowBulkDelete(false);
      exitSelectMode();
    } catch (err) {
      console.error('[BULK_DELETE]', err);
      toast({ variant: "destructive", title: "Couldn't remove photos" });
    } finally {
      setIsBulkDeleting(false);
    }
  }, [eventRef, event, selectedIds, firestore, id, toast, exitSelectMode]);

  const handleMusicUpload = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !eventRef || !user || !id) return;

    if (!file.type.startsWith('audio/')) {
      toast({ variant: "destructive", title: "Audio files only" });
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      toast({ variant: "destructive", title: "File too large", description: "Music must be under 20MB." });
      return;
    }

    setIsUploadingMusic(true);
    setMusicUploadProgress(0);

    try {
      const { success, uploadUrl, key, error } = await requestUploadUrl({
        userId: user.uid, galleryId: id, fileName: `music-${file.name}`,
        contentType: file.type, fileSize: file.size,
      });
      if (!success || !uploadUrl) throw new Error(error || "Failed to authorize upload.");

      await new Promise<void>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.upload.addEventListener('progress', (ev) => {
          if (ev.lengthComputable) setMusicUploadProgress(Math.round((ev.loaded / ev.total) * 100));
        });
        xhr.addEventListener('load', () => {
          xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`Upload failed: ${xhr.status}`));
        });
        xhr.addEventListener('error', () => reject(new Error("Network error")));
        xhr.open('PUT', uploadUrl);
        xhr.setRequestHeader('Content-Type', file.type);
        xhr.send(file);
      });

      const urlResult = await getMusicSignedUrl(key!);
      if (!urlResult.success || !urlResult.url) throw new Error(urlResult.error || "Failed URL");

      // Purani track storage se hata do (pehle orphan reh jati thi)
      const oldKey = (event as any)?.musicStorageKey;
      await updateDoc(eventRef, { musicUrl: urlResult.url, musicStorageKey: key, updatedAt: nowIso() });
      if (oldKey && oldKey !== key) void deleteGalleryFiles([oldKey]).catch(() => {});

      setCurrentMusicUrl(urlResult.url);
      toast({ title: "Music added" });
    } catch (err: any) {
      toast({ variant: "destructive", title: "Upload failed", description: err.message });
    } finally {
      setIsUploadingMusic(false);
      setMusicUploadProgress(0);
      if (musicInputRef.current) musicInputRef.current.value = '';
    }
  }, [eventRef, user, id, event, toast]);

  const handleRemoveMusic = useCallback(async () => {
    if (!eventRef || !event) return;
    try {
      const oldKey = event.musicStorageKey;
      await updateDoc(eventRef, { musicUrl: '', musicStorageKey: '', updatedAt: nowIso() });
      setCurrentMusicUrl('');
      if (oldKey) void deleteGalleryFiles([oldKey]).catch(() => {});
      toast({ title: "Music removed" });
    } catch {
      toast({ variant: "destructive", title: "Couldn't remove music" });
    }
  }, [eventRef, event, toast]);

  const toggleMusicPreview = useCallback(() => {
    if (!currentMusicUrl) return;
    if (isPlayingMusic) {
      audioPreviewRef.current?.pause();
      setIsPlayingMusic(false);
      return;
    }
    if (!audioPreviewRef.current) {
      audioPreviewRef.current = new Audio(currentMusicUrl);
      audioPreviewRef.current.volume = 0.5;
      audioPreviewRef.current.onended = () => setIsPlayingMusic(false);
    }
    audioPreviewRef.current.play().catch(() => toast({ variant: "destructive", title: "Couldn't play track" }));
    setIsPlayingMusic(true);
  }, [currentMusicUrl, isPlayingMusic, toast]);

  const confirmDelete = useCallback(async () => {
    if (!eventRef || !event || deleteConfirmText !== 'DELETE' || isDeleting) return;
    setShowDeleteDialog(false);
    setIsDeleting(true);
    if (typeof document !== 'undefined') document.body.style.pointerEvents = '';

    const storageKeys: string[] = [];
    (event.items || []).forEach((item: any) => {
      if (item?.storageKey) storageKeys.push(item.storageKey);
      if (item?.thumbKey) storageKeys.push(item.thumbKey);
      if (item?.originalKey) storageKeys.push(item.originalKey);
    });
    if (event.musicStorageKey) storageKeys.push(event.musicStorageKey);

    try {
      const snap = await getDocs(collection(firestore, 'galleries', id, 'photos'));
      for (let i = 0; i < snap.docs.length; i += 400) {
        const batch = writeBatch(firestore);
        snap.docs.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
        await batch.commit();
      }
      await deleteDoc(eventRef);
      toast({ title: "Gallery deleted" });
      router.replace('/dashboard');
      if (storageKeys.length > 0) void deleteGalleryFiles(storageKeys).catch(() => {});
    } catch {
      toast({ variant: "destructive", title: "Couldn't delete gallery" });
      setIsDeleting(false);
    }
  }, [eventRef, event, deleteConfirmText, router, toast, isDeleting, firestore, id]);

  const updateToggle = useCallback(async (field: string, value: any) => {
    if (!eventRef) return;
    try {
      await updateDoc(eventRef, { [field]: value, updatedAt: nowIso() });
      toast({ title: field === 'isPublic' ? (value ? "Gallery is now public" : "Gallery is now private") : "Updated" });
    } catch (err: any) {
      toast({ variant: 'destructive', title: 'Update failed', description: err.message });
      setSettings((prev: any) => ({ ...prev, [field]: !value }));
    }
  }, [eventRef, toast]);

  const handleCopy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedLink(true);
      toast({ title: "Link copied" });
      setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      toast({ variant: "destructive", title: "Couldn't copy link" });
    }
  };

  /* ---- Early returns ---- */
  if (authLoading || dataLoading) return <HafashLoader text="Loading Workspace..." />;

  if (error || !event) return (
    <div className="text-center py-40 bg-[#161616] border border-white/10 rounded-3xl m-6">
      <ImageIcon className="w-16 h-16 text-muted-foreground mx-auto mb-6 opacity-20" />
      <h2 className="text-2xl font-headline font-bold text-white">Event not found</h2>
      <Button className="mt-8 rounded-xl h-12 px-8 bg-primary text-primary-foreground font-bold" onClick={() => router.push('/dashboard')}>
        Back to dashboard
      </Button>
    </div>
  );

  /* ---- Values for render ---- */
  const isOwner = user?.email ? OWNER_EMAILS.includes(user.email.toLowerCase().trim()) : false;
  const slug = event.slug || event.id;
  const photographerSubdomain = profile?.subdomain;
  const galleryUrl = isOwner
    ? `https://hafash.pk/gallery/${slug}`
    : photographerSubdomain
      ? `https://${photographerSubdomain}.hafash.pk/gallery/${slug}`
      : `${origin}/gallery/${slug}`;

  const items: any[] = event.items || [];
  const totalItems = items.length;
  const favoritesCount = items.filter((i: any) => i.isFavorite).length;
  const viewCount = event.viewCount || 0;
  const favRate = totalItems > 0 ? Math.round((favoritesCount / totalItems) * 100) : 0;

  const checklist = [
    { label: "Upload photos", done: totalItems > 0 },
    { label: "Choose a cover", done: !!event.coverImage },
    { label: "Design the cover", done: !!event.heroDesign },
    { label: "Write a welcome note", done: !!settings.photographerNote.trim() },
    { label: "Add background music", done: !!currentMusicUrl },
    { label: "Make it public", done: settings.isPublic },
  ];
  const doneCount = checklist.filter((c) => c.done).length;
  const progress = Math.round((doneCount / checklist.length) * 100);

  const renderTile = (item: any, aspect: string, index: number) => (
    <PhotoTile
      key={item.id}
      item={item}
      aspect={aspect}
      isCover={isCoverOf(event, item)}
      isProcessing={processingItems.has(item.id)}
      selectMode={selectMode}
      selected={selectedIds.has(item.id)}
      onOpen={() => setLightboxIndex(index)}
      onSetCover={() => handleSetCover(item)}
      onDelete={() => handleDeletePhoto(item)}
      onToggleSelect={() => toggleSelect(item.id)}
    />
  );

  const lightboxItem = lightboxIndex !== null ? lightboxList[lightboxIndex] : null;

  return (
    <div className="w-full min-h-screen bg-black space-y-6 pb-24 animate-in fade-in duration-500 absolute top-0 left-0 z-50">

      {/* ================= Header ================= */}
      <div className="w-full border-b border-white/10 px-6 py-6 bg-black">
        <div className="max-w-[1800px] mx-auto flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
          <div className="flex items-center gap-3">
            <Button variant="ghost" size="icon" aria-label="Back to dashboard" className="rounded-full h-9 w-9 bg-[#111] hover:bg-[#222] shrink-0 text-white" onClick={() => router.push('/dashboard')}>
              <ArrowLeftIcon className="w-4 h-4" />
            </Button>
            <div>
              <div className="flex items-center gap-2 mb-1 flex-wrap">
                {event.category && <span className="text-xs text-primary font-bold">{event.category}</span>}
                {event.date && (
                  <span className="text-xs text-muted-foreground flex items-center gap-1">
                    <CalendarIcon className="w-3 h-3" /> {event.date}
                  </span>
                )}
                <Badge className={cn("text-[10px] border", settings.isPublic ? "bg-emerald-500/15 text-emerald-400 border-emerald-500/30" : "bg-white/5 text-muted-foreground border-white/10")}>
                  {settings.isPublic ? "Public" : "Private"}
                </Badge>
              </div>
              <h1 className="text-2xl md:text-3xl font-headline font-bold text-white leading-none">{event.title}</h1>
              {event.clientName && (
                <p className="text-xs text-muted-foreground flex items-center gap-1.5 mt-1.5">
                  <UserIcon className="w-3 h-3" /> {event.clientName}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 w-full md:w-auto">
            <Link href={`/gallery/${slug}`} target="_blank" className="flex-1 md:flex-none">
              <Button size="sm" className="w-full md:w-auto rounded-xl h-9 bg-white text-black hover:bg-gray-200 font-bold gap-1.5 text-xs">
                <EyeIcon className="w-3.5 h-3.5" /> Preview
              </Button>
            </Link>
            <Button
              size="sm" variant="outline"
              className="flex-1 md:flex-none rounded-xl h-9 border-white/10 font-bold gap-1.5 bg-[#111] hover:bg-[#222] text-white text-xs"
              onClick={() => handleCopy(galleryUrl)}
            >
              {copiedLink ? <CheckIcon className="w-3.5 h-3.5 text-green-500" /> : <CopyIcon className="w-3.5 h-3.5" />}
              {copiedLink ? "Copied" : "Copy link"}
            </Button>
          </div>
        </div>
      </div>

      <div className="max-w-[1800px] mx-auto px-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start mt-6">

        {/* ================= Main column ================= */}
        <div className="lg:col-span-9 space-y-6 w-full">

          <CoverStudio
            event={event}
            profile={profile}
            onPickCover={() => setShowCoverPicker(true)}
            onOpenDesigner={() => setShowHeroDesigner(true)}
            onSaveFraming={handleSaveFraming}
          />

          {/* ---- Photos ---- */}
          <Card className="bg-[#111] border border-white/10 rounded-3xl overflow-hidden shadow-2xl">
            <CardHeader className="border-b border-white/10 px-5 py-4 flex flex-row items-center justify-between bg-[#161616]">
              <CardTitle className="text-base font-headline font-bold flex items-center gap-2 text-white">
                <ImageIcon className="w-4 h-4 text-primary" /> Photos
                <span className="text-muted-foreground text-xs font-sans font-normal ml-1">
                  {totalItems}{favoritesCount > 0 && ` · ${favoritesCount} favorited`}
                </span>
              </CardTitle>
              <div className="flex items-center gap-2">
                {totalItems > 0 && (
                  <Button
                    size="sm" variant="ghost"
                    className={cn("rounded-lg font-bold gap-1.5 h-8 text-xs", selectMode ? "bg-white/10 text-white" : "text-muted-foreground hover:text-white")}
                    onClick={() => (selectMode ? exitSelectMode() : setSelectMode(true))}
                  >
                    <CheckSquareIcon className="w-3.5 h-3.5" /> {selectMode ? "Done" : "Select"}
                  </Button>
                )}
                <Link href={`/events/${id}/upload`}>
                  <Button size="sm" className="rounded-lg bg-primary/20 text-primary hover:bg-primary/30 font-bold gap-1.5 h-8 text-xs">
                    <UploadIcon className="w-3.5 h-3.5" /> Upload
                  </Button>
                </Link>
              </div>
            </CardHeader>

            {selectMode && (
              <div className="px-5 py-3 border-b border-white/10 bg-primary/10 flex items-center justify-between gap-3">
                <p className="text-sm text-white font-bold">{selectedIds.size} selected</p>
                <div className="flex items-center gap-2">
                  <Button
                    size="sm" variant="ghost" className="h-8 text-xs font-bold text-white hover:bg-white/10"
                    onClick={() => setSelectedIds(new Set(items.map((i) => i.id)))}
                  >Select all</Button>
                  <Button
                    size="sm" variant="destructive" className="h-8 text-xs font-bold"
                    disabled={selectedIds.size === 0}
                    onClick={() => setShowBulkDelete(true)}
                  >
                    <Trash2Icon className="w-3.5 h-3.5 mr-1.5" /> Delete
                  </Button>
                </div>
              </div>
            )}

            <CardContent className="p-5">
              {totalItems === 0 ? (
                <div className="text-center py-20 border-2 border-dashed border-white/10 rounded-2xl bg-black flex flex-col items-center justify-center gap-4">
                  <LayoutGridIcon className="w-12 h-12 text-muted-foreground opacity-20" />
                  <div>
                    <p className="text-white font-bold">Is gallery mein abhi koi photo nahi</p>
                    <p className="text-muted-foreground text-sm mt-1">Pehli photos upload karke cover aur design shuru karein.</p>
                  </div>
                  <Link href={`/events/${id}/upload`}>
                    <Button className="rounded-xl h-10 px-6 font-bold"><UploadIcon className="w-4 h-4 mr-2" /> Upload photos</Button>
                  </Link>
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3">
                  {items.slice(0, PREVIEW_COUNT).map((item, i) => renderTile(item, "aspect-[4/5]", i))}
                  {totalItems > PREVIEW_COUNT && (
                    <button
                      onClick={() => setShowAllAssets(true)}
                      className="aspect-[4/5] rounded-xl border-2 border-dashed border-primary/40 flex flex-col items-center justify-center bg-[#161616] hover:border-primary hover:bg-[#222] transition-all group"
                    >
                      <span className="text-3xl font-headline font-bold text-primary">+{totalItems - PREVIEW_COUNT}</span>
                      <span className="text-xs font-bold text-primary mt-1 group-hover:scale-105 transition-transform">View all</span>
                    </button>
                  )}
                </div>
              )}
            </CardContent>
          </Card>

          {/* ---- Note + Music ---- */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <Card className="bg-[#111] border border-white/10 rounded-3xl overflow-hidden shadow-2xl flex flex-col">
              <CardHeader className="border-b border-white/10 px-5 py-4 bg-[#161616]">
                <CardTitle className="text-sm font-headline font-bold flex items-center gap-2 text-white">
                  <FileTextIcon className="w-4 h-4 text-primary" /> Welcome note
                </CardTitle>
              </CardHeader>
              <CardContent className="p-5 flex-1 flex flex-col gap-3">
                <Textarea
                  placeholder="Client ke liye ek chhota sa message likhein..."
                  className="flex-1 min-h-[110px] rounded-xl bg-black border-white/10 p-3 text-sm focus:border-primary/50 text-white/90 resize-none"
                  value={settings.photographerNote}
                  maxLength={500}
                  onChange={(e) => setSettings({ ...settings, photographerNote: e.target.value })}
                />
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-muted-foreground tabular-nums">{settings.photographerNote.length}/500</span>
                  <Button size="sm" className="rounded-lg px-6 h-8 text-xs font-bold" onClick={handleUpdateNote}>Save note</Button>
                </div>
              </CardContent>
            </Card>

            <Card className="bg-[#111] border border-white/10 rounded-3xl overflow-hidden shadow-2xl flex flex-col">
              <CardHeader className="border-b border-white/10 px-5 py-4 bg-[#161616]">
                <CardTitle className="text-sm font-headline font-bold flex items-center gap-2 text-white">
                  <MusicIcon className="w-4 h-4 text-primary" /> Background music
                </CardTitle>
              </CardHeader>
              <CardContent className="p-5 flex-1 flex flex-col justify-center">
                <input ref={musicInputRef} type="file" accept="audio/*" className="hidden" onChange={handleMusicUpload} disabled={isUploadingMusic} />

                {!currentMusicUrl ? (
                  <button
                    type="button"
                    onClick={() => !isUploadingMusic && musicInputRef.current?.click()}
                    className={cn(
                      "w-full min-h-[120px] border-2 border-dashed rounded-xl flex flex-col items-center justify-center transition-all group",
                      isUploadingMusic ? "border-primary/50 bg-primary/10" : "border-white/10 bg-black hover:border-primary/50 hover:bg-[#1A1A1A]"
                    )}
                  >
                    {isUploadingMusic
                      ? <Loader2Icon className="w-5 h-5 text-primary animate-spin mb-2" />
                      : <UploadIcon className="w-5 h-5 text-muted-foreground group-hover:text-primary mb-2" />}
                    <p className="text-xs font-bold text-white">
                      {isUploadingMusic ? `Uploading ${musicUploadProgress}%` : "Upload a track"}
                    </p>
                    {!isUploadingMusic && <p className="text-[11px] text-muted-foreground mt-0.5">MP3 ya M4A, 20MB tak</p>}
                    {isUploadingMusic && (
                      <div className="w-32 h-1 bg-white/10 rounded-full mt-3 overflow-hidden">
                        <div className="h-full bg-primary transition-all" style={{ width: `${musicUploadProgress}%` }} />
                      </div>
                    )}
                  </button>
                ) : (
                  <div className="flex items-center justify-between bg-black rounded-xl p-3 border border-white/10">
                    <div className="flex items-center gap-3">
                      <Button
                        size="icon" aria-label={isPlayingMusic ? "Pause" : "Play"}
                        className="h-9 w-9 rounded-full bg-primary text-primary-foreground hover:bg-primary/90 shrink-0"
                        onClick={toggleMusicPreview}
                      >
                        {isPlayingMusic ? <PauseIcon className="w-4 h-4" /> : <PlayIcon className="w-4 h-4 ml-0.5" />}
                      </Button>
                      <div>
                        <p className="text-xs font-bold text-white">Background track</p>
                        <p className="text-[11px] text-primary">{isPlayingMusic ? "Playing" : "Ready"}</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1">
                      <Button variant="ghost" size="sm" className="h-8 text-xs font-bold text-muted-foreground hover:text-white" onClick={() => musicInputRef.current?.click()}>
                        Replace
                      </Button>
                      <Button variant="ghost" size="icon" aria-label="Remove music" className="h-8 w-8 rounded-lg text-destructive hover:bg-destructive/10" onClick={handleRemoveMusic}>
                        <Trash2Icon className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </div>

        {/* ================= Sidebar ================= */}
        <div className="lg:col-span-3 space-y-4 w-full lg:sticky lg:top-6">

          {/* Readiness */}
          <Card className="bg-[#111] border border-white/10 rounded-3xl overflow-hidden shadow-2xl">
            <CardHeader className="p-4 border-b border-white/10 bg-[#161616]">
              <div className="flex items-center justify-between">
                <CardTitle className="text-sm font-bold text-white">
                  {progress === 100 ? "Ready to share" : "Almost ready"}
                </CardTitle>
                <span className="text-xs font-bold text-primary tabular-nums">{doneCount}/{checklist.length}</span>
              </div>
              <div className="h-1.5 bg-white/10 rounded-full overflow-hidden mt-3">
                <div className="h-full bg-primary rounded-full transition-all duration-700" style={{ width: `${progress}%` }} />
              </div>
            </CardHeader>
            <CardContent className="p-4 space-y-2">
              {checklist.map((c) => (
                <div key={c.label} className="flex items-center gap-2.5 text-xs">
                  {c.done
                    ? <CheckCircleIcon className="w-4 h-4 text-primary shrink-0" />
                    : <CircleIcon className="w-4 h-4 text-white/20 shrink-0" />}
                  <span className={c.done ? "text-muted-foreground line-through decoration-white/20" : "text-white font-medium"}>{c.label}</span>
                </div>
              ))}
            </CardContent>
          </Card>

          {/* Share */}
          <Card className="bg-[#111] border border-white/10 rounded-3xl overflow-hidden shadow-2xl">
            <CardContent className="p-4 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <GlobeIcon className="w-4 h-4 text-primary" />
                  <div>
                    <p className="text-sm font-bold text-white">Public access</p>
                    <p className="text-[11px] text-muted-foreground">{settings.isPublic ? "Link wale dekh sakte hain" : "Sirf aap dekh sakte hain"}</p>
                  </div>
                </div>
                <Switch
                  checked={settings.isPublic}
                  onCheckedChange={(val) => {
                    setSettings((prev) => ({ ...prev, isPublic: val }));
                    updateToggle('isPublic', val);
                  }}
                />
              </div>

              <button
                onClick={() => handleCopy(galleryUrl)}
                className="w-full flex items-center gap-2 bg-black border border-white/10 hover:border-primary/50 rounded-xl px-3 py-2.5 text-left transition-colors"
                title="Copy link"
              >
                <span className="flex-1 truncate text-[11px] text-muted-foreground">{galleryUrl.replace(/^https?:\/\//, '')}</span>
                {copiedLink ? <CheckIcon className="w-3.5 h-3.5 text-green-500 shrink-0" /> : <CopyIcon className="w-3.5 h-3.5 text-white shrink-0" />}
              </button>
            </CardContent>
          </Card>

          {/* Settings */}
          <Card className="bg-[#111] border border-white/10 rounded-3xl overflow-hidden shadow-2xl">
            <CardContent className="p-2">
              <Button
                variant="ghost"
                className="w-full justify-start h-11 px-4 text-sm font-bold text-white hover:bg-[#222]"
                onClick={() => setShowSettingsModal(true)}
              >
                <SettingsIcon className="w-4 h-4 mr-3 text-primary" /> Gallery settings
              </Button>
            </CardContent>
          </Card>

          {/* Analytics */}
          <Card className="bg-[#111] border border-white/10 rounded-3xl overflow-hidden shadow-2xl">
            <CardHeader className="p-4 border-b border-white/10 bg-[#161616]">
              <CardTitle className="text-sm font-bold text-white flex items-center gap-2">
                <Zap className="w-3.5 h-3.5 text-primary" /> Activity
              </CardTitle>
            </CardHeader>
            <CardContent className="p-4 space-y-3">
              <div className="grid grid-cols-2 gap-2">
                {[
                  { label: "Views", value: viewCount, accent: false },
                  { label: "Visitors", value: event.uniqueVisitors || 0, accent: false },
                  { label: "Favorites", value: favoritesCount, accent: true },
                  { label: "Downloads", value: event.downloadCount || 0, accent: false },
                ].map((s) => (
                  <div key={s.label} className="bg-black p-3 rounded-xl border border-white/5 text-center">
                    <p className="text-[11px] text-muted-foreground mb-1">{s.label}</p>
                    <p className={cn("text-lg font-headline font-bold tabular-nums", s.accent ? "text-primary" : "text-white")}>{s.value}</p>
                  </div>
                ))}
              </div>
              {totalItems > 0 && favoritesCount > 0 && (
                <p className="text-[11px] text-muted-foreground text-center">{favRate}% photos client ne favorite kiye</p>
              )}
              <Link href={`/events/${id}/analytics`} className="block">
                <Button variant="outline" className="w-full h-9 rounded-lg text-xs font-bold border-white/10 hover:bg-[#222] text-white">
                  Full analytics <ExternalLinkIcon className="w-3 h-3 ml-1.5" />
                </Button>
              </Link>
            </CardContent>
          </Card>

          <Card className="bg-[#1A0A0A] border border-red-900/30 rounded-3xl overflow-hidden shadow-2xl">
            <CardContent className="p-4">
              <Button variant="destructive" className="w-full rounded-xl font-bold h-9 text-xs" onClick={() => setShowDeleteDialog(true)}>
                <Trash2Icon className="w-3.5 h-3.5 mr-1.5" /> Delete gallery
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>

      {/* ================= Cover picker ================= */}
      <Dialog open={showCoverPicker} onOpenChange={setShowCoverPicker}>
        <DialogContent className="bg-[#111] border border-white/10 rounded-3xl max-w-4xl p-0 overflow-hidden shadow-2xl [&>button]:hidden">
          <div className="flex items-center justify-between p-6 border-b border-white/10">
            <div>
              <DialogTitle className="text-xl font-headline font-bold text-white">Choose your cover</DialogTitle>
              <p className="text-xs text-muted-foreground mt-1">Wahi photo chunein jo gallery ka pehla tassur de.</p>
            </div>
            <Button variant="ghost" size="icon" aria-label="Close" className="h-8 w-8 rounded-full hover:bg-white/10 text-muted-foreground" onClick={() => setShowCoverPicker(false)}>
              <XIcon className="w-5 h-5" />
            </Button>
          </div>
          <div className="p-6 bg-[#0A0A0A] max-h-[70vh] overflow-y-auto custom-scrollbar">
            {totalItems === 0 ? (
              <p className="text-center text-muted-foreground py-16 text-sm">Cover choose karne ke liye pehle photos upload karein.</p>
            ) : (
              <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-3">
                {items.slice(0, 120).map((item) => {
                  const active = isCoverOf(event, item);
                  return (
                    <button
                      key={item.id}
                      onClick={async () => { await handleSetCover(item); setShowCoverPicker(false); }}
                      className={cn(
                        "relative aspect-[4/5] rounded-xl overflow-hidden border-2 transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-primary",
                        active ? "border-primary" : "border-transparent hover:border-white/40"
                      )}
                    >
                      <img src={item.thumbUrl || item.url} alt={item.fileName || "Photo"} loading="lazy" className="w-full h-full object-cover" />
                      {active && (
                        <span className="absolute bottom-2 left-2 bg-primary text-primary-foreground rounded-md px-1.5 py-1 text-[10px] font-bold flex items-center gap-1">
                          <CrownIcon className="w-3 h-3" /> Current
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* ================= Hero designer ================= */}
      <Dialog open={showHeroDesigner} onOpenChange={setShowHeroDesigner}>
        <DialogContent className="bg-[#111] border border-white/10 rounded-3xl max-w-5xl p-0 overflow-hidden shadow-2xl [&>button]:hidden">
          <div className="flex items-center justify-between p-6 border-b border-white/10">
            <DialogTitle className="text-2xl font-headline font-bold text-white flex items-center gap-2">
              <PaletteIcon className="w-6 h-6 text-primary" /> Cover designer
            </DialogTitle>
            <Button variant="ghost" size="icon" aria-label="Close" className="h-8 w-8 rounded-full hover:bg-white/10 text-muted-foreground" onClick={() => setShowHeroDesigner(false)}>
              <XIcon className="w-5 h-5" />
            </Button>
          </div>
          <div className="p-6 bg-[#0A0A0A] max-h-[80vh] overflow-y-auto custom-scrollbar">
            <HeroDesigner
              initialData={{
                ...event?.heroDesign,
                photographerName: event?.heroDesign?.photographerName || profile?.studioName || 'Your Studio Name',
                studioLogo: event?.heroDesign?.studioLogo || profile?.studioLogo || '',
              }}
              coverImage={event?.coverImage}
              onSave={handleSaveHeroDesign}
            />
          </div>
        </DialogContent>
      </Dialog>

      {/* ================= Settings modal ================= */}
      <Dialog open={showSettingsModal} onOpenChange={setShowSettingsModal}>
        <DialogContent className="bg-[#111] border border-white/10 rounded-2xl max-w-2xl p-0 overflow-hidden shadow-2xl [&>button]:hidden">
          <div className="flex items-center justify-between p-6 border-b border-white/10">
            <DialogTitle className="text-2xl font-headline font-bold text-white">Gallery settings</DialogTitle>
            <Button variant="ghost" size="icon" aria-label="Close" className="h-8 w-8 rounded-full hover:bg-white/10 text-muted-foreground" onClick={() => setShowSettingsModal(false)}>
              <XIcon className="w-5 h-5" />
            </Button>
          </div>

          <div className="px-6 border-b border-white/10 flex gap-6 overflow-x-auto custom-scrollbar">
            {([['main', 'Main'], ['favorites', 'Favorites'], ['products', 'Products'], ['reviews', 'Reviews'], ['privacy', 'Privacy']] as const).map(([key, label]) => (
              <button
                key={key}
                onClick={() => setActiveModalTab(key)}
                className={cn("text-sm font-bold pb-3 pt-2 whitespace-nowrap transition-colors", activeModalTab === key ? "text-primary border-b-2 border-primary" : "text-muted-foreground hover:text-white")}
              >{label}</button>
            ))}
          </div>

          <div className="p-6 space-y-6 max-h-[60vh] overflow-y-auto custom-scrollbar">
            {activeModalTab === 'main' && (
              <>
                <div className="space-y-4">
                  <div>
                    <Label className="text-xs font-bold text-muted-foreground mb-1 block">Gallery name</Label>
                    <Input value={modalSettings.title} onChange={(e) => setModalSettings({ ...modalSettings, title: e.target.value })} className="h-10 bg-[#161616] border-white/10" />
                  </div>

                  <div className="pt-2 border-t border-white/10 mt-2">
                    <Label className="text-xs font-bold text-muted-foreground mb-2 block">Event type</Label>
                    <select
                      value={modalSettings.eventFormat}
                      onChange={(e) => setModalSettings({ ...modalSettings, eventFormat: e.target.value })}
                      className="w-full h-10 bg-[#161616] border border-white/10 rounded-md px-3 text-sm text-white mb-3"
                    >
                      <option value="wedding">Wedding (Couple)</option>
                      <option value="mehndi">Mehndi (Couple)</option>
                      <option value="mayo">Mayo (Couple)</option>
                      <option value="barat">Barat (Couple)</option>
                      <option value="walima">Walima (Couple)</option>
                      <option value="nikkah">Nikkah (Couple)</option>
                      <option value="engagement">Engagement (Couple)</option>
                      <option value="birthday_girl">Birthday Girl</option>
                      <option value="birthday_boy">Birthday Boy</option>
                      <option value="solo">Solo / Portrait</option>
                      <option value="other">Other</option>
                    </select>

                    {COUPLE_FORMATS.includes(modalSettings.eventFormat) ? (
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <Label className="text-xs font-bold text-muted-foreground mb-1 block">Groom name</Label>
                          <Input placeholder="e.g. Munir" value={modalSettings.groomName} onChange={(e) => setModalSettings({ ...modalSettings, groomName: e.target.value })} className="h-10 bg-[#161616] border-white/10" />
                        </div>
                        <div>
                          <Label className="text-xs font-bold text-muted-foreground mb-1 block">Bride name</Label>
                          <Input placeholder="e.g. Dania" value={modalSettings.brideName} onChange={(e) => setModalSettings({ ...modalSettings, brideName: e.target.value })} className="h-10 bg-[#161616] border-white/10" />
                        </div>
                      </div>
                    ) : (
                      <div>
                        <Label className="text-xs font-bold text-muted-foreground mb-1 block">Celebrant name</Label>
                        <Input placeholder="e.g. Ayesha" value={modalSettings.celebrantName} onChange={(e) => setModalSettings({ ...modalSettings, celebrantName: e.target.value })} className="h-10 bg-[#161616] border-white/10" />
                      </div>
                    )}
                  </div>

                  <div>
                    <Label className="text-xs font-bold text-muted-foreground mb-1 block">Gallery link</Label>
                    <div className="flex">
                      <div className="h-10 px-3 flex items-center bg-[#161616] border border-r-0 border-white/10 rounded-l-md text-xs text-muted-foreground">hafash.pk/gallery/</div>
                      <Input
                        value={modalSettings.slug}
                        onChange={(e) => setModalSettings({ ...modalSettings, slug: e.target.value.toLowerCase().replace(/[^a-z0-9-_]/g, '-') })}
                        className="h-10 bg-[#161616] border-white/10 rounded-l-none"
                      />
                    </div>
                    <p className="text-[11px] text-muted-foreground mt-1">Slug badalne se purana link kaam karna band kar dega.</p>
                  </div>

                  <div>
                    <Label className="text-xs font-bold text-muted-foreground mb-1 block">Shoot date</Label>
                    <Input type="date" value={modalSettings.date || ''} onChange={(e) => setModalSettings({ ...modalSettings, date: e.target.value })} className="h-10 bg-[#161616] border-white/10" />
                  </div>
                </div>

                <div className="space-y-4 pt-4 border-t border-white/10">
                  <div className="flex items-center justify-between">
                    <p className="text-sm font-bold text-white">Allow original file downloads</p>
                    <Switch checked={modalSettings.isPaid} onCheckedChange={(val) => setModalSettings({ ...modalSettings, isPaid: val })} />
                  </div>
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-sm font-bold text-white">Add watermark</p>
                      <p className="text-xs text-muted-foreground">Applied to photos when downloads are disabled.</p>
                    </div>
                    <Switch checked={modalSettings.isLocked} onCheckedChange={(val) => setModalSettings({ ...modalSettings, isLocked: val })} />
                  </div>
                </div>
              </>
            )}

            {activeModalTab === 'favorites' && (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-bold text-white">Enable favorites</p>
                    <p className="text-xs text-muted-foreground">Allow clients to heart photos.</p>
                  </div>
                  <Switch checked={modalSettings.enableFavorites} onCheckedChange={(val) => setModalSettings({ ...modalSettings, enableFavorites: val })} />
                </div>
                {modalSettings.enableFavorites && (
                  <div>
                    <Label className="text-xs font-bold text-muted-foreground mb-1 block">Favorites limit</Label>
                    <Input type="number" min={0} value={modalSettings.favoritesLimit} onChange={(e) => setModalSettings({ ...modalSettings, favoritesLimit: Number(e.target.value) })} className="h-10 bg-[#161616] border-white/10" />
                    <p className="text-[11px] text-muted-foreground mt-1">Ek client kitni photos select kar sakta hai. 0 matlab unlimited.</p>
                  </div>
                )}
              </div>
            )}

            {activeModalTab === 'products' && (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-bold text-white">Sell digital downloads</p>
                    <p className="text-xs text-muted-foreground">Clients must pay to download high-res.</p>
                  </div>
                  <Switch
                    checked={modalSettings.enableProducts}
                    // Fix: pehle logic ulta tha (!val ? isPaid : false). Paid downloads on hon to free original downloads band.
                    onCheckedChange={(val) => setModalSettings({ ...modalSettings, enableProducts: val, isPaid: val ? false : modalSettings.isPaid })}
                  />
                </div>
                {modalSettings.enableProducts && (
                  <div>
                    <Label className="text-xs font-bold text-muted-foreground mb-1 block">Digital download price (PKR)</Label>
                    <Input type="number" min={0} value={modalSettings.digitalDownloadPrice} onChange={(e) => setModalSettings({ ...modalSettings, digitalDownloadPrice: Number(e.target.value) })} className="h-10 bg-[#161616] border-white/10" />
                  </div>
                )}
              </div>
            )}

            {activeModalTab === 'reviews' && (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-bold text-white">Enable reviews</p>
                    <p className="text-xs text-muted-foreground">Allow clients to leave feedback.</p>
                  </div>
                  <Switch checked={modalSettings.enableReviews} onCheckedChange={(val) => setModalSettings({ ...modalSettings, enableReviews: val })} />
                </div>
                {modalSettings.enableReviews && (
                  <div className="flex items-center justify-between pt-4 border-t border-white/10">
                    <div>
                      <p className="text-sm font-bold text-white">Auto-approve reviews</p>
                      <p className="text-xs text-muted-foreground">Show reviews immediately without your approval.</p>
                    </div>
                    <Switch checked={modalSettings.autoApproveReviews} onCheckedChange={(val) => setModalSettings({ ...modalSettings, autoApproveReviews: val })} />
                  </div>
                )}
              </div>
            )}

            {activeModalTab === 'privacy' && (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-bold text-white">Face search for clients</p>
                    <p className="text-xs text-muted-foreground">Clients selfie se apni photos dhoondh sakte hain.</p>
                  </div>
                  <Switch
                    checked={modalSettings.enableFaceSearch}
                    onCheckedChange={(val) => setModalSettings({ ...modalSettings, enableFaceSearch: val })}
                  />
                </div>
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-bold text-white">Password protect gallery</p>
                    <p className="text-xs text-muted-foreground">Clients need a password to view photos.</p>
                  </div>
                  <Switch checked={modalSettings.isPasswordProtected} onCheckedChange={(val) => setModalSettings({ ...modalSettings, isPasswordProtected: val })} />
                </div>
                {modalSettings.isPasswordProtected && (
                  <div>
                    <Label className="text-xs font-bold text-muted-foreground mb-1 block">Gallery password</Label>
                    <Input
                      type="text"
                      placeholder={event.hashedPassword ? "Naya password likhein (khali = purana rahega)" : "Enter gallery password..."}
                      value={modalSettings.password}
                      onChange={(e) => setModalSettings({ ...modalSettings, password: e.target.value })}
                      className="h-10 bg-[#161616] border-white/10"
                    />
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="p-6 border-t border-white/10 flex items-center justify-between bg-[#161616]">
            <Button
              variant="ghost" className="text-destructive hover:bg-destructive/10 hover:text-destructive font-bold text-xs"
              onClick={() => { setShowSettingsModal(false); setShowDeleteDialog(true); }}
            >
              <Trash2Icon className="w-4 h-4 mr-2" /> Delete gallery
            </Button>
            <Button className="bg-primary hover:bg-primary/90 text-primary-foreground font-bold px-8" onClick={handleSaveModalSettings}>
              Save changes
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* ================= All photos ================= */}
      <Dialog open={showAllAssets} onOpenChange={(o) => { setShowAllAssets(o); if (!o) exitSelectMode(); }}>
        <DialogContent className="max-w-[100vw] w-screen h-screen bg-black border-none rounded-none p-0 overflow-hidden flex flex-col gap-0 [&>button]:hidden">
          <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4 p-4 lg:px-8 lg:py-6 border-b border-white/10 bg-[#0A0A0A] shrink-0 z-50">
            <div className="flex items-center gap-4">
              <div className="h-10 w-10 rounded-xl bg-primary/20 flex items-center justify-center border border-primary/30">
                <LayoutGridIcon className="w-5 h-5 text-primary" />
              </div>
              <div>
                <DialogTitle className="text-2xl font-headline font-bold text-white leading-none">All photos</DialogTitle>
                <p className="text-xs text-muted-foreground mt-1">{filteredAssets.length} of {totalItems}</p>
              </div>
            </div>

            <div className="flex items-center gap-3 w-full lg:w-auto flex-wrap">
              <div className="flex bg-[#111] rounded-xl p-1 border border-white/10">
                {(['all', 'favorites'] as const).map((f) => (
                  <button
                    key={f}
                    onClick={() => { setAssetFilter(f); setDisplayLimit(60); }}
                    className={cn("px-3 h-9 rounded-lg text-xs font-bold transition-colors flex items-center gap-1.5", assetFilter === f ? "bg-white/15 text-white" : "text-muted-foreground hover:text-white")}
                  >
                    {f === 'favorites' && <HeartIcon className="w-3 h-3" />}
                    {f === 'all' ? "All" : `Favorites (${favoritesCount})`}
                  </button>
                ))}
              </div>
              <div className="relative flex-1 lg:w-72 min-w-[160px]">
                <SearchIcon className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                <Input
                  placeholder="Search by filename..."
                  className="pl-11 h-11 bg-[#111] border-white/10 rounded-xl text-white placeholder:text-muted-foreground focus:border-primary/50"
                  value={assetSearch}
                  onChange={(e) => setAssetSearch(e.target.value)}
                />
              </div>
              <Button
                variant="ghost" className={cn("h-11 rounded-xl font-bold text-xs", selectMode ? "bg-white/10 text-white" : "bg-[#111] text-white hover:bg-[#222]")}
                onClick={() => (selectMode ? exitSelectMode() : setSelectMode(true))}
              >
                <CheckSquareIcon className="w-4 h-4 mr-1.5" /> {selectMode ? `${selectedIds.size} selected` : "Select"}
              </Button>
              {selectMode && selectedIds.size > 0 && (
                <Button variant="destructive" className="h-11 rounded-xl font-bold text-xs" onClick={() => setShowBulkDelete(true)}>
                  <Trash2Icon className="w-4 h-4 mr-1.5" /> Delete
                </Button>
              )}
              <Button variant="ghost" size="icon" aria-label="Close" className="h-11 w-11 rounded-xl shrink-0 bg-[#111] hover:bg-[#222] text-white" onClick={() => setShowAllAssets(false)}>
                <XIcon className="w-6 h-6" />
              </Button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto min-h-0 p-4 lg:p-8 custom-scrollbar">
            {filteredAssets.length === 0 ? (
              <div className="text-center py-32 flex flex-col items-center">
                <SearchIcon className="w-16 h-16 text-muted-foreground mb-6 opacity-20" />
                <p className="text-muted-foreground text-lg">Koi photo nahi mili. Search ya filter badal kar dekhein.</p>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-8 gap-3 lg:gap-4">
                  {filteredAssets.slice(0, displayLimit).map((item: any, i: number) => renderTile(item, "aspect-[3/4]", i))}
                </div>
                {filteredAssets.length > displayLimit && (
                  <div className="flex justify-center pt-12 pb-8">
                    <Button variant="outline" className="rounded-xl h-12 px-8 font-bold border-primary/30 text-primary hover:bg-primary/10" onClick={() => setDisplayLimit((p) => p + 80)}>
                      Load more ({filteredAssets.length - displayLimit} remaining)
                    </Button>
                  </div>
                )}
              </>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* ================= Lightbox ================= */}
      <Dialog open={lightboxIndex !== null} onOpenChange={(o) => !o && setLightboxIndex(null)}>
        <DialogContent className="max-w-[100vw] w-screen h-screen bg-black/95 border-none rounded-none p-0 flex items-center justify-center [&>button]:hidden">
          <DialogTitle className="sr-only">Photo viewer</DialogTitle>
          {lightboxItem && (
            <>
              <img
                src={lightboxItem.masterUrl || lightboxItem.url}
                alt={lightboxItem.fileName || "Photo"}
                className="max-w-[92vw] max-h-[86vh] object-contain rounded-lg"
              />
              <div className="absolute top-4 left-4 right-4 flex items-center justify-between">
                <p className="text-xs text-white/70 truncate max-w-[50%]">
                  {lightboxItem.fileName} <span className="text-white/40 ml-2 tabular-nums">{(lightboxIndex ?? 0) + 1} / {lightboxList.length}</span>
                </p>
                <div className="flex items-center gap-2">
                  <Button
                    size="sm" variant="ghost"
                    className={cn("h-9 rounded-lg text-xs font-bold", isCoverOf(event, lightboxItem) ? "text-primary" : "text-white hover:bg-white/10")}
                    onClick={() => !isCoverOf(event, lightboxItem) && handleSetCover(lightboxItem)}
                  >
                    <StarIcon className={cn("w-4 h-4 mr-1.5", isCoverOf(event, lightboxItem) && "fill-primary")} />
                    {isCoverOf(event, lightboxItem) ? "Current cover" : "Use as cover"}
                  </Button>
                  <Button size="icon" variant="ghost" aria-label="Close viewer" className="h-9 w-9 rounded-lg text-white hover:bg-white/10" onClick={() => setLightboxIndex(null)}>
                    <XIcon className="w-5 h-5" />
                  </Button>
                </div>
              </div>
              {(lightboxIndex ?? 0) > 0 && (
                <Button size="icon" variant="ghost" aria-label="Previous photo" className="absolute left-3 top-1/2 -translate-y-1/2 h-12 w-12 rounded-full bg-white/10 text-white hover:bg-white/20" onClick={() => setLightboxIndex((i) => Math.max((i ?? 0) - 1, 0))}>
                  <ChevronLeftIcon className="w-6 h-6" />
                </Button>
              )}
              {(lightboxIndex ?? 0) < lightboxList.length - 1 && (
                <Button size="icon" variant="ghost" aria-label="Next photo" className="absolute right-3 top-1/2 -translate-y-1/2 h-12 w-12 rounded-full bg-white/10 text-white hover:bg-white/20" onClick={() => setLightboxIndex((i) => Math.min((i ?? 0) + 1, lightboxList.length - 1))}>
                  <ChevronRightIcon className="w-6 h-6" />
                </Button>
              )}
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* ================= Bulk delete ================= */}
      <AlertDialog open={showBulkDelete} onOpenChange={setShowBulkDelete}>
        <AlertDialogContent className="bg-[#111] border border-white/10 rounded-2xl max-w-sm p-6 shadow-2xl">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-lg font-headline font-bold text-white">Delete {selectedIds.size} photos?</AlertDialogTitle>
            <AlertDialogDescription className="text-sm text-muted-foreground">
              Ye photos gallery aur storage dono se hamesha ke liye hat jayengi.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="flex gap-3 mt-4">
            <AlertDialogCancel className="rounded-xl flex-1 h-11 font-bold border-white/10 hover:bg-[#222] text-white">Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="rounded-xl bg-destructive text-white hover:bg-destructive/90 font-bold flex-1 h-11"
              disabled={isBulkDeleting}
              onClick={(e) => { e.preventDefault(); handleBulkDelete(); }}
            >
              {isBulkDeleting ? <Loader2Icon className="w-4 h-4 animate-spin" /> : "Delete photos"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* ================= Delete gallery ================= */}
      <AlertDialog open={showDeleteDialog} onOpenChange={(o) => { setShowDeleteDialog(o); if (!o) setDeleteConfirmText(''); }}>
        <AlertDialogContent className="bg-[#111] border border-white/10 rounded-2xl max-w-sm p-6 shadow-2xl">
          <AlertDialogHeader>
            <div className="bg-destructive/20 w-16 h-16 rounded-full flex items-center justify-center mx-auto mb-4">
              <AlertCircleIcon className="w-8 h-8 text-destructive" />
            </div>
            <AlertDialogTitle className="text-xl font-headline font-bold text-center text-white">Delete this gallery?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="text-center pt-2">
                <p className="text-sm text-muted-foreground mb-4">
                  {totalItems} photos aur music hamesha ke liye delete ho jayenge. Confirm karne ke liye <strong className="text-white">DELETE</strong> likhein.
                </p>
                <Input
                  placeholder="Type DELETE"
                  className="text-center font-bold h-12 rounded-xl border-white/10 bg-black text-white"
                  value={deleteConfirmText}
                  onChange={(e) => setDeleteConfirmText(e.target.value)}
                />
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="flex gap-3 mt-6">
            <AlertDialogCancel className="rounded-xl flex-1 h-11 font-bold border-white/10 hover:bg-[#222] text-white">Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="rounded-xl bg-destructive text-white hover:bg-destructive/90 font-bold flex-1 h-11 disabled:opacity-50"
              onClick={confirmDelete}
              disabled={deleteConfirmText !== 'DELETE'}
            >
              Delete gallery
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}