"use client";

import { useState, useEffect, useRef, useMemo } from "react";
import { useFirestore, useCollection, useUser, useDoc } from "@/firebase";
import { collection, query, addDoc, deleteDoc, doc, updateDoc, writeBatch, setDoc } from "firebase/firestore";
import {
  Loader2, Trash2, FolderPlus, UploadCloud, X, RefreshCw, Image as ImageIcon, Star, Eye, EyeOff,
  ChevronUp, ChevronDown, CheckSquare, ExternalLink, Save, User as UserIcon, Layers, Film, Quote, Plus, Check, Circle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useToast } from "@/hooks/use-toast";
import { requestUploadUrl, refreshPhotoUrls, deleteGalleryFiles } from "@/app/actions/storage";
import { updatePortfolioData } from "@/app/actions/admin-portfolio";
import imageCompression from "browser-image-compression";
import { cn } from "@/lib/utils";

/* Palette (same as the public page): ink #12080d, plum #1d0f17, gold #d8b46a, ivory #f3e9d8, rose #c98a92 */

// Change this if your public portfolio lives on another path.
const PORTFOLIO_PATH = "/";

type Photo = { key: string; thumbKey: string; caption: string; w?: number; h?: number };
type Review = { name: string; event: string; text: string };

const isVideoKey = (k: string) => /\.(mp4|webm|ogg|mov|m4v)$/i.test(k);
const nowIso = () => new Date().toISOString();
const norm = (p: any): Photo =>
  typeof p === "string"
    ? { key: p, thumbKey: "", caption: "General" }
    : { key: p?.key || "", thumbKey: p?.thumbKey || "", caption: p?.caption || "General", ...(p?.w ? { w: p.w, h: p.h } : {}) };
const sortAlbums = (a: any, b: any) =>
  (a.order ?? 1e9) - (b.order ?? 1e9) || String(a.createdAt || "").localeCompare(String(b.createdAt || ""));

// Optimised copies only: the original is never stored or shown.
// WebP at 85% looks the same as the original on phones and big screens at a fraction of the size.
// If your upload API rejects image/webp, set USE_WEBP to false (JPEG is used instead).
const USE_WEBP = true;

async function makeVariant(file: File, maxSide: number, quality: number): Promise<{ blob: Blob; w: number; h: number }> {
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: "from-image" } as ImageBitmapOptions);
    const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * scale));
    const h = Math.max(1, Math.round(bmp.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas unavailable");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bmp, 0, 0, w, h);
    bmp.close();
    const toBlob = (type: string) => new Promise<Blob | null>((res) => canvas.toBlob(res, type, quality));
    let blob = USE_WEBP ? await toBlob("image/webp") : null;
    if (!blob || blob.type !== "image/webp") blob = await toBlob("image/jpeg");
    canvas.width = 0;
    if (!blob) throw new Error("Could not compress image");
    return { blob, w, h };
  } catch {
    // e.g. HEIC files: let the library handle them
    const blob = await imageCompression(file, { maxWidthOrHeight: maxSide, maxSizeMB: 8, initialQuality: quality, fileType: "image/jpeg", useWebWorker: true });
    return { blob, w: 0, h: 0 };
  }
}

const extOf = (b: Blob) => (b.type === "image/webp" ? "webp" : "jpg");
const baseOf = (n: string) => n.replace(/\.[^.]+$/, "") || "photo";

const DEFAULTS = {
  ownerName: "Hamza Khan",
  bioText: "",
  aboutText: "",
  whatsapp: "",
  instagram: "",
  email: "",
  yearsExperience: "5+",
  totalWeddings: "200+",
  happyClients: "100%",
  heroImage: "",
  heroImageKey: "",
  aboutImage: "",
  aboutImageKey: "",
};
type FormState = typeof DEFAULTS;

const fontCss = `
@import url('https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,400;0,600;0,700;1,400;1,600&family=Jost:wght@300;400;500;600&display=swap');
.hp-serif { font-family: 'Cormorant Garamond', Georgia, serif; }
.hp-sans { font-family: 'Jost', system-ui, sans-serif; }
.hp-gold-text { background: linear-gradient(120deg,#f1dba3,#d8b46a 45%,#b98b3e); -webkit-background-clip: text; background-clip: text; color: transparent; }
@keyframes hpIn { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: none; } }
.hp-in { animation: hpIn .5s cubic-bezier(.2,.7,.2,1) both; }
@media (prefers-reduced-motion: reduce) { .hp-in { animation: none; } }
`;

const card = "overflow-hidden rounded-3xl border border-[#d8b46a]/15 bg-gradient-to-b from-[#1d0f17] to-[#160b11] shadow-[0_30px_80px_rgba(0,0,0,0.45)]";
const cardHead = "flex items-center justify-between gap-3 border-b border-[#d8b46a]/10 bg-[#12080d]/60 px-5 py-4";
const field = "border-[#d8b46a]/15 bg-[#12080d] text-[#f3e9d8] placeholder:text-[#f3e9d8]/30 focus-visible:border-[#d8b46a]/60 focus-visible:ring-[#d8b46a]/25";
const gold = "bg-gradient-to-r from-[#e6c987] to-[#c79c4d] text-[#1d0f17] hover:brightness-105";
const goldOutline = "border-[#d8b46a]/40 bg-transparent text-[#d8b46a] hover:bg-[#d8b46a]/10 hover:text-[#e6c987]";
const label = "mb-1.5 block text-xs font-medium text-[#f3e9d8]/55";
const arch = "rounded-b-lg rounded-t-full";
const h2 = "hp-serif text-2xl font-semibold text-[#f3e9d8]";

