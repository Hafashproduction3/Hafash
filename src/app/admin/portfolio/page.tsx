"use client";

import { useState, useEffect, useRef, useMemo } from "react";
import { useFirestore, useCollection, useUser, useDoc } from "@/firebase";
import { collection, query, addDoc, deleteDoc, doc, updateDoc, writeBatch } from "firebase/firestore";
import {
  Loader2, Trash2, FolderPlus, UploadCloud, X, RefreshCw, Image as ImageIcon, Star, Eye, EyeOff,
  ChevronUp, ChevronDown, CheckSquare, ExternalLink, Save, User as UserIcon, Layers, Film,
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

// Change this if your public portfolio lives on another path.
const PORTFOLIO_PATH = "/";

type Photo = { key: string; thumbKey: string; caption: string; w?: number; h?: number };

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

const card = "overflow-hidden rounded-3xl border border-white/10 bg-[#111] shadow-2xl";
const cardHead = "flex items-center justify-between gap-3 border-b border-white/10 bg-[#161616] px-5 py-4";
const field = "border-white/10 bg-black text-white placeholder:text-white/30 focus-visible:ring-primary/40";

export default function AdminPortfolioManager() {
  const firestore = useFirestore();
  const { user } = useUser();
  const { toast } = useToast();

  const [tab, setTab] = useState<"albums" | "profile">("albums");

  // ── profile
  const dataRef = useMemo(() => (firestore ? doc(firestore, "portfolio_data", "master") : null), [firestore]);
  const { data: basicData } = useDoc(dataRef);
  const initial = useMemo<FormState>(() => ({ ...DEFAULTS, ...(basicData ? pickForm(basicData) : {}) }), [basicData]);
  const [form, setForm] = useState<FormState>(DEFAULTS);
  const [saving, setSaving] = useState(false);
  const [heroPreview, setHeroPreview] = useState("");
  const [aboutPreview, setAboutPreview] = useState("");
  const [uploadingMedia, setUploadingMedia] = useState<"hero" | "about" | null>(null);
  const heroInput = useRef<HTMLInputElement>(null);
  const aboutInput = useRef<HTMLInputElement>(null);

  useEffect(() => { setForm(initial); }, [initial]);
  const dirty = JSON.stringify(form) !== JSON.stringify(initial);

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

  /* ───────── profile actions ───────── */
  const set = (k: keyof FormState, v: string) => setForm((f) => ({ ...f, [k]: v }));

  const saveProfile = async () => {
    setSaving(true);
    try {
      const res = await updatePortfolioData(form as any);
      if (!res.success) throw new Error(res.error || "Could not save");
      // remove replaced hero/about files from storage
      (["heroImageKey", "aboutImageKey"] as const).forEach((k) => {
        if (initial[k] && initial[k] !== form[k]) void deleteGalleryFiles([initial[k]]).catch(() => {});
      });
      toast({ title: "Saved", description: "Your portfolio page is updated." });
    } catch (e: any) {
      toast({ variant: "destructive", title: "Save failed", description: e.message });
    } finally { setSaving(false); }
  };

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

  /* ───────── render ───────── */
  if (loading) return <div className="flex justify-center p-16"><Loader2 className="h-8 w-8 animate-spin text-primary" /></div>;

  return (
    <div className="space-y-6 pb-32">
      {/* header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-headline font-bold text-white">Portfolio manager</h1>
          <p className="mt-1 text-sm text-muted-foreground">Everything on your public portfolio page is controlled from here.</p>
        </div>
        <a href={PORTFOLIO_PATH} target="_blank" rel="noreferrer">
          <Button variant="outline" className="gap-2 rounded-xl border-white/10 bg-[#111] text-white hover:bg-[#1c1c1c]">
            <ExternalLink className="h-4 w-4" /> View live page
          </Button>
        </a>
      </div>

      <div className="grid grid-cols-3 gap-3">
        {[
          { label: "Albums", value: albums.length, icon: Layers },
          { label: "Photos and videos", value: totalPhotos, icon: ImageIcon },
          { label: "Hidden albums", value: hiddenCount, icon: EyeOff },
        ].map(({ label, value, icon: Icon }) => (
          <div key={label} className="flex items-center gap-3 rounded-2xl border border-white/10 bg-[#111] p-4">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/15 text-primary"><Icon className="h-5 w-5" /></span>
            <div>
              <p className="font-headline text-2xl font-bold leading-none text-white tabular-nums">{value}</p>
              <p className="mt-1 text-xs text-muted-foreground">{label}</p>
            </div>
          </div>
        ))}
      </div>

      <div className="inline-flex rounded-2xl border border-white/10 bg-[#111] p-1">
        {([["albums", "Albums and photos", Layers], ["profile", "Profile and hero", UserIcon]] as const).map(([k, label, Icon]) => (
          <button key={k} onClick={() => setTab(k)}
            className={cn("flex items-center gap-2 rounded-xl px-5 py-2.5 text-sm font-bold transition", tab === k ? "bg-primary text-black" : "text-white/60 hover:text-white")}>
            <Icon className="h-4 w-4" /> {label}
            {k === "profile" && dirty && <span className="h-2 w-2 rounded-full bg-amber-400" />}
          </button>
        ))}
      </div>

      {/* ───────── PROFILE ───────── */}
      {tab === "profile" && (
        <div className="grid gap-6 lg:grid-cols-5">
          <div className={cn(card, "lg:col-span-3")}>
            <div className={cardHead}><h3 className="font-bold text-white">About you</h3></div>
            <div className="space-y-5 p-5">
              <div>
                <label className="mb-1.5 block text-xs font-bold text-muted-foreground">Your name (shown in the big headline)</label>
                <Input value={form.ownerName} onChange={(e) => set("ownerName", e.target.value)} className={field} />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-bold text-muted-foreground">Tagline under your name</label>
                <Textarea value={form.bioText} onChange={(e) => set("bioText", e.target.value)} placeholder="One line that sums up your style" className={cn(field, "h-20 resize-none")} />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-bold text-muted-foreground">About section text</label>
                <Textarea value={form.aboutText} onChange={(e) => set("aboutText", e.target.value)} placeholder="Tell clients about your work and approach" className={cn(field, "h-32 resize-none")} />
              </div>
              <div className="grid gap-4 sm:grid-cols-3">
                <div><label className="mb-1.5 block text-xs font-bold text-muted-foreground">WhatsApp number</label><Input value={form.whatsapp} onChange={(e) => set("whatsapp", e.target.value)} placeholder="923001234567" className={field} /></div>
                <div><label className="mb-1.5 block text-xs font-bold text-muted-foreground">Email</label><Input type="email" value={form.email} onChange={(e) => set("email", e.target.value)} placeholder="info@hafash.pk" className={field} /></div>
                <div><label className="mb-1.5 block text-xs font-bold text-muted-foreground">Instagram link</label><Input value={form.instagram} onChange={(e) => set("instagram", e.target.value)} placeholder="https://instagram.com/…" className={field} /></div>
              </div>
              <div className="grid gap-4 border-t border-white/10 pt-5 sm:grid-cols-3">
                <div><label className="mb-1.5 block text-xs font-bold text-muted-foreground">Years of experience</label><Input value={form.yearsExperience} onChange={(e) => set("yearsExperience", e.target.value)} className={field} /></div>
                <div><label className="mb-1.5 block text-xs font-bold text-muted-foreground">Weddings covered</label><Input value={form.totalWeddings} onChange={(e) => set("totalWeddings", e.target.value)} className={field} /></div>
                <div><label className="mb-1.5 block text-xs font-bold text-muted-foreground">Happy clients</label><Input value={form.happyClients} onChange={(e) => set("happyClients", e.target.value)} className={field} /></div>
              </div>
            </div>
          </div>

          <div className="space-y-6 lg:col-span-2">
            <div className={card}>
              <div className={cardHead}><h3 className="font-bold text-white">Hero picture</h3></div>
              <div className="space-y-3 p-5">
                <div className="relative aspect-video overflow-hidden rounded-2xl border border-white/10 bg-black">
                  {heroPreview ? <img src={heroPreview} alt="Hero" className="h-full w-full object-cover" onError={(e) => (e.currentTarget.style.display = "none")} />
                    : <div className="flex h-full items-center justify-center text-sm text-muted-foreground">No hero picture yet</div>}
                </div>
                <input ref={heroInput} type="file" accept="image/*" className="hidden" onChange={(e) => uploadMedia(e, "hero")} />
                <Button onClick={() => heroInput.current?.click()} disabled={uploadingMedia === "hero"} variant="outline" className="w-full gap-2 rounded-xl border-primary/40 text-primary hover:bg-primary/10">
                  {uploadingMedia === "hero" ? <Loader2 className="h-4 w-4 animate-spin" /> : <UploadCloud className="h-4 w-4" />}
                  {uploadingMedia === "hero" ? "Uploading…" : heroPreview ? "Replace hero picture" : "Upload hero picture"}
                </Button>
                <p className="text-[11px] text-muted-foreground">The hero slideshow also uses the best photos from your albums automatically.</p>
              </div>
            </div>

            <div className={card}>
              <div className={cardHead}><h3 className="font-bold text-white">Portrait (about section)</h3></div>
              <div className="space-y-3 p-5">
                <div className="mx-auto aspect-[3/4] w-40 overflow-hidden rounded-t-full rounded-b-xl border border-white/10 bg-black">
                  {aboutPreview ? <img src={aboutPreview} alt="Portrait" className="h-full w-full object-cover" onError={(e) => (e.currentTarget.style.display = "none")} />
                    : <div className="flex h-full items-center justify-center px-3 text-center text-xs text-muted-foreground">No portrait yet</div>}
                </div>
                <input ref={aboutInput} type="file" accept="image/*" className="hidden" onChange={(e) => uploadMedia(e, "about")} />
                <Button onClick={() => aboutInput.current?.click()} disabled={uploadingMedia === "about"} variant="outline" className="w-full gap-2 rounded-xl border-primary/40 text-primary hover:bg-primary/10">
                  {uploadingMedia === "about" ? <Loader2 className="h-4 w-4 animate-spin" /> : <UploadCloud className="h-4 w-4" />}
                  {uploadingMedia === "about" ? "Uploading…" : aboutPreview ? "Replace portrait" : "Upload portrait"}
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ───────── ALBUMS ───────── */}
      {tab === "albums" && (
        <div className="grid items-start gap-6 lg:grid-cols-[340px_1fr]">
          {/* list */}
          <div className={cn(card, "lg:sticky lg:top-6")}>
            <div className={cardHead}><h3 className="font-bold text-white">Albums</h3><span className="text-xs text-muted-foreground">Order = order on your page</span></div>
            <div className="space-y-3 p-4">
              <div className="flex gap-2">
                <Input value={newName} onChange={(e) => setNewName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && createAlbum()} placeholder="New album, e.g. Barat" className={field} />
                <Button onClick={createAlbum} disabled={creating || !newName.trim()} className="shrink-0 gap-1.5 rounded-xl bg-primary font-bold text-black">
                  {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : <FolderPlus className="h-4 w-4" />} Add
                </Button>
              </div>

              {albums.length === 0 ? (
                <p className="rounded-2xl border border-dashed border-white/10 p-8 text-center text-sm text-muted-foreground">No albums yet. Create your first one above.</p>
              ) : (
                <ul className="space-y-2">
                  {albums.map((a, i) => {
                    const cover = urlMap[coverKeyOf(a)];
                    const active = a.id === selectedId;
                    return (
                      <li key={a.id}>
                        <div className={cn("group flex items-center gap-3 rounded-2xl border p-2 transition", active ? "border-primary bg-primary/10" : "border-white/10 bg-black hover:border-white/30", a.hidden && "opacity-60")}>
                          <button onClick={() => setSelectedId(a.id)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                            <span className="h-14 w-14 shrink-0 overflow-hidden rounded-xl bg-[#1a1a1a]">
                              {cover ? <img src={cover} alt="" className="h-full w-full object-cover" loading="lazy" /> : <span className="flex h-full items-center justify-center"><ImageIcon className="h-5 w-5 text-white/20" /></span>}
                            </span>
                            <span className="min-w-0">
                              <span className="block truncate font-bold capitalize text-white">{a.name}</span>
                              <span className="text-xs text-muted-foreground">{a.photos?.length || 0} items{a.hidden ? " · hidden" : ""}</span>
                            </span>
                          </button>
                          <div className="flex flex-col">
                            <button onClick={() => moveAlbum(a.id, -1)} disabled={i === 0} aria-label="Move up" className="rounded p-0.5 text-white/50 hover:text-white disabled:opacity-20"><ChevronUp className="h-4 w-4" /></button>
                            <button onClick={() => moveAlbum(a.id, 1)} disabled={i === albums.length - 1} aria-label="Move down" className="rounded p-0.5 text-white/50 hover:text-white disabled:opacity-20"><ChevronDown className="h-4 w-4" /></button>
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
              <Layers className="h-12 w-12 text-white/15" />
              <p className="font-bold text-white">Pick an album to manage it</p>
              <p className="max-w-sm text-sm text-muted-foreground">You can rename it, upload photos, group them, choose the cover, hide it from the page, or change its order.</p>
            </div>
          ) : (
            <div className={card}>
              <div className={cn(cardHead, "flex-wrap")}>
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <Input value={nameDraft} onChange={(e) => setNameDraft(e.target.value)} onKeyDown={(e) => e.key === "Enter" && nameDraft.trim() && nameDraft.trim() !== album.name && patchAlbum(album.id, { name: nameDraft.trim() }, "Album renamed")}
                    className={cn(field, "h-11 max-w-xs font-headline text-lg font-bold text-primary")} aria-label="Album name" />
                  {nameDraft.trim() && nameDraft.trim() !== album.name && (
                    <Button size="sm" onClick={() => patchAlbum(album.id, { name: nameDraft.trim() }, "Album renamed")} className="gap-1.5 rounded-lg bg-primary font-bold text-black"><Save className="h-3.5 w-3.5" /> Rename</Button>
                  )}
                </div>
                <div className="flex items-center gap-4">
                  <label className="flex items-center gap-2 text-sm text-white">
                    <Switch checked={album.hidden !== true} onCheckedChange={(v) => patchAlbum(album.id, { hidden: !v }, v ? "Album is visible" : "Album hidden from your page")} />
                    {album.hidden ? <EyeOff className="h-4 w-4 text-muted-foreground" /> : <Eye className="h-4 w-4 text-primary" />}
                    <span className="hidden sm:inline">{album.hidden ? "Hidden" : "Visible"}</span>
                  </label>
                  <Button variant="outline" size="icon" aria-label="Refresh pictures" onClick={() => { setUrlMap({}); setRefreshTick((t) => t + 1); }} className="h-10 w-10 rounded-xl border-white/10 bg-black text-white hover:bg-[#1c1c1c]">
                    <RefreshCw className={cn("h-4 w-4", loadingUrls && "animate-spin")} />
                  </Button>
                  <Button variant="ghost" size="icon" aria-label="Delete album" onClick={() => setConfirmAlbum(album)} className="h-10 w-10 rounded-xl text-destructive hover:bg-destructive/10"><Trash2 className="h-4 w-4" /></Button>
                </div>
              </div>

              <div className="space-y-5 p-5">
                {/* upload */}
                <div className="grid gap-3 md:grid-cols-[1fr_2fr]">
                  <div>
                    <label className="mb-1.5 block text-xs font-bold text-muted-foreground">Group name for new uploads</label>
                    <Input list="portfolio-groups" value={uploadCaption} onChange={(e) => setUploadCaption(e.target.value)} placeholder="e.g. Alara, Bridal, Mehndi" className={field} />
                    <datalist id="portfolio-groups">{groups.map(([g]) => <option key={g} value={g} />)}</datalist>
                    <p className="mt-1.5 text-[11px] text-muted-foreground">Each group becomes a round highlight on your portfolio. Leave empty for “General”.</p>
                  </div>
                  <div
                    onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                    onDragLeave={() => setDragOver(false)}
                    onDrop={(e) => { e.preventDefault(); setDragOver(false); handleFiles(e.dataTransfer.files); }}
                    onClick={() => !uploading && fileInput.current?.click()}
                    role="button" tabIndex={0}
                    onKeyDown={(e) => e.key === "Enter" && !uploading && fileInput.current?.click()}
                    className={cn("flex min-h-[120px] cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-4 text-center transition", dragOver ? "border-primary bg-primary/10" : "border-white/15 bg-black hover:border-primary/60")}
                  >
                    <input ref={fileInput} type="file" multiple accept="image/*,video/*" className="hidden" onChange={(e) => e.target.files && handleFiles(e.target.files)} />
                    {uploading ? (
                      <div className="w-full max-w-xs">
                        <p className="mb-2 flex items-center justify-center gap-2 text-sm font-bold text-white"><Loader2 className="h-4 w-4 animate-spin text-primary" /> Uploading {uploading.done} of {uploading.total}</p>
                        <div className="h-1.5 overflow-hidden rounded-full bg-white/10"><div className="h-full bg-primary transition-all" style={{ width: `${(uploading.done / uploading.total) * 100}%` }} /></div>
                      </div>
                    ) : (
                      <>
                        <UploadCloud className="mb-2 h-7 w-7 text-primary" />
                        <p className="text-sm font-bold text-white">Drop photos and videos here, or click to choose</p>
                        <p className="mt-1 text-[11px] text-muted-foreground">Pictures are optimised (WebP) and a small preview is made. The original is not kept.</p>
                      </>
                    )}
                  </div>
                </div>

                {/* toolbar */}
                {photos.length > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-5">
                    <div className="flex flex-wrap gap-2">
                      <button onClick={() => setGroupFilter(null)} className={cn("rounded-full border px-3.5 py-1.5 text-xs font-bold transition", !groupFilter ? "border-primary bg-primary text-black" : "border-white/15 text-white/70 hover:text-white")}>All ({photos.length})</button>
                      {groups.map(([g, n]) => (
                        <button key={g} onClick={() => setGroupFilter(g)} className={cn("rounded-full border px-3.5 py-1.5 text-xs font-bold capitalize transition", groupFilter === g ? "border-primary bg-primary text-black" : "border-white/15 text-white/70 hover:text-white")}>{g} ({n})</button>
                      ))}
                    </div>
                    <Button size="sm" variant="ghost" onClick={() => { setSelectMode((v) => !v); setPicked(new Set()); }} className={cn("gap-1.5 rounded-lg text-xs font-bold", selectMode ? "bg-white/10 text-white" : "text-muted-foreground hover:text-white")}>
                      <CheckSquare className="h-3.5 w-3.5" /> {selectMode ? "Done" : "Select"}
                    </Button>
                  </div>
                )}

                {selectMode && (
                  <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-primary/30 bg-primary/10 p-3">
                    <span className="text-sm font-bold text-white">{picked.size} selected</span>
                    <Button size="sm" variant="ghost" className="h-8 text-xs font-bold text-white hover:bg-white/10" onClick={() => setPicked(new Set(shown.map((p) => p.key)))}>Select all shown</Button>
                    <div className="ml-auto flex flex-wrap items-center gap-2">
                      <Input list="portfolio-groups" value={moveTo} onChange={(e) => setMoveTo(e.target.value)} placeholder="Move to group…" className={cn(field, "h-8 w-44 text-xs")} />
                      <Button size="sm" disabled={!moveTo.trim() || picked.size === 0} onClick={applyGroup} className="h-8 rounded-lg bg-primary text-xs font-bold text-black">Apply</Button>
                      <Button size="sm" variant="destructive" disabled={picked.size === 0} onClick={() => setConfirmPhotos(Array.from(picked))} className="h-8 gap-1.5 rounded-lg text-xs font-bold"><Trash2 className="h-3.5 w-3.5" /> Delete</Button>
                    </div>
                  </div>
                )}

                {/* grid */}
                {photos.length === 0 ? (
                  <p className="py-10 text-center text-sm italic text-muted-foreground">This album is empty. Upload photos above.</p>
                ) : (
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                    {shown.map((p) => {
                      const vid = isVideoKey(p.key);
                      const src = urlMap[p.thumbKey || p.key];
                      const isCover = album.coverKey ? album.coverKey === p.key : photos[0]?.key === p.key;
                      const isPicked = picked.has(p.key);
                      return (
                        <div key={p.key} className={cn("group relative aspect-[4/5] overflow-hidden rounded-2xl border bg-black transition", isPicked ? "border-primary ring-2 ring-primary/50" : "border-white/10 hover:border-white/30")}>
                          <button type="button" onClick={() => selectMode && togglePick(p.key)} className="absolute inset-0 h-full w-full" aria-label={selectMode ? "Select" : "Photo"}>
                            {!src ? <span className="absolute inset-0 animate-pulse bg-white/5" />
                              : vid ? <video src={urlMap[p.key] || src} className="h-full w-full object-cover" muted preload="metadata" />
                              : <img src={src} alt="" loading="lazy" className={cn("h-full w-full object-cover transition", isPicked && "scale-95 opacity-80")} onError={(e) => (e.currentTarget.style.opacity = "0.15")} />}
                          </button>
                          {vid && <span className="pointer-events-none absolute left-2 top-2 flex items-center gap-1 rounded-md bg-black/70 px-1.5 py-1 text-[10px] font-bold text-white"><Film className="h-3 w-3" /> Video</span>}
                          <span className="pointer-events-none absolute bottom-2 left-2 max-w-[80%] truncate rounded-md bg-black/70 px-2 py-1 text-[10px] font-bold capitalize text-white">{p.caption}</span>
                          {isCover && <span className="pointer-events-none absolute right-2 top-2 flex items-center gap-1 rounded-md bg-primary px-1.5 py-1 text-[10px] font-bold text-black"><Star className="h-3 w-3 fill-black" /> Cover</span>}
                          {!selectMode && (
                            <div className="absolute inset-x-0 top-0 flex justify-end gap-1 bg-gradient-to-b from-black/70 to-transparent p-2 opacity-0 transition group-hover:opacity-100 focus-within:opacity-100">
                              {!vid && !isCover && (
                                <button onClick={() => patchAlbum(album.id, { coverKey: p.key }, "Cover updated")} title="Use as album cover" className="rounded-lg bg-black/70 p-1.5 text-white hover:bg-primary hover:text-black"><Star className="h-4 w-4" /></button>
                              )}
                              <button onClick={() => setConfirmPhotos([p.key])} title="Delete" className="rounded-lg bg-black/70 p-1.5 text-white hover:bg-destructive"><X className="h-4 w-4" /></button>
                            </div>
                          )}
                          {selectMode && <span className={cn("pointer-events-none absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-full border-2", isPicked ? "border-primary bg-primary text-black" : "border-white/70 bg-black/40")}>{isPicked && <CheckSquare className="h-3.5 w-3.5" />}</span>}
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

      {/* sticky save bar for the profile tab */}
      {dirty && (
        <div className="fixed inset-x-0 bottom-0 z-40 flex justify-center px-4 pb-5">
          <div className="flex w-full max-w-xl items-center justify-between gap-4 rounded-2xl border border-primary/40 bg-[#161616]/95 p-3 pl-5 shadow-[0_20px_60px_rgba(0,0,0,0.6)] backdrop-blur-xl">
            <p className="text-sm font-bold text-white">You have unsaved changes</p>
            <div className="flex gap-2">
              <Button variant="ghost" size="sm" onClick={() => setForm(initial)} disabled={saving} className="rounded-lg text-white hover:bg-white/10">Discard</Button>
              <Button size="sm" onClick={saveProfile} disabled={saving} className="gap-2 rounded-lg bg-primary px-5 font-bold text-black">
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save changes
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* confirm: delete album */}
      <AlertDialog open={!!confirmAlbum} onOpenChange={(o) => !o && setConfirmAlbum(null)}>
        <AlertDialogContent className="max-w-sm rounded-2xl border border-white/10 bg-[#111] p-6">
          <AlertDialogHeader>
            <AlertDialogTitle className="font-headline text-lg font-bold text-white">Delete “{confirmAlbum?.name}”?</AlertDialogTitle>
            <AlertDialogDescription className="text-sm text-muted-foreground">
              The album and its {confirmAlbum?.photos?.length || 0} files will be removed from your portfolio and from storage. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="mt-4 flex gap-3">
            <AlertDialogCancel className="h-11 flex-1 rounded-xl border-white/10 font-bold text-white hover:bg-[#222]">Keep album</AlertDialogCancel>
            <AlertDialogAction onClick={deleteAlbum} className="h-11 flex-1 rounded-xl bg-destructive font-bold text-white hover:bg-destructive/90">Delete album</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* confirm: delete photos */}
      <AlertDialog open={!!confirmPhotos} onOpenChange={(o) => !o && setConfirmPhotos(null)}>
        <AlertDialogContent className="max-w-sm rounded-2xl border border-white/10 bg-[#111] p-6">
          <AlertDialogHeader>
            <AlertDialogTitle className="font-headline text-lg font-bold text-white">Delete {confirmPhotos?.length} {confirmPhotos?.length === 1 ? "item" : "items"}?</AlertDialogTitle>
            <AlertDialogDescription className="text-sm text-muted-foreground">They will be removed from this album and from storage. This cannot be undone.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="mt-4 flex gap-3">
            <AlertDialogCancel className="h-11 flex-1 rounded-xl border-white/10 font-bold text-white hover:bg-[#222]">Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={removePhotos} className="h-11 flex-1 rounded-xl bg-destructive font-bold text-white hover:bg-destructive/90">Delete</AlertDialogAction>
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