export default function AdminPortfolioManager() {
  const firestore = useFirestore();
  const { user } = useUser();
  const { toast } = useToast();

  const [tab, setTab] = useState<"albums" | "profile" | "reviews">("albums");

  // ── profile
  const dataRef = useMemo(() => (firestore ? doc(firestore, "portfolio_data", "master") : null), [firestore]);
  const { data: basicData } = useDoc(dataRef);
  const initial = useMemo<FormState>(() => ({ ...DEFAULTS, ...(basicData ? pickForm(basicData) : {}) }), [basicData]);
  const initialReviews = useMemo<Review[]>(
    () => (Array.isArray(basicData?.testimonials) ? basicData.testimonials.map((t: any) => ({ name: t?.name || "", event: t?.event || "", text: t?.text || "" })) : []),
    [basicData]
  );
  const [form, setForm] = useState<FormState>(DEFAULTS);
  const [reviews, setReviews] = useState<Review[]>([]);
  const [saving, setSaving] = useState(false);
  const [heroPreview, setHeroPreview] = useState("");
  const [aboutPreview, setAboutPreview] = useState("");
  const [uploadingMedia, setUploadingMedia] = useState<"hero" | "about" | null>(null);
  const heroInput = useRef<HTMLInputElement>(null);
  const aboutInput = useRef<HTMLInputElement>(null);

  useEffect(() => { setForm(initial); }, [initial]);
  useEffect(() => { setReviews(initialReviews); }, [initialReviews]);
  const dirty = JSON.stringify(form) !== JSON.stringify(initial) || JSON.stringify(reviews) !== JSON.stringify(initialReviews);

  // ── albums
  const albumsQuery = useMemo(() => (firestore ? query(collection(firestore, "portfolio_albums")) : null), [firestore]);
  const { data: albumsRaw, loading } = useCollection(albumsQuery);
  const albums = useMemo(() => [...((albumsRaw as any[]) || [])].sort(sortAlbums), [albumsRaw]);
  const albumsRef = useRef<any[]>([]);
  albumsRef.current = albums;

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const album = albums.find((a) => a.id === selectedId) ?? null;
  const photos = useMemo<Photo[]>(() => (album?.photos || []).map(norm).filter((p: Photo) => p.key), [album]);

  const [newName, setNewName] = useState("");
  const [creating, setCreating] = useState(false);
  const [nameDraft, setNameDraft] = useState("");
  const [urlMap, setUrlMap] = useState<Record<string, string>>({});
  const [loadingUrls, setLoadingUrls] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);
  const [uploadCaption, setUploadCaption] = useState("");
  const [uploading, setUploading] = useState<{ done: number; total: number } | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [groupFilter, setGroupFilter] = useState<string | null>(null);
  const [selectMode, setSelectMode] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [moveTo, setMoveTo] = useState("");
  const [confirmAlbum, setConfirmAlbum] = useState<any>(null);
  const [confirmPhotos, setConfirmPhotos] = useState<string[] | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setNameDraft(album?.name || "");
    setGroupFilter(null);
    setSelectMode(false);
    setPicked(new Set());
  }, [selectedId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Album cover pictures (one request for all albums)
  const coverKeyOf = (a: any) => a.coverKey || norm((a.photos || [])[0] ?? "").key;
  const coverSig = albums.map((a) => coverKeyOf(a)).join("|");
  useEffect(() => {
    const need = Array.from(new Set(albums.map(coverKeyOf).filter((k) => k && !isVideoKey(k) && !urlMap[k])));
    if (!need.length) return;
    refreshPhotoUrls(need).then((r) => { if (r.success) setUrlMap((m) => ({ ...m, ...r.urls })); }).catch(() => {});
  }, [coverSig, refreshTick]); // eslint-disable-line react-hooks/exhaustive-deps

  // Pictures of the open album (thumbnails first, batches in parallel)
  const sig = photos.map((p) => p.key).join("|");
  useEffect(() => {
    if (!photos.length) return;
    const need = Array.from(new Set(photos.flatMap((p) => [p.thumbKey || p.key, isVideoKey(p.key) ? p.key : ""]).filter((k) => k && !urlMap[k])));
    if (!need.length) return;
    let cancelled = false;
    setLoadingUrls(true);
    const batches: string[][] = [];
    for (let i = 0; i < need.length; i += 200) batches.push(need.slice(i, i + 200));
    Promise.all(batches.map((b) => refreshPhotoUrls(b).then((r) => { if (r.success && !cancelled) setUrlMap((m) => ({ ...m, ...r.urls })); }).catch(() => {})))
      .finally(() => { if (!cancelled) setLoadingUrls(false); });
    return () => { cancelled = true; };
  }, [sig, refreshTick]); // eslint-disable-line react-hooks/exhaustive-deps

  // Hero / about previews (keys never expire, saved URLs do)
  useEffect(() => {
    const keys = [form.heroImageKey, form.aboutImageKey].filter(Boolean);
    setHeroPreview(form.heroImageKey ? "" : form.heroImage);
    setAboutPreview(form.aboutImageKey ? "" : form.aboutImage);
    if (!keys.length) return;
    refreshPhotoUrls(keys).then((r) => {
      if (!r.success) return;
      if (form.heroImageKey) setHeroPreview(r.urls[form.heroImageKey] || form.heroImage);
      if (form.aboutImageKey) setAboutPreview(r.urls[form.aboutImageKey] || form.aboutImage);
    }).catch(() => {});
  }, [form.heroImageKey, form.aboutImageKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const groups = useMemo(() => {
    const m = new Map<string, number>();
    photos.forEach((p) => m.set(p.caption, (m.get(p.caption) || 0) + 1));
    return Array.from(m.entries());
  }, [photos]);
  const shown = groupFilter ? photos.filter((p) => p.caption === groupFilter) : photos;
  const totalPhotos = albums.reduce((n, a) => n + (a.photos?.length || 0), 0);
  const hiddenCount = albums.filter((a) => a.hidden === true).length;

  // What a client sees first: is the page ready to be shown?
  const checks = [
    { label: "Hero picture", ok: !!(form.heroImageKey || form.heroImage), go: "profile" as const },
    { label: "Portrait", ok: !!(form.aboutImageKey || form.aboutImage), go: "profile" as const },
    { label: "Tagline and about text", ok: !!(form.bioText.trim() && form.aboutText.trim()), go: "profile" as const },
    { label: "WhatsApp number", ok: form.whatsapp.replace(/\D/g, "").length >= 10, go: "profile" as const },
    { label: "A visible album with photos", ok: albums.some((a) => a.hidden !== true && (a.photos?.length || 0) > 0), go: "albums" as const },
  ];
  const readyCount = checks.filter((c) => c.ok).length;
  const readyPct = Math.round((readyCount / checks.length) * 100);

  /* ───────── profile actions ───────── */
  const set = (k: keyof FormState, v: string) => setForm((f) => ({ ...f, [k]: v }));

  const saveProfile = async () => {
    setSaving(true);
    try {
      const res = await updatePortfolioData(form as any);
      if (!res.success) throw new Error(res.error || "Could not save");
      // reviews are written after the profile so they are never lost
      if (dataRef) {
        const clean = reviews.filter((r) => r.text.trim()).map((r) => ({ name: r.name.trim(), event: r.event.trim(), text: r.text.trim() }));
        await setDoc(dataRef, { testimonials: clean }, { merge: true });
      }
      // remove replaced hero/about files from storage
      (["heroImageKey", "aboutImageKey"] as const).forEach((k) => {
        if (initial[k] && initial[k] !== form[k]) void deleteGalleryFiles([initial[k]]).catch(() => {});
      });
      toast({ title: "Saved", description: "Your portfolio page is updated." });
    } catch (e: any) {
      toast({ variant: "destructive", title: "Save failed", description: e.message });
    } finally { setSaving(false); }
  };

  const discard = () => { setForm(initial); setReviews(initialReviews); };

  const uploadMedia = async (e: React.ChangeEvent<HTMLInputElement>, kind: "hero" | "about") => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !user) return;
    setUploadingMedia(kind);
    try {
      const { blob: small } = await makeVariant(file, 2200, 0.85);
      const r = await requestUploadUrl({ userId: user.uid, galleryId: "portfolio", fileName: `${baseOf(file.name)}.${extOf(small)}`, contentType: small.type, fileSize: small.size });
      if (!r.success || !r.uploadUrl || !r.key) throw new Error(r.error || "Upload URL failed");
      const put = await fetch(r.uploadUrl, { method: "PUT", body: small, headers: { "Content-Type": small.type } });
      if (!put.ok) throw new Error(`Upload failed (${put.status})`);
      const urls = await refreshPhotoUrls([r.key]);
      const url = urls.success ? urls.urls[r.key] || "" : "";
      if (kind === "hero") { setForm((f) => ({ ...f, heroImageKey: r.key!, heroImage: url })); setHeroPreview(url); }
      else { setForm((f) => ({ ...f, aboutImageKey: r.key!, aboutImage: url })); setAboutPreview(url); }
      toast({ title: "Picture uploaded", description: "Press Save changes to publish it." });
    } catch (err: any) {
      toast({ variant: "destructive", title: "Upload failed", description: err.message });
    } finally { setUploadingMedia(null); }
  };

  /* ───────── album actions ───────── */
  const createAlbum = async () => {
    const name = newName.trim();
    if (!firestore || !name) return;
    setCreating(true);
    try {
      const order = albums.reduce((m, a) => Math.max(m, a.order ?? 0), 0) + 1;
      const ref = await addDoc(collection(firestore, "portfolio_albums"), { name, photos: [], order, hidden: false, createdAt: nowIso() });
      setNewName("");
      setSelectedId(ref.id);
      toast({ title: "Album created", description: name });
    } catch (e: any) {
      toast({ variant: "destructive", title: "Could not create album", description: e.message });
    } finally { setCreating(false); }
  };

  const patchAlbum = async (id: string, patch: Record<string, any>, okTitle?: string) => {
    if (!firestore) return;
    try {
      await updateDoc(doc(firestore, "portfolio_albums", id), { ...patch, updatedAt: nowIso() });
      if (okTitle) toast({ title: okTitle });
    } catch (e: any) {
      toast({ variant: "destructive", title: "Update failed", description: e.message });
    }
  };

  const moveAlbum = async (id: string, dir: -1 | 1) => {
    if (!firestore) return;
    const list = [...albumsRef.current];
    const i = list.findIndex((a) => a.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    try {
      const batch = writeBatch(firestore);
      list.forEach((a, idx) => batch.update(doc(firestore, "portfolio_albums", a.id), { order: idx + 1 }));
      await batch.commit();
    } catch (e: any) {
      toast({ variant: "destructive", title: "Could not reorder", description: e.message });
    }
  };

  const deleteAlbum = async () => {
    const a = confirmAlbum;
    setConfirmAlbum(null);
    if (!firestore || !a) return;
    try {
      await deleteDoc(doc(firestore, "portfolio_albums", a.id));
      const keys = (a.photos || []).map(norm).flatMap((p: Photo) => [p.key, p.thumbKey]).filter(Boolean);
      if (keys.length) void deleteGalleryFiles(keys).catch(() => {});
      if (selectedId === a.id) setSelectedId(null);
      toast({ title: "Album deleted", description: a.name });
    } catch (e: any) {
      toast({ variant: "destructive", title: "Could not delete album", description: e.message });
    }
  };

  /* ───────── photo actions ───────── */
  const writePhotos = (next: Photo[]) => patchAlbum(album!.id, { photos: next });

  const uploadOne = async (file: File, caption: string): Promise<Photo> => {
    const up = async (blob: Blob, name: string) => {
      const type = blob.type || file.type || "application/octet-stream";
      const r = await requestUploadUrl({ userId: user!.uid, galleryId: "portfolio", fileName: name, contentType: type, fileSize: blob.size });
      if (!r.success || !r.uploadUrl || !r.key) throw new Error(r.error || "Upload URL failed");
      const put = await fetch(r.uploadUrl, { method: "PUT", body: blob, headers: { "Content-Type": type } });
      if (!put.ok) throw new Error(`Upload failed (${put.status})`);
      return r.key as string;
    };

    // Videos are uploaded as they are (keep them short).
    if (file.type.startsWith("video/")) {
      return { key: await up(file, file.name), thumbKey: "", caption };
    }

    const preview = await makeVariant(file, 1600, 0.85); // shown full screen
    const thumb = await makeVariant(file, 800, 0.82);    // shown in grids and cards
    const base = baseOf(file.name);
    const key = await up(preview.blob, `${base}.${extOf(preview.blob)}`);
    let thumbKey = "";
    try { thumbKey = await up(thumb.blob, `thumb-${base}.${extOf(thumb.blob)}`); } catch {}
    return { key, thumbKey, caption, ...(preview.w ? { w: preview.w, h: preview.h } : {}) };
  };

  const handleFiles = async (list: FileList | File[]) => {
    const files = Array.from(list).filter((f) => f.type.startsWith("image/") || f.type.startsWith("video/"));
    if (!files.length || !user || !album) return;
    const albumId = album.id;
    const caption = uploadCaption.trim() || "General";
    setUploading({ done: 0, total: files.length });

    const added: Photo[] = [];
    let next = 0, done = 0, failed = 0;
    const worker = async () => {
      for (;;) {
        const i = next++;
        if (i >= files.length) return;
        try { added.push(await uploadOne(files[i], caption)); } catch (e) { failed++; console.error(e); }
        done++;
        setUploading({ done, total: files.length });
      }
    };
    await Promise.all(Array.from({ length: Math.min(3, files.length) }, worker));

    if (added.length) {
      const latest = albumsRef.current.find((a) => a.id === albumId);
      const current = (latest?.photos || []).map(norm);
      await patchAlbum(albumId, { photos: [...current, ...added] }, `${added.length} ${added.length === 1 ? "file" : "files"} added`);
    }
    if (failed) toast({ variant: "destructive", title: `${failed} ${failed === 1 ? "file" : "files"} failed`, description: "Please try those again." });
    setUploading(null);
    if (fileInput.current) fileInput.current.value = "";
  };

  const removePhotos = async () => {
    const keys = confirmPhotos || [];
    setConfirmPhotos(null);
    if (!album || !keys.length) return;
    const gone = new Set(keys);
    const removed = photos.filter((p) => gone.has(p.key));
    const rest = photos.filter((p) => !gone.has(p.key));
    const patch: Record<string, any> = { photos: rest };
    if (album.coverKey && gone.has(album.coverKey)) patch.coverKey = "";
    await patchAlbum(album.id, patch, `${keys.length} ${keys.length === 1 ? "item" : "items"} removed`);
    const files = removed.flatMap((p) => [p.key, p.thumbKey]).filter(Boolean);
    if (files.length) void deleteGalleryFiles(files).catch(() => {});
    setPicked(new Set());
  };

  const applyGroup = async () => {
    const name = moveTo.trim();
    if (!album || !name || picked.size === 0) return;
    await writePhotos(photos.map((p) => (picked.has(p.key) ? { ...p, caption: name } : p)));
    toast({ title: "Group updated", description: `${picked.size} moved to “${name}”.` });
    setMoveTo(""); setPicked(new Set()); setSelectMode(false);
  };

  const togglePick = (k: string) =>
    setPicked((s) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; });

  const setReview = (i: number, k: keyof Review, v: string) =>
    setReviews((list) => list.map((r, idx) => (idx === i ? { ...r, [k]: v } : r)));

  /* ───────── render ───────── */
  if (loading) return <div className="flex justify-center p-16"><Loader2 className="h-8 w-8 animate-spin text-[#d8b46a]" /></div>;

  return (
    <div className="hp-sans relative isolate space-y-8 pb-32 text-[#f3e9d8]">
      <style jsx global>{fontCss}</style>
      <div className="pointer-events-none absolute -right-24 -top-24 -z-10 h-96 w-96 rounded-full bg-[#c98a92]/10 blur-[110px]" />
      <div className="pointer-events-none absolute -left-24 top-1/3 -z-10 h-80 w-80 rounded-full bg-[#d8b46a]/10 blur-[110px]" />

      {/* header */}
      <div className="hp-in flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="hp-serif text-4xl font-semibold md:text-5xl">Portfolio <span className="hp-gold-text italic">manager</span></h1>
          <p className="mt-2 text-sm text-[#f3e9d8]/55">Everything on your public portfolio page is controlled from here.</p>
        </div>
        <a href={PORTFOLIO_PATH} target="_blank" rel="noreferrer">
          <Button variant="outline" className={cn("gap-2 rounded-full px-5", goldOutline)}>
            <ExternalLink className="h-4 w-4" /> View live page
          </Button>
        </a>
      </div>

      {/* readiness */}
      <div className={cn(card, "hp-in p-5 md:p-6")} style={{ animationDelay: ".05s" }}>
        <div className="flex flex-col gap-5 md:flex-row md:items-center md:gap-8">
          <div className="flex items-center gap-5">
            <div className="relative h-20 w-20 shrink-0">
              <svg viewBox="0 0 36 36" className="h-20 w-20 -rotate-90">
                <circle cx="18" cy="18" r="15.5" fill="none" stroke="rgba(216,180,106,0.15)" strokeWidth="2.5" />
                <circle cx="18" cy="18" r="15.5" fill="none" stroke="#d8b46a" strokeWidth="2.5" strokeLinecap="round"
                  strokeDasharray={`${(readyPct / 100) * 97.4} 97.4`} className="transition-all duration-700" />
              </svg>
              <span className="hp-serif absolute inset-0 flex items-center justify-center text-2xl font-semibold">{readyPct}%</span>
            </div>
            <div>
              <p className="hp-serif text-2xl font-semibold">{readyPct === 100 ? "Ready to show clients" : "Almost ready for clients"}</p>
              <p className="text-sm text-[#f3e9d8]/55">{readyCount} of {checks.length} steps done</p>
            </div>
          </div>
          <div className="flex flex-1 flex-wrap gap-2 md:justify-end">
            {checks.map((c) => (
              <button key={c.label} onClick={() => !c.ok && setTab(c.go)}
                className={cn("flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-xs font-medium transition",
                  c.ok ? "border-[#d8b46a]/40 bg-[#d8b46a]/10 text-[#e6c987]" : "border-[#f3e9d8]/15 text-[#f3e9d8]/60 hover:border-[#d8b46a]/50 hover:text-[#f3e9d8]")}>
                {c.ok ? <Check className="h-3.5 w-3.5" /> : <Circle className="h-3.5 w-3.5" />} {c.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* stats */}
      <div className="hp-in grid grid-cols-3 gap-3" style={{ animationDelay: ".1s" }}>
        {[
          { label: "Albums", value: albums.length, icon: Layers },
          { label: "Photos and videos", value: totalPhotos, icon: ImageIcon },
          { label: "Hidden albums", value: hiddenCount, icon: EyeOff },
        ].map(({ label: l, value, icon: Icon }) => (
          <div key={l} className="flex items-center gap-4 rounded-2xl border border-[#d8b46a]/15 bg-[#1d0f17]/70 p-4 backdrop-blur">
            <span className="flex h-11 w-11 items-center justify-center rounded-full bg-[#d8b46a]/12 text-[#d8b46a] ring-1 ring-[#d8b46a]/30"><Icon className="h-5 w-5" /></span>
            <div>
              <p className="hp-serif hp-gold-text text-4xl font-semibold leading-none tabular-nums">{value}</p>
              <p className="mt-1 text-xs text-[#f3e9d8]/55">{l}</p>
            </div>
          </div>
        ))}
      </div>

      {/* tabs */}
      <div className="inline-flex flex-wrap gap-1 rounded-full border border-[#d8b46a]/20 bg-[#1d0f17]/70 p-1 backdrop-blur">
        {([["albums", "Albums and photos", Layers], ["profile", "Profile and hero", UserIcon], ["reviews", "Client reviews", Quote]] as const).map(([k, l, Icon]) => (
          <button key={k} onClick={() => setTab(k)}
            className={cn("flex items-center gap-2 rounded-full px-5 py-2.5 text-sm font-medium transition", tab === k ? gold : "text-[#f3e9d8]/60 hover:text-[#f3e9d8]")}>
            <Icon className="h-4 w-4" /> {l}
            {k !== "albums" && dirty && tab !== k && <span className="h-2 w-2 rounded-full bg-[#c98a92]" />}
          </button>
        ))}
      </div>

      {/* ───────── PROFILE ───────── */}
      {tab === "profile" && (
        <div className="hp-in grid gap-6 lg:grid-cols-5">
          <div className={cn(card, "lg:col-span-3")}>
            <div className={cardHead}><h3 className={h2}>About you</h3></div>
            <div className="space-y-5 p-5">
              <div>
                <label className={label}>Your name (shown in the big headline)</label>
                <Input value={form.ownerName} onChange={(e) => set("ownerName", e.target.value)} className={field} />
              </div>
              <div>
                <label className={label}>Tagline under your name</label>
                <Textarea value={form.bioText} onChange={(e) => set("bioText", e.target.value)} placeholder="One line that sums up your style" className={cn(field, "h-20 resize-none")} />
              </div>
              <div>
                <label className={label}>About section text</label>
                <Textarea value={form.aboutText} onChange={(e) => set("aboutText", e.target.value)} placeholder="Tell clients about your work and approach" className={cn(field, "h-32 resize-none")} />
              </div>
              <div className="grid gap-4 sm:grid-cols-3">
                <div><label className={label}>WhatsApp number</label><Input value={form.whatsapp} onChange={(e) => set("whatsapp", e.target.value)} placeholder="923001234567" className={field} /></div>
                <div><label className={label}>Email</label><Input type="email" value={form.email} onChange={(e) => set("email", e.target.value)} placeholder="info@hafash.pk" className={field} /></div>
                <div><label className={label}>Instagram link</label><Input value={form.instagram} onChange={(e) => set("instagram", e.target.value)} placeholder="https://instagram.com/…" className={field} /></div>
              </div>
              <div className="grid gap-4 border-t border-[#d8b46a]/10 pt-5 sm:grid-cols-3">
                <div><label className={label}>Years of experience</label><Input value={form.yearsExperience} onChange={(e) => set("yearsExperience", e.target.value)} className={field} /></div>
                <div><label className={label}>Weddings covered</label><Input value={form.totalWeddings} onChange={(e) => set("totalWeddings", e.target.value)} className={field} /></div>
                <div><label className={label}>Happy clients</label><Input value={form.happyClients} onChange={(e) => set("happyClients", e.target.value)} className={field} /></div>
              </div>
            </div>
          </div>

          <div className="space-y-6 lg:col-span-2">
            <div className={card}>
              <div className={cardHead}><h3 className={h2}>Hero picture</h3></div>
              <div className="space-y-4 p-5">
                <div className="relative mx-auto aspect-[3/4.3] w-40 overflow-hidden rounded-b-xl rounded-t-full border border-[#d8b46a]/25 bg-[#12080d] shadow-[0_20px_50px_rgba(0,0,0,0.5)]">
                  {heroPreview ? <img src={heroPreview} alt="Hero" className="h-full w-full object-cover" onError={(e) => (e.currentTarget.style.display = "none")} />
                    : <div className="flex h-full items-center justify-center px-3 text-center text-xs text-[#f3e9d8]/45">No hero picture yet</div>}
                </div>
                <input ref={heroInput} type="file" accept="image/*" className="hidden" onChange={(e) => uploadMedia(e, "hero")} />
                <Button onClick={() => heroInput.current?.click()} disabled={uploadingMedia === "hero"} variant="outline" className={cn("w-full gap-2 rounded-full", goldOutline)}>
                  {uploadingMedia === "hero" ? <Loader2 className="h-4 w-4 animate-spin" /> : <UploadCloud className="h-4 w-4" />}
                  {uploadingMedia === "hero" ? "Uploading…" : heroPreview ? "Replace hero picture" : "Upload hero picture"}
                </Button>
                <p className="text-[11px] text-[#f3e9d8]/45">It shows inside the arch on your page. The slideshow also adds the best photos from your albums automatically.</p>
              </div>
            </div>

            <div className={card}>
              <div className={cardHead}><h3 className={h2}>Portrait (about section)</h3></div>
              <div className="space-y-4 p-5">
                <div className="mx-auto aspect-[3/4.2] w-40 overflow-hidden rounded-b-xl rounded-t-full border border-[#d8b46a]/25 bg-[#12080d] shadow-[0_20px_50px_rgba(0,0,0,0.5)]">
                  {aboutPreview ? <img src={aboutPreview} alt="Portrait" className="h-full w-full object-cover" onError={(e) => (e.currentTarget.style.display = "none")} />
                    : <div className="flex h-full items-center justify-center px-3 text-center text-xs text-[#f3e9d8]/45">No portrait yet</div>}
                </div>
                <input ref={aboutInput} type="file" accept="image/*" className="hidden" onChange={(e) => uploadMedia(e, "about")} />
                <Button onClick={() => aboutInput.current?.click()} disabled={uploadingMedia === "about"} variant="outline" className={cn("w-full gap-2 rounded-full", goldOutline)}>
                  {uploadingMedia === "about" ? <Loader2 className="h-4 w-4 animate-spin" /> : <UploadCloud className="h-4 w-4" />}
                  {uploadingMedia === "about" ? "Uploading…" : aboutPreview ? "Replace portrait" : "Upload portrait"}
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ───────── REVIEWS ───────── */}
      {tab === "reviews" && (
        <div className={cn(card, "hp-in")}>
          <div className={cardHead}>
            <div>
              <h3 className={h2}>Client reviews</h3>
              <p className="mt-0.5 text-xs text-[#f3e9d8]/50">Shown as a slow-moving quote section on your page. It stays hidden until you add one.</p>
            </div>
            <Button onClick={() => setReviews((r) => [...r, { name: "", event: "", text: "" }])} disabled={reviews.length >= 8} className={cn("gap-1.5 rounded-full font-medium", gold)}>
              <Plus className="h-4 w-4" /> Add review
            </Button>
          </div>
          <div className="space-y-4 p-5">
            {reviews.length === 0 ? (
              <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-[#d8b46a]/25 p-12 text-center">
                <Quote className="h-10 w-10 text-[#d8b46a]/40" />
                <p className="hp-serif text-2xl font-semibold">No reviews yet</p>
                <p className="max-w-sm text-sm text-[#f3e9d8]/50">Add a few kind words from real clients. Short quotes work best, one or two sentences.</p>
              </div>
            ) : reviews.map((r, i) => (
              <div key={i} className="grid gap-3 rounded-2xl border border-[#d8b46a]/15 bg-[#12080d]/60 p-4 md:grid-cols-[1fr_1fr_auto]">
                <div><label className={label}>Client name</label><Input value={r.name} onChange={(e) => setReview(i, "name", e.target.value)} placeholder="Ayesha and Bilal" className={field} /></div>
                <div><label className={label}>Event</label><Input value={r.event} onChange={(e) => setReview(i, "event", e.target.value)} placeholder="Wedding, Lahore" className={field} /></div>
                <Button variant="ghost" size="icon" aria-label="Remove review" onClick={() => setReviews((list) => list.filter((_, idx) => idx !== i))} className="h-10 w-10 self-end rounded-full text-destructive hover:bg-destructive/10"><Trash2 className="h-4 w-4" /></Button>
                <div className="md:col-span-3">
                  <label className={label}>Their words</label>
                  <Textarea value={r.text} onChange={(e) => setReview(i, "text", e.target.value)} placeholder="They made us feel so comfortable that the pictures look like us." className={cn(field, "h-24 resize-none")} />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ───────── ALBUMS ───────── */}
      {tab === "albums" && (
        <div className="hp-in grid items-start gap-6 lg:grid-cols-[340px_1fr]">
          {/* list */}
          <div className={cn(card, "lg:sticky lg:top-6")}>
            <div className={cardHead}><h3 className={h2}>Albums</h3><span className="text-xs text-[#f3e9d8]/45">Order = order on your page</span></div>
            <div className="space-y-3 p-4">
              <div className="flex gap-2">
                <Input value={newName} onChange={(e) => setNewName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && createAlbum()} placeholder="New album, e.g. Barat" className={field} />
                <Button onClick={createAlbum} disabled={creating || !newName.trim()} className={cn("shrink-0 gap-1.5 rounded-full font-medium", gold)}>
                  {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : <FolderPlus className="h-4 w-4" />} Add
                </Button>
              </div>

              {albums.length === 0 ? (
                <p className="rounded-2xl border border-dashed border-[#d8b46a]/25 p-8 text-center text-sm text-[#f3e9d8]/50">No albums yet. Create your first one above.</p>
              ) : (
                <ul className="space-y-2">
                  {albums.map((a, i) => {
                    const cover = urlMap[coverKeyOf(a)];
                    const active = a.id === selectedId;
                    return (
                      <li key={a.id}>
                        <div className={cn("group flex items-center gap-3 rounded-2xl border p-2 transition", active ? "border-[#d8b46a]/70 bg-[#d8b46a]/10" : "border-[#d8b46a]/10 bg-[#12080d]/70 hover:border-[#d8b46a]/40", a.hidden && "opacity-60")}>
                          <button onClick={() => setSelectedId(a.id)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                            <span className={cn("h-16 w-12 shrink-0 overflow-hidden bg-[#1d0f17] ring-1 ring-[#d8b46a]/25", arch)}>
                              {cover ? <img src={cover} alt="" className="h-full w-full object-cover" loading="lazy" /> : <span className="flex h-full items-center justify-center"><ImageIcon className="h-4 w-4 text-[#f3e9d8]/20" /></span>}
                            </span>
                            <span className="min-w-0">
                              <span className="hp-serif block truncate text-xl font-semibold capitalize leading-tight">{a.name}</span>
                              <span className="text-xs text-[#f3e9d8]/50">{a.photos?.length || 0} items{a.hidden ? " · hidden" : ""}</span>
                            </span>
                          </button>
                          <div className="flex flex-col">
                            <button onClick={() => moveAlbum(a.id, -1)} disabled={i === 0} aria-label="Move up" className="rounded p-0.5 text-[#f3e9d8]/50 hover:text-[#d8b46a] disabled:opacity-20"><ChevronUp className="h-4 w-4" /></button>
                            <button onClick={() => moveAlbum(a.id, 1)} disabled={i === albums.length - 1} aria-label="Move down" className="rounded p-0.5 text-[#f3e9d8]/50 hover:text-[#d8b46a] disabled:opacity-20"><ChevronDown className="h-4 w-4" /></button>
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>

          {/* detail */}
          {!album ? (
            <div className={cn(card, "flex min-h-[320px] flex-col items-center justify-center gap-3 p-10 text-center")}>
              <span className={cn("flex h-24 w-16 items-center justify-center border border-[#d8b46a]/30", arch)}><Layers className="h-6 w-6 text-[#d8b46a]/50" /></span>
              <p className="hp-serif text-2xl font-semibold">Pick an album to manage it</p>
              <p className="max-w-sm text-sm text-[#f3e9d8]/50">You can rename it, upload photos, group them, choose the cover, hide it from the page, or change its order.</p>
            </div>
          ) : (
            <div className={card}>
              <div className={cn(cardHead, "flex-wrap")}>
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <Input value={nameDraft} onChange={(e) => setNameDraft(e.target.value)} onKeyDown={(e) => e.key === "Enter" && nameDraft.trim() && nameDraft.trim() !== album.name && patchAlbum(album.id, { name: nameDraft.trim() }, "Album renamed")}
                    className={cn(field, "hp-serif h-12 max-w-xs text-2xl font-semibold text-[#e6c987]")} aria-label="Album name" />
                  {nameDraft.trim() && nameDraft.trim() !== album.name && (
                    <Button size="sm" onClick={() => patchAlbum(album.id, { name: nameDraft.trim() }, "Album renamed")} className={cn("gap-1.5 rounded-full font-medium", gold)}><Save className="h-3.5 w-3.5" /> Rename</Button>
                  )}
                </div>
                <div className="flex items-center gap-4">
                  <label className="flex items-center gap-2 text-sm">
                    <Switch checked={album.hidden !== true} onCheckedChange={(v) => patchAlbum(album.id, { hidden: !v }, v ? "Album is visible" : "Album hidden from your page")} />
                    {album.hidden ? <EyeOff className="h-4 w-4 text-[#f3e9d8]/50" /> : <Eye className="h-4 w-4 text-[#d8b46a]" />}
                    <span className="hidden sm:inline">{album.hidden ? "Hidden" : "Visible"}</span>
                  </label>
                  <Button variant="outline" size="icon" aria-label="Refresh pictures" onClick={() => { setUrlMap({}); setRefreshTick((t) => t + 1); }} className={cn("h-10 w-10 rounded-full", goldOutline)}>
                    <RefreshCw className={cn("h-4 w-4", loadingUrls && "animate-spin")} />
                  </Button>
                  <Button variant="ghost" size="icon" aria-label="Delete album" onClick={() => setConfirmAlbum(album)} className="h-10 w-10 rounded-full text-destructive hover:bg-destructive/10"><Trash2 className="h-4 w-4" /></Button>
                </div>
              </div>

              <div className="space-y-5 p-5">
                {/* upload */}
                <div className="grid gap-3 md:grid-cols-[1fr_2fr]">
                  <div>
                    <label className={label}>Group name for new uploads</label>
                    <Input list="portfolio-groups" value={uploadCaption} onChange={(e) => setUploadCaption(e.target.value)} placeholder="e.g. Alara, Bridal, Mehndi" className={field} />
                    <datalist id="portfolio-groups">{groups.map(([g]) => <option key={g} value={g} />)}</datalist>
                    <p className="mt-1.5 text-[11px] text-[#f3e9d8]/45">Each group becomes a round highlight on your portfolio. Leave empty for “General”.</p>
                  </div>
                  <div
                    onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                    onDragLeave={() => setDragOver(false)}
                    onDrop={(e) => { e.preventDefault(); setDragOver(false); handleFiles(e.dataTransfer.files); }}
                    onClick={() => !uploading && fileInput.current?.click()}
                    role="button" tabIndex={0}
                    onKeyDown={(e) => e.key === "Enter" && !uploading && fileInput.current?.click()}
                    className={cn("flex min-h-[120px] cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-4 text-center transition", dragOver ? "border-[#d8b46a] bg-[#d8b46a]/10" : "border-[#d8b46a]/25 bg-[#12080d]/60 hover:border-[#d8b46a]/60")}
                  >
                    <input ref={fileInput} type="file" multiple accept="image/*,video/*" className="hidden" onChange={(e) => e.target.files && handleFiles(e.target.files)} />
                    {uploading ? (
                      <div className="w-full max-w-xs">
                        <p className="mb-2 flex items-center justify-center gap-2 text-sm font-medium"><Loader2 className="h-4 w-4 animate-spin text-[#d8b46a]" /> Uploading {uploading.done} of {uploading.total}</p>
                        <div className="h-1.5 overflow-hidden rounded-full bg-[#f3e9d8]/10"><div className="h-full bg-gradient-to-r from-[#e6c987] to-[#c79c4d] transition-all" style={{ width: `${(uploading.done / uploading.total) * 100}%` }} /></div>
                      </div>
                    ) : (
                      <>
                        <UploadCloud className="mb-2 h-7 w-7 text-[#d8b46a]" />
                        <p className="text-sm font-medium">Drop photos and videos here, or click to choose</p>
                        <p className="mt-1 text-[11px] text-[#f3e9d8]/45">Pictures are optimised (WebP) and a small preview is made. The original is not kept.</p>
                      </>
                    )}
                  </div>
                </div>

                {/* toolbar */}
                {photos.length > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#d8b46a]/10 pt-5">
                    <div className="flex flex-wrap gap-2">
                      <button onClick={() => setGroupFilter(null)} className={cn("rounded-full border px-3.5 py-1.5 text-xs font-medium transition", !groupFilter ? "border-transparent " + gold : "border-[#f3e9d8]/15 text-[#f3e9d8]/65 hover:text-[#f3e9d8]")}>All ({photos.length})</button>
                      {groups.map(([g, n]) => (
                        <button key={g} onClick={() => setGroupFilter(g)} className={cn("rounded-full border px-3.5 py-1.5 text-xs font-medium capitalize transition", groupFilter === g ? "border-transparent " + gold : "border-[#f3e9d8]/15 text-[#f3e9d8]/65 hover:text-[#f3e9d8]")}>{g} ({n})</button>
                      ))}
                    </div>
                    <Button size="sm" variant="ghost" onClick={() => { setSelectMode((v) => !v); setPicked(new Set()); }} className={cn("gap-1.5 rounded-full text-xs font-medium", selectMode ? "bg-[#d8b46a]/15 text-[#e6c987]" : "text-[#f3e9d8]/55 hover:text-[#f3e9d8]")}>
                      <CheckSquare className="h-3.5 w-3.5" /> {selectMode ? "Done" : "Select"}
                    </Button>
                  </div>
                )}

                {selectMode && (
                  <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-[#d8b46a]/30 bg-[#d8b46a]/10 p-3">
                    <span className="text-sm font-medium">{picked.size} selected</span>
                    <Button size="sm" variant="ghost" className="h-8 text-xs font-medium hover:bg-[#f3e9d8]/10" onClick={() => setPicked(new Set(shown.map((p) => p.key)))}>Select all shown</Button>
                    <div className="ml-auto flex flex-wrap items-center gap-2">
                      <Input list="portfolio-groups" value={moveTo} onChange={(e) => setMoveTo(e.target.value)} placeholder="Move to group…" className={cn(field, "h-8 w-44 text-xs")} />
                      <Button size="sm" disabled={!moveTo.trim() || picked.size === 0} onClick={applyGroup} className={cn("h-8 rounded-full text-xs font-medium", gold)}>Apply</Button>
                      <Button size="sm" variant="destructive" disabled={picked.size === 0} onClick={() => setConfirmPhotos(Array.from(picked))} className="h-8 gap-1.5 rounded-full text-xs font-medium"><Trash2 className="h-3.5 w-3.5" /> Delete</Button>
                    </div>
                  </div>
                )}

                {/* grid */}
                {photos.length === 0 ? (
                  <p className="py-10 text-center text-sm italic text-[#f3e9d8]/50">This album is empty. Upload photos above.</p>
                ) : (
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                    {shown.map((p) => {
                      const vid = isVideoKey(p.key);
                      const src = urlMap[p.thumbKey || p.key];
                      const isCover = album.coverKey ? album.coverKey === p.key : photos[0]?.key === p.key;
                      const isPicked = picked.has(p.key);
                      return (
                        <div key={p.key} className={cn("group relative aspect-[4/5] overflow-hidden rounded-2xl border bg-[#12080d] transition", isPicked ? "border-[#d8b46a] ring-2 ring-[#d8b46a]/50" : "border-[#d8b46a]/10 hover:border-[#d8b46a]/50")}>
                          <button type="button" onClick={() => selectMode && togglePick(p.key)} className="absolute inset-0 h-full w-full" aria-label={selectMode ? "Select" : "Photo"}>
                            {!src ? <span className="absolute inset-0 animate-pulse bg-[#f3e9d8]/5" />
                              : vid ? <video src={urlMap[p.key] || src} className="h-full w-full object-cover" muted preload="metadata" />
                              : <img src={src} alt="" loading="lazy" className={cn("h-full w-full object-cover transition duration-500 group-hover:scale-[1.04]", isPicked && "scale-95 opacity-80")} onError={(e) => (e.currentTarget.style.opacity = "0.15")} />}
                          </button>
                          {vid && <span className="pointer-events-none absolute left-2 top-2 flex items-center gap-1 rounded-md bg-[#12080d]/80 px-1.5 py-1 text-[10px] font-medium"><Film className="h-3 w-3" /> Video</span>}
                          <span className="pointer-events-none absolute bottom-2 left-2 max-w-[80%] truncate rounded-md bg-[#12080d]/80 px-2 py-1 text-[10px] font-medium capitalize">{p.caption}</span>
                          {isCover && <span className={cn("pointer-events-none absolute right-2 top-2 flex items-center gap-1 rounded-md px-1.5 py-1 text-[10px] font-semibold", gold)}><Star className="h-3 w-3 fill-[#1d0f17]" /> Cover</span>}
                          {!selectMode && (
                            <div className="absolute inset-x-0 top-0 flex justify-end gap-1 bg-gradient-to-b from-[#12080d]/80 to-transparent p-2 opacity-0 transition group-hover:opacity-100 focus-within:opacity-100">
                              {!vid && !isCover && (
                                <button onClick={() => patchAlbum(album.id, { coverKey: p.key }, "Cover updated")} title="Use as album cover" className="rounded-lg bg-[#12080d]/80 p-1.5 hover:bg-[#d8b46a] hover:text-[#1d0f17]"><Star className="h-4 w-4" /></button>
                              )}
                              <button onClick={() => setConfirmPhotos([p.key])} title="Delete" className="rounded-lg bg-[#12080d]/80 p-1.5 hover:bg-destructive"><X className="h-4 w-4" /></button>
                            </div>
                          )}
                          {selectMode && <span className={cn("pointer-events-none absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-full border-2", isPicked ? "border-[#d8b46a] bg-[#d8b46a] text-[#1d0f17]" : "border-[#f3e9d8]/70 bg-[#12080d]/40")}>{isPicked && <Check className="h-3.5 w-3.5" />}</span>}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* sticky save bar for the profile and reviews tabs */}
      {dirty && (
        <div className="fixed inset-x-0 bottom-0 z-40 flex justify-center px-4 pb-5">
          <div className="hp-in flex w-full max-w-xl items-center justify-between gap-4 rounded-full border border-[#d8b46a]/40 bg-[#1d0f17]/95 p-2.5 pl-6 shadow-[0_20px_60px_rgba(0,0,0,0.6)] backdrop-blur-xl">
            <p className="text-sm font-medium">You have unsaved changes</p>
            <div className="flex gap-2">
              <Button variant="ghost" size="sm" onClick={discard} disabled={saving} className="rounded-full hover:bg-[#f3e9d8]/10">Discard</Button>
              <Button size="sm" onClick={saveProfile} disabled={saving} className={cn("gap-2 rounded-full px-5 font-medium", gold)}>
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save changes
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* confirm: delete album */}
      <AlertDialog open={!!confirmAlbum} onOpenChange={(o) => !o && setConfirmAlbum(null)}>
        <AlertDialogContent className="max-w-sm rounded-3xl border border-[#d8b46a]/20 bg-[#1d0f17] p-6 text-[#f3e9d8]">
          <AlertDialogHeader>
            <AlertDialogTitle className="hp-serif text-2xl font-semibold">Delete “{confirmAlbum?.name}”?</AlertDialogTitle>
            <AlertDialogDescription className="text-sm text-[#f3e9d8]/55">
              The album and its {confirmAlbum?.photos?.length || 0} files will be removed from your portfolio and from storage. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="mt-4 flex gap-3">
            <AlertDialogCancel className="h-11 flex-1 rounded-full border-[#d8b46a]/30 bg-transparent font-medium text-[#f3e9d8] hover:bg-[#d8b46a]/10">Keep album</AlertDialogCancel>
            <AlertDialogAction onClick={deleteAlbum} className="h-11 flex-1 rounded-full bg-destructive font-medium text-white hover:bg-destructive/90">Delete album</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* confirm: delete photos */}
      <AlertDialog open={!!confirmPhotos} onOpenChange={(o) => !o && setConfirmPhotos(null)}>
        <AlertDialogContent className="max-w-sm rounded-3xl border border-[#d8b46a]/20 bg-[#1d0f17] p-6 text-[#f3e9d8]">
          <AlertDialogHeader>
            <AlertDialogTitle className="hp-serif text-2xl font-semibold">Delete {confirmPhotos?.length} {confirmPhotos?.length === 1 ? "item" : "items"}?</AlertDialogTitle>
            <AlertDialogDescription className="text-sm text-[#f3e9d8]/55">They will be removed from this album and from storage. This cannot be undone.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="mt-4 flex gap-3">
            <AlertDialogCancel className="h-11 flex-1 rounded-full border-[#d8b46a]/30 bg-transparent font-medium text-[#f3e9d8] hover:bg-[#d8b46a]/10">Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={removePhotos} className="h-11 flex-1 rounded-full bg-destructive font-medium text-white hover:bg-destructive/90">Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function pickForm(d: any): Partial<FormState> {
  const out: Partial<FormState> = {};
  (Object.keys(DEFAULTS) as (keyof FormState)[]).forEach((k) => {
    if (typeof d?.[k] === "string" && d[k] !== "") out[k] = d[k];
  });
  return out;
}