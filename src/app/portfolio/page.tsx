"use client";

import {
  Phone, Camera, Play, Aperture, ArrowRight, ArrowLeft, ChevronLeft, ChevronRight,
  Image as ImageIcon, Video, Grid, X, Mail, Sparkles, MessageCircle, ArrowUp, CalendarCheck, Images, Menu, Quote,
} from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { useFirestore, useDoc, useCollection } from "@/firebase";
import { doc, collection, query } from "firebase/firestore";
import { useEffect, useState, useMemo, useCallback, useRef, type ReactNode } from "react";
import { refreshPhotoUrls } from "@/app/actions/storage";

/* Palette: wine ink #12080d, plum #1d0f17, champagne gold #d8b46a, ivory #f3e9d8, rose #c98a92 */

const fontCss = `
@import url('https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,400;0,600;0,700;1,400;1,600&family=Jost:wght@300;400;500;600&display=swap');
.hp-serif { font-family: 'Cormorant Garamond', Georgia, serif; }
.hp-sans { font-family: 'Jost', system-ui, sans-serif; }
`;

type PhotoItem = { url: string; thumb: string; w?: number; h?: number };

// Albums follow the order set in the admin panel; hidden albums are skipped.
const sortAlbums = (a: any, b: any) =>
  (a.order ?? 1e9) - (b.order ?? 1e9) || String(a.createdAt || "").localeCompare(String(b.createdAt || ""));

const GRAIN = `url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='160' height='160'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='2' stitchTiles='stitch'/></filter><rect width='100%' height='100%' filter='url(%23n)' opacity='.6'/></svg>")`;

const NAV_IDS = ["home", "gallery", "about", "contact"];
const NAV_LINKS = [
  { href: "#home", label: "Home" },
  { href: "#gallery", label: "Portfolio" },
  { href: "#about", label: "About" },
  { href: "#contact", label: "Contact" },
];

function Reveal({ children, className = "", delay = 0 }: { children: ReactNode; className?: string; delay?: number }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setSeen(true); io.disconnect(); } }, { threshold: 0.12 });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return (
    <div ref={ref} style={{ transitionDelay: `${delay}ms` }}
      className={`transition-all duration-[1100ms] ease-out motion-reduce:transition-none ${seen ? "translate-y-0 opacity-100" : "translate-y-10 opacity-0"} ${className}`}>
      {children}
    </div>
  );
}

// Soft 3D tilt + a gold spotlight that follows the mouse (desktop only, no effect on touch).
function Tilt({ children, className = "" }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement | null>(null);
  return (
    <div
      ref={ref}
      onMouseMove={(e) => {
        const el = ref.current;
        if (!el) return;
        const r = el.getBoundingClientRect();
        const x = (e.clientX - r.left) / r.width;
        const y = (e.clientY - r.top) / r.height;
        el.style.transform = `perspective(900px) rotateY(${(x - 0.5) * 7}deg) rotateX(${(0.5 - y) * 7}deg)`;
        el.style.setProperty("--mx", `${x * 100}%`);
        el.style.setProperty("--my", `${y * 100}%`);
      }}
      onMouseLeave={() => { if (ref.current) ref.current.style.transform = ""; }}
      className={`transition-transform duration-300 ease-out will-change-transform ${className}`}
    >
      {children}
    </div>
  );
}

const Ornament = () => (
  <div className="mx-auto flex items-center justify-center gap-4 text-[#d8b46a]">
    <span className="h-px w-16 bg-gradient-to-r from-transparent to-[#d8b46a]/60" />
    <Sparkles className="h-4 w-4" />
    <span className="h-px w-16 bg-gradient-to-l from-transparent to-[#d8b46a]/60" />
  </div>
);

/* ───────── PREMIUM ADD-ONS ───────── */

// Numbers count up once when they scroll into view. Works with "5+", "200+", "100%".
function CountUp({ value, duration = 1800 }: { value: string | number; duration?: number }) {
  const text = String(value);
  const match = text.match(/^(\D*)(\d+(?:\.\d+)?)(.*)$/);
  const ref = useRef<HTMLSpanElement | null>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!match || !ref.current) return;
    const target = parseFloat(match[2]);
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) { setN(target); return; }
    const io = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return;
      io.disconnect();
      const t0 = performance.now();
      const tick = (t: number) => {
        const p = Math.min(1, (t - t0) / duration);
        setN(target * (1 - Math.pow(1 - p, 4)));
        if (p < 1) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }, { threshold: 0.4 });
    io.observe(ref.current);
    return () => io.disconnect();
  }, [text, duration]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!match) return <>{text}</>;
  return <span ref={ref}>{match[1]}{Math.round(n)}{match[3]}</span>;
}

// Hero name appears letter by letter.
function SplitName({ text }: { text: string }) {
  return (
    <span aria-label={text} className="inline-block">
      {Array.from(text).map((ch, i) => (
        <span key={i} aria-hidden className="hp-letter inline-block" style={{ animationDelay: `${0.7 + i * 0.045}s` }}>
          {ch === " " ? "\u00A0" : ch}
        </span>
      ))}
    </span>
  );
}

// Gold ring that follows the mouse on desktop; grows over links and buttons.
function CursorGlow() {
  const ring = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;
    let x = 0, y = 0, cx = 0, cy = 0, raf = 0, big = false;
    const move = (e: MouseEvent) => { x = e.clientX; y = e.clientY; big = !!(e.target as HTMLElement)?.closest("a,button"); };
    const loop = () => {
      cx += (x - cx) * 0.16; cy += (y - cy) * 0.16;
      if (ring.current) ring.current.style.transform = `translate3d(${cx - 20}px,${cy - 20}px,0) scale(${big ? 1.9 : 1})`;
      raf = requestAnimationFrame(loop);
    };
    window.addEventListener("mousemove", move);
    raf = requestAnimationFrame(loop);
    return () => { window.removeEventListener("mousemove", move); cancelAnimationFrame(raf); };
  }, []);
  return (
    <div ref={ring} aria-hidden
      className="pointer-events-none fixed left-0 top-0 z-[300] hidden h-10 w-10 rounded-full border border-[#d8b46a]/70 mix-blend-difference md:block" />
  );
}

// CTA buttons lean slightly toward the cursor.
function Magnetic({ children, strength = 0.25 }: { children: ReactNode; strength?: number }) {
  const ref = useRef<HTMLDivElement | null>(null);
  return (
    <div ref={ref} className="inline-block transition-transform duration-300 ease-out"
      onMouseMove={(e) => {
        const el = ref.current; if (!el) return;
        const r = el.getBoundingClientRect();
        el.style.transform = `translate(${(e.clientX - r.left - r.width / 2) * strength}px,${(e.clientY - r.top - r.height / 2) * strength}px)`;
      }}
      onMouseLeave={() => { if (ref.current) ref.current.style.transform = ""; }}>
      {children}
    </div>
  );
}

// Which section is on screen, for the nav highlight.
function useScrollSpy(ids: string[], ready: boolean) {
  const [active, setActive] = useState(ids[0]);
  useEffect(() => {
    if (!ready) return;
    const els = ids.map((id) => document.getElementById(id)).filter(Boolean) as HTMLElement[];
    const io = new IntersectionObserver(
      (entries) => entries.forEach((e) => e.isIntersecting && setActive(e.target.id)),
      { rootMargin: "-45% 0px -50% 0px" }
    );
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [ids.join("|"), ready]); // eslint-disable-line react-hooks/exhaustive-deps
  return active;
}

// Phone menu.
function MobileMenu({ links, whatsappHref }: { links: { href: string; label: string }[]; whatsappHref: string }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    document.body.style.overflow = open ? "hidden" : "";
    return () => { document.body.style.overflow = ""; };
  }, [open]);
  return (
    <div className="md:hidden">
      <button onClick={() => setOpen(true)} aria-label="Open menu"
        className="flex h-11 w-11 items-center justify-center rounded-full border border-[#d8b46a]/40 bg-[#12080d]/50 text-[#d8b46a] backdrop-blur">
        <Menu className="h-5 w-5" />
      </button>
      <div className={`fixed inset-0 z-[120] bg-[#12080d]/95 backdrop-blur-2xl transition-all duration-500 ${open ? "visible opacity-100" : "invisible opacity-0"}`}>
        <button onClick={() => setOpen(false)} aria-label="Close menu"
          className="absolute right-5 top-5 flex h-11 w-11 items-center justify-center rounded-full border border-[#f3e9d8]/20 text-[#f3e9d8]">
          <X className="h-5 w-5" />
        </button>
        <nav className="flex h-full flex-col items-center justify-center gap-8">
          {links.map((l, i) => (
            <a key={l.href} href={l.href} onClick={() => setOpen(false)}
              style={{ transitionDelay: open ? `${120 + i * 70}ms` : "0ms" }}
              className={`hp-serif text-5xl font-semibold text-[#f3e9d8] transition-all duration-700 ${open ? "translate-y-0 opacity-100" : "translate-y-6 opacity-0"}`}>
              {l.label}
            </a>
          ))}
          <a href={whatsappHref} target="_blank" rel="noopener noreferrer"
            className="mt-4 rounded-full bg-gradient-to-r from-[#e6c987] to-[#c79c4d] px-9 py-4 font-medium text-[#1d0f17]">
            Book a shoot
          </a>
        </nav>
      </div>
    </div>
  );
}

// Opening curtain: two panels slide apart after "Enter the portfolio".
function Curtain() {
  const [gone, setGone] = useState(false);
  useEffect(() => { const t = setTimeout(() => setGone(true), 1700); return () => clearTimeout(t); }, []);
  if (gone) return null;
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 z-[250] flex">
      <div className="hp-curtain-l h-full w-1/2 bg-[#12080d]" />
      <div className="hp-curtain-r h-full w-1/2 bg-[#12080d]" />
    </div>
  );
}

// Client words. Shows only when the admin adds testimonials: [{ name, event, text }].
function Testimonials({ items }: { items?: { name: string; event?: string; text: string }[] }) {
  const list = Array.isArray(items) ? items.filter((t) => t?.text) : [];
  const [i, setI] = useState(0);
  useEffect(() => {
    if (list.length < 2) return;
    const id = setInterval(() => setI((c) => (c + 1) % list.length), 7000);
    return () => clearInterval(id);
  }, [list.length]);
  if (!list.length) return null;
  return (
    <section className="px-5 py-24 md:px-10 md:py-32">
      <div className="mx-auto max-w-4xl text-center">
        <Quote className="mx-auto h-9 w-9 text-[#d8b46a]/70" />
        <div className="relative mt-8 min-h-[260px] md:min-h-[220px]">
          {list.map((t, k) => (
            <figure key={k} className={`absolute inset-0 transition-all duration-1000 ${k === i ? "translate-y-0 opacity-100" : "pointer-events-none translate-y-4 opacity-0"}`}>
              <blockquote className="hp-serif text-3xl italic leading-snug text-[#f3e9d8] md:text-5xl">{t.text}</blockquote>
              <figcaption className="mt-8 text-sm text-[#d8b46a]">{t.name}{t.event ? `, ${t.event}` : ""}</figcaption>
            </figure>
          ))}
        </div>
        {list.length > 1 && (
          <div className="mt-6 flex justify-center gap-2">
            {list.map((_, k) => (
              <button key={k} onClick={() => setI(k)} aria-label={`Show review ${k + 1}`}
                className={`h-1.5 rounded-full transition-all duration-500 ${k === i ? "w-10 bg-[#d8b46a]" : "w-4 bg-[#f3e9d8]/30"}`} />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

export default function HafashMasterPortfolio() {
  const firestore = useFirestore();

  const [mounted, setMounted] = useState(false);
  const [hasEntered, setHasEntered] = useState(false);
  const [scrolled, setScrolled] = useState(false);

  const [activeAlbum, setActiveAlbum] = useState<string | null>(null);
  const [activeGroup, setActiveGroup] = useState<string | null>(null);
  const [mediaFilter, setMediaFilter] = useState<"all" | "photos" | "videos">("all");
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

  const [albumsWithPhotos, setAlbumsWithPhotos] = useState<any[]>([]);
  const [loadingPhotos, setLoadingPhotos] = useState(true);
  const [albumPhotos, setAlbumPhotos] = useState<any[]>([]);
  const [loadingAlbumPhotos, setLoadingAlbumPhotos] = useState(false);
  const touchX = useRef<number | null>(null);
  const heroBgRef = useRef<HTMLDivElement | null>(null);
  const progressRef = useRef<HTMLDivElement | null>(null);
  const [showTop, setShowTop] = useState(false);
  const [showcase, setShowcase] = useState<{ thumb: string; full: string }[]>([]);
  const [badSlides, setBadSlides] = useState<string[]>([]);
  const [slide, setSlide] = useState(0);

  const activeSection = useScrollSpy(NAV_IDS, hasEntered && !activeAlbum);

  const dataRef = useMemo(() => (firestore ? doc(firestore, "portfolio_data", "master") : null), [firestore]);
  const { data: basicData } = useDoc(dataRef);

  const albumsQuery = useMemo(() => (firestore ? query(collection(firestore, "portfolio_albums")) : null), [firestore]);
  const { data: albums } = useCollection(albumsQuery);

  // Hero / portrait are saved as storage keys (links expire), so fresh links are made here.
  const [freshHero, setFreshHero] = useState("");
  const [freshAbout, setFreshAbout] = useState("");
  useEffect(() => {
    const hk = basicData?.heroImageKey as string | undefined;
    const ak = basicData?.aboutImageKey as string | undefined;
    const keys = [hk, ak].filter(Boolean) as string[];
    if (!keys.length) { setFreshHero(""); setFreshAbout(""); return; }
    let cancelled = false;
    refreshPhotoUrls(keys)
      .then((r) => {
        if (cancelled || !r.success) return;
        setFreshHero(hk ? r.urls[hk] || "" : "");
        setFreshAbout(ak ? r.urls[ak] || "" : "");
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [basicData?.heroImageKey, basicData?.aboutImageKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { setMounted(true); }, []);

  useEffect(() => {
    const onScroll = () => {
      const y = window.scrollY;
      setScrolled(y > 24);
      setShowTop(y > 900);
      const max = document.documentElement.scrollHeight - window.innerHeight;
      if (progressRef.current) progressRef.current.style.transform = `scaleX(${max > 0 ? Math.min(1, y / max) : 0})`;
      if (heroBgRef.current && y < 1400) {
        heroBgRef.current.style.transform = `translate3d(0, ${y * 0.25}px, 0) scale(1.08)`;
      }
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // STEP 1: sirf album covers
  useEffect(() => {
    let cancelled = false;
    async function fetchAlbums() {
      if (!albums) return;
      if (albums.length === 0) { setAlbumsWithPhotos([]); setLoadingPhotos(false); return; }
      setLoadingPhotos(true);
      try {
        const updated = await Promise.all(
          [...albums].filter((a: any) => a.hidden !== true).sort(sortAlbums).map(async (album: any) => {
            const photoItems = Array.isArray(album.photos) ? album.photos : [];
            if (photoItems.length === 0) return { ...album, displayItems: [] };
            const first = photoItems[0];
            // Cards are small, so the small preview is enough.
            const coverPhoto = photoItems.find((p: any) => (typeof p === "string" ? p : p.key) === album.coverKey) ?? first;
            const key = typeof coverPhoto === "string" ? coverPhoto : coverPhoto.thumbKey || coverPhoto.key || "";
            if (!key) return { ...album, displayItems: [] };
            try {
              const res = await refreshPhotoUrls([key]);
              if (res?.success && res?.urls) {
                const url = res.urls[key] || "";
                if (url && url.startsWith("http")) {
                  return { ...album, displayItems: [{ key, url, thumbUrl: url, caption: "Cover" }] };
                }
              }
            } catch (error) { console.error(error); }
            return { ...album, displayItems: [] };
          })
        );
        if (cancelled) return;
        setAlbumsWithPhotos(updated);
      } catch (error) { console.error(error); }
      finally { if (!cancelled) setLoadingPhotos(false); }
    }
    fetchAlbums();
    return () => { cancelled = true; };
  }, [albums]);

  // STEP 2: album khule to uski saari photos
  useEffect(() => {
    if (!activeAlbum) { setAlbumPhotos([]); return; }
    const currentAlbum = albumsWithPhotos.find((a: any) => a.id === activeAlbum);
    if (!currentAlbum) return;
    if (albumPhotos.length > 1 && albumPhotos[0]?.albumId === activeAlbum) return;

    let cancelled = false;
    async function loadAlbumPhotos() {
      setLoadingAlbumPhotos(true);
      try {
        const photoItems = Array.isArray(currentAlbum.photos) ? currentAlbum.photos : [];
        const keys = photoItems.map((p: any) => (typeof p === "string" ? p : p.key || ""));
        const thumbKeys = photoItems.map((p: any) => (typeof p === "string" ? "" : p.thumbKey || ""));
        const validKeys = Array.from(new Set([...keys, ...thumbKeys].filter((k: string) => k.length > 0))) as string[];

        // refreshPhotoUrls accepts at most 300 keys per call, so big albums are split.
        const urls: Record<string, string> = {};
        const chunks: string[][] = [];
        for (let i = 0; i < validKeys.length; i += 250) chunks.push(validKeys.slice(i, i + 250));
        await Promise.all(
          chunks.map(async (c) => {
            try {
              const r = await refreshPhotoUrls(c);
              if (r?.success && r.urls) Object.assign(urls, r.urls);
            } catch (e) { console.error(e); }
          })
        );
        const res = { success: Object.keys(urls).length > 0, urls };
        if (res?.success && res?.urls) {
          const displayItems = photoItems.map((p: any, idx: number) => {
            const key = typeof p === "string" ? p : p.key || "";
            const thumbKey = typeof p === "string" ? null : p.thumbKey || null;
            const caption = typeof p === "string" ? "General" : p.caption || "General";
            return {
              key, albumId: activeAlbum, index: idx, caption,
              w: typeof p === "string" ? 0 : p.w || 0,
              h: typeof p === "string" ? 0 : p.h || 0,
              url: res.urls[key] || "",
              thumbUrl: thumbKey ? res.urls[thumbKey] || res.urls[key] : res.urls[key],
            };
          }).filter((item: any) => item.url && item.url.startsWith("http"));
          if (!cancelled) setAlbumPhotos(displayItems);
        }
      } catch (error) { console.error(error); }
      finally { if (!cancelled) setLoadingAlbumPhotos(false); }
    }
    loadAlbumPhotos();
    return () => { cancelled = true; };
  }, [activeAlbum, albumsWithPhotos]); // eslint-disable-line react-hooks/exhaustive-deps

  const heroImage = freshHero || basicData?.heroImage || "https://images.unsplash.com/photo-1519741497674-611481863552?q=80&w=2070";
  const aboutImage = freshAbout || basicData?.aboutImage || "https://images.unsplash.com/photo-1537633552985-df8429e8048b?q=80&w=1000";
  const bioText = basicData?.bioText || "I don't just take pictures; I curate timeless memories.";
  const whatsapp = basicData?.whatsapp || "923001234567";
  const yearsExperience = basicData?.yearsExperience || "5+";
  const totalWeddings = basicData?.totalWeddings || "200+";
  const projectsCompleted = basicData?.happyClients || "100%";
  const ownerName = basicData?.ownerName || "Hamza Khan";
  const aboutText =
    basicData?.aboutText ||
    "I photograph weddings and celebrations with one goal: that years from now you open the album and feel the day again. Quiet moments, loud laughter and everything in between, kept exactly as it happened.";
  const contactEmail = basicData?.email || "info@hafash.pk";
  const instagramUrl = basicData?.instagram || "";

  const currentAlbum = albumsWithPhotos.find((a: any) => a.id === activeAlbum);

  // Album covers feed the hero slideshow and the photo strip.
  const covers = useMemo(() => {
    const urls = albumsWithPhotos.map((a: any) => a.displayItems?.[0]?.url).filter(Boolean) as string[];
    return Array.from(new Set(urls));
  }, [albumsWithPhotos]);

  // Real photos from ALL albums (not just the 4-5 covers) for the hero and the moving strip.
  useEffect(() => {
    if (!albums || albums.length === 0) return;
    let cancelled = false;

    (async () => {
      const perAlbum = Math.max(4, Math.ceil(40 / albums.length));
      const lists = albums.filter((a: any) => a.hidden !== true).map((album: any) => {
        const items = (Array.isArray(album.photos) ? album.photos : [])
          .map((p: any) => (typeof p === "string" ? { key: p, thumbKey: "" } : { key: p.key || "", thumbKey: p.thumbKey || "" }))
          .filter((p: any) => p.key && !/\.(mp4|webm|ogg|mov|m4v)$/i.test(p.key));
        const step = Math.max(1, Math.floor(items.length / perAlbum));
        const out: { key: string; thumbKey: string }[] = [];
        for (let n = 0, i = 0; n < perAlbum && i < items.length; n++, i += step) out.push(items[i]);
        return out;
      });

      // Round-robin so neighbouring pictures come from different albums.
      const picks: { key: string; thumbKey: string }[] = [];
      for (let i = 0; picks.length < 48; i++) {
        let added = false;
        for (const list of lists) if (list[i]) { picks.push(list[i]); added = true; }
        if (!added) break;
      }
      if (!picks.length) return;

      const keys = Array.from(new Set(picks.flatMap((p) => [p.key, p.thumbKey]).filter(Boolean))) as string[];
      try {
        const res = await refreshPhotoUrls(keys);
        if (cancelled || !res?.success || !res?.urls) return;
        const list = picks
          .map((p) => {
            const full = res.urls[p.key] || "";
            return { full, thumb: (p.thumbKey && res.urls[p.thumbKey]) || full };
          })
          .filter((s) => s.full.startsWith("http"));
        setShowcase(list);
      } catch (error) { console.error(error); }
    })();

    return () => { cancelled = true; };
  }, [albums]);

  const heroSlides = useMemo(
    () =>
      Array.from(new Set([heroImage, ...showcase.slice(0, 6).map((s) => s.full), ...covers]))
        .filter((u) => !badSlides.includes(u))
        .slice(0, 7),
    [heroImage, showcase, covers, badSlides]
  );

  useEffect(() => {
    if (heroSlides.length < 2 || !hasEntered) return;
    const id = setInterval(() => setSlide((s) => (s + 1) % heroSlides.length), 6500);
    return () => clearInterval(id);
  }, [heroSlides.length, hasEntered]);

  const isVideo = useCallback((url: string) => {
    if (!url) return false;
    return /\.(mp4|webm|ogg|mov|m4v)$/i.test(url.split("?")[0].split("#")[0]);
  }, []);

  const visiblePhotos = useMemo<PhotoItem[]>(() => {
    if (!activeAlbum) return [];
    let items = albumPhotos;
    if (activeGroup) items = items.filter((i: any) => i.caption === activeGroup);
    return items
      .filter((i: any) => {
        const u = i.url;
        if (!u || !u.startsWith("http")) return false;
        if (mediaFilter === "videos") return isVideo(u);
        if (mediaFilter === "photos") return !isVideo(u);
        return true;
      })
      .map((i: any) => ({ url: i.url as string, thumb: (i.thumbUrl || i.url) as string, w: i.w || 0, h: i.h || 0 }));
  }, [activeAlbum, activeGroup, albumPhotos, mediaFilter, isVideo]);

  const currentGroups = useMemo((): string[] => {
    if (!albumPhotos) return [];
    const groups: string[] = albumPhotos.map((i: any) => String(i.caption));
    return Array.from(new Set(groups)).filter((g: string) => g !== "General" && g !== "All");
  }, [albumPhotos]);

  const phoneNumber = String(whatsapp).replace(/\D/g, "");
  const whatsappNumber = phoneNumber.startsWith("0") ? `92${phoneNumber.slice(1)}` : phoneNumber;

  /* ======== PORTFOLIO HISTORY / MOBILE BACK (logic unchanged) ======== */
  const HAFASH_HISTORY_KEY = "__hafashPortfolio";

  const getPortfolioHistory = useCallback(() => window.history.state?.[HAFASH_HISTORY_KEY] || null, []);

  const pushPortfolioHistory = useCallback((
    layer: "album" | "group" | "lightbox",
    details: { albumId?: string | null; group?: string | null; index?: number | null }
  ) => {
    const previous = getPortfolioHistory();
    const depth = (typeof previous?.depth === "number" ? previous.depth : 0) + 1;
    window.history.pushState(
      {
        ...(window.history.state || {}),
        [HAFASH_HISTORY_KEY]: {
          layer, depth,
          albumId: details.albumId !== undefined ? details.albumId : activeAlbum,
          group: details.group !== undefined ? details.group : activeGroup,
          index: details.index ?? null,
        },
      },
      ""
    );
  }, [getPortfolioHistory, activeAlbum, activeGroup]);

  useEffect(() => {
    const current = window.history.state?.[HAFASH_HISTORY_KEY];
    if (!current) {
      window.history.replaceState(
        { ...(window.history.state || {}), [HAFASH_HISTORY_KEY]: { layer: "root", depth: 0, albumId: null, group: null, index: null } },
        ""
      );
    }
  }, []);

  const openAlbum = useCallback((albumId: string) => {
    pushPortfolioHistory("album", { albumId, group: null, index: null });
    setActiveAlbum(albumId); setActiveGroup(null); setLightboxIndex(null); setMediaFilter("all");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, [pushPortfolioHistory]);

  const openGroup = useCallback((group: string | null) => {
    if (group === activeGroup) return;
    pushPortfolioHistory("group", { albumId: activeAlbum, group, index: null });
    setActiveGroup(group); setLightboxIndex(null);
  }, [activeGroup, activeAlbum, pushPortfolioHistory]);

  const openLightbox = useCallback((index: number) => {
    pushPortfolioHistory("lightbox", { albumId: activeAlbum, group: activeGroup, index });
    setLightboxIndex(index);
  }, [activeAlbum, activeGroup, pushPortfolioHistory]);

  const closeLightbox = useCallback(() => {
    if (lightboxIndex === null) return;
    const current = getPortfolioHistory();
    if (current?.layer === "lightbox") window.history.back();
    else setLightboxIndex(null);
  }, [lightboxIndex, getPortfolioHistory]);

  const backToAllAlbums = useCallback(() => {
    if (!activeAlbum) return;
    const current = getPortfolioHistory();
    const depth = typeof current?.depth === "number" ? current.depth : 0;
    if (depth > 0) window.history.go(-depth);
    else {
      setLightboxIndex(null); setActiveGroup(null); setActiveAlbum(null);
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }, [activeAlbum, getPortfolioHistory]);

  useEffect(() => {
    const handlePopState = (event: PopStateEvent) => {
      const view = event.state?.[HAFASH_HISTORY_KEY];
      if (!view || view.layer === "root") {
        setLightboxIndex(null); setActiveGroup(null); setActiveAlbum(null);
        window.scrollTo({ top: 0, behavior: "smooth" });
        return;
      }
      setActiveAlbum(view.albumId ?? null);
      setActiveGroup(view.group ?? null);
      setLightboxIndex(view.layer === "lightbox" ? view.index ?? null : null);
      if (view.layer === "album") { setActiveGroup(null); setLightboxIndex(null); }
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);
  /* ======== END HISTORY ======== */

  const showPrevious = useCallback(() => {
    setLightboxIndex((c) => (c === null || visiblePhotos.length === 0 ? c : (c - 1 + visiblePhotos.length) % visiblePhotos.length));
  }, [visiblePhotos.length]);

  const showNext = useCallback(() => {
    setLightboxIndex((c) => (c === null || visiblePhotos.length === 0 ? c : (c + 1) % visiblePhotos.length));
  }, [visiblePhotos.length]);

  const selectedImage = lightboxIndex !== null ? visiblePhotos[lightboxIndex]?.url ?? null : null;

  // Warm up the next pictures so the lightbox changes instantly.
  useEffect(() => {
    if (lightboxIndex === null || visiblePhotos.length === 0) return;
    [1, -1, 2].forEach((d) => {
      const it = visiblePhotos[(lightboxIndex + d + visiblePhotos.length) % visiblePhotos.length];
      if (it && !isVideo(it.url)) { const im = new window.Image(); im.src = it.url; }
    });
  }, [lightboxIndex, visiblePhotos, isVideo]);

  useEffect(() => {
    if (lightboxIndex === null) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeLightbox();
      if (e.key === "ArrowLeft") showPrevious();
      if (e.key === "ArrowRight") showNext();
    };
    window.addEventListener("keydown", onKey);
    return () => { document.body.style.overflow = prev; window.removeEventListener("keydown", onKey); };
  }, [lightboxIndex, showPrevious, showNext, closeLightbox]);

  if (!mounted) return null;

  /* ───────────────────────── INTRO ───────────────────────── */
  if (!hasEntered) {
    return (
      <main className="hp-sans fixed inset-0 z-[200] flex items-center justify-center overflow-hidden bg-[#12080d] text-[#f3e9d8]">
        <style jsx global>{`
          ${fontCss}
          @keyframes hpZoom { from { transform: scale(1.04); } to { transform: scale(1.16); } }
          @keyframes hpRise { from { opacity: 0; transform: translateY(26px); } to { opacity: 1; transform: none; } }
          @keyframes hpLine { from { transform: scaleX(0); } to { transform: scaleX(1); } }
          .hp-rise { animation: hpRise 1.3s cubic-bezier(.2,.7,.2,1) both; }
          .hp-line { animation: hpLine 1.4s .6s cubic-bezier(.2,.7,.2,1) both; transform-origin: center; }
          @media (prefers-reduced-motion: reduce) { .hp-rise, .hp-line { animation: none; } }
        `}</style>

        <img src={heroImage} alt="" className="absolute inset-0 h-full w-full object-cover opacity-50" style={{ animation: "hpZoom 32s ease-in-out infinite alternate" }} />
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(18,8,13,0.25),rgba(18,8,13,0.92)_75%)]" />
        <div className="absolute inset-0 bg-gradient-to-b from-[#12080d]/60 via-transparent to-[#12080d]" />
        <div className="pointer-events-none absolute inset-4 rounded-[2rem] border border-[#d8b46a]/25 md:inset-8" />

        <div className="relative z-10 flex w-full max-w-3xl flex-col items-center px-6 text-center">
          <img src="/hafash-logo.png" alt="Hafash Production" className="hp-rise mb-8 h-24 w-auto object-contain drop-shadow-[0_0_40px_rgba(216,180,106,0.45)] md:h-36" />
          <h1 className="hp-serif hp-rise text-6xl font-semibold tracking-wide md:text-8xl" style={{ animationDelay: ".2s" }}>
            Hafash Production
          </h1>
          <div className="hp-line my-8 h-px w-40 bg-gradient-to-r from-transparent via-[#d8b46a] to-transparent" />
          <p className="hp-serif hp-rise text-xl italic text-[#f3e9d8]/75 md:text-2xl" style={{ animationDelay: ".5s" }}>
            Wedding and event photography, made to be kept for a lifetime.
          </p>
          <Button
            onClick={() => setHasEntered(true)}
            className="hp-rise group mt-12 h-14 rounded-full bg-gradient-to-r from-[#e6c987] to-[#c79c4d] px-10 text-base font-medium text-[#1d0f17] shadow-[0_18px_50px_rgba(216,180,106,0.35)] transition hover:scale-[1.03] hover:shadow-[0_22px_60px_rgba(216,180,106,0.5)]"
            style={{ animationDelay: ".8s" }}
          >
            Enter the portfolio
            <ArrowRight className="ml-3 h-4 w-4 transition-transform group-hover:translate-x-1.5" />
          </Button>
        </div>
      </main>
    );
  }

  /* ───────────────────────── MAIN ───────────────────────── */
  const stats = [
    { icon: Camera, value: yearsExperience, label: "Years behind the lens" },
    { icon: ImageIcon, value: totalWeddings, label: "Weddings covered" },
    { icon: Sparkles, value: projectsCompleted, label: "Happy clients" },
  ];

  return (
    <main className="hp-sans relative min-h-screen overflow-x-hidden bg-[#12080d] pb-0 text-[#f3e9d8] selection:bg-[#d8b46a] selection:text-[#1d0f17]">
      <style jsx global>{`
        ${fontCss}
        html { scroll-behavior: smooth; scroll-padding-top: 90px; }
        @keyframes hpFade { from { opacity: 0; } to { opacity: 1; } }
        @keyframes hpSpin { to { transform: rotate(360deg); } }
        @keyframes hpKen { from { transform: scale(1.02); } to { transform: scale(1.14) translate(-1%, -1%); } }
        @keyframes hpMarq { to { transform: translateX(-50%); } }
        @keyframes hpLetter { to { opacity: 1; transform: none; } }
        @keyframes hpCurL { to { transform: translateX(-101%); } }
        @keyframes hpCurR { to { transform: translateX(101%); } }
        @keyframes hpShim { to { background-position: -200% 0; } }
        .hp-marquee { display: flex; width: max-content; gap: 1rem; animation: hpMarq 70s linear infinite; }
        .hp-marquee.rev { animation-direction: reverse; animation-duration: 85s; }
        .hp-marq-wrap:hover .hp-marquee { animation-play-state: paused; }
        .hp-fade { animation: hpFade .8s ease-out both; }
        .hp-gold-text { background: linear-gradient(120deg,#f1dba3,#d8b46a 45%,#b98b3e); -webkit-background-clip: text; background-clip: text; color: transparent; }
        .hp-shimmer { background: linear-gradient(110deg,#b98b3e,#f1dba3,#d8b46a,#f1dba3,#b98b3e); background-size: 200% 100%; -webkit-background-clip: text; background-clip: text; color: transparent; animation: hpShim 6s linear infinite; }
        .hp-letter { opacity: 0; transform: translateY(40px) rotate(3deg); animation: hpLetter 1s cubic-bezier(.2,.7,.2,1) forwards; }
        .hp-curtain-l { animation: hpCurL 1.3s .15s cubic-bezier(.77,0,.18,1) forwards; }
        .hp-curtain-r { animation: hpCurR 1.3s .15s cubic-bezier(.77,0,.18,1) forwards; }
        .hp-scroll::-webkit-scrollbar { height: 4px; }
        .hp-scroll::-webkit-scrollbar-thumb { background: rgba(216,180,106,.5); border-radius: 20px; }
        @media (hover: hover) and (pointer: fine) { body { cursor: auto; } }
        @media (prefers-reduced-motion: reduce) {
          .hp-fade, .hp-marquee, .hp-shimmer, .hp-curtain-l, .hp-curtain-r { animation: none; }
          .hp-letter { opacity: 1; transform: none; animation: none; }
        }
      `}</style>

      <Curtain />
      <CursorGlow />

      {/* ambient background */}
      <div className="pointer-events-none fixed inset-0 z-0">
        <img src="https://i.postimg.cc/4yyH6jMt/Whats-App-Image-2026-11-07-at-2-30-38-AM.jpg" alt="" className="h-full w-full object-cover opacity-[0.16]" />
        <div className="absolute inset-0 bg-[#12080d]/85" />
        <div className="absolute inset-0 opacity-[0.07] mix-blend-overlay" style={{ backgroundImage: GRAIN }} />
        <div className="absolute -right-40 -top-40 h-[34rem] w-[34rem] rounded-full bg-[#c98a92]/15 blur-[120px]" />
        <div className="absolute -left-40 top-1/3 h-[30rem] w-[30rem] rounded-full bg-[#d8b46a]/10 blur-[120px]" />
      </div>

      <div className="relative z-10">
        <div className="pointer-events-none fixed inset-x-0 top-0 z-[60] h-[3px]">
          <div ref={progressRef} className="h-full origin-left bg-gradient-to-r from-[#c98a92] via-[#d8b46a] to-[#f1dba3]" style={{ transform: "scaleX(0)" }} />
        </div>

        {/* NAV */}
        <nav className={`fixed inset-x-0 top-0 z-50 transition-all duration-500 ${scrolled ? "border-b border-[#d8b46a]/15 bg-[#12080d]/80 py-3 backdrop-blur-xl" : "py-6"}`}>
          <div className="mx-auto flex max-w-[1500px] items-center justify-between px-5 md:px-10">
            <button onClick={() => (activeAlbum ? backToAllAlbums() : window.scrollTo({ top: 0, behavior: "smooth" }))} className="flex items-center gap-3">
              <img src="/hafash-logo.png" alt="Hafash" className="h-10 w-10 object-contain md:h-11 md:w-11" />
              <span className="hp-serif text-2xl font-semibold tracking-wide md:text-[1.7rem]">Hafash <span className="hp-shimmer italic">Production</span></span>
            </button>

            <div className="hidden items-center gap-9 text-sm text-[#f3e9d8]/70 md:flex">
              {NAV_LINKS.map((l) => {
                const on = !activeAlbum && activeSection === l.href.slice(1);
                return (
                  <Link key={l.href} href={l.href} className={`relative py-1 transition hover:text-[#d8b46a] ${on ? "text-[#d8b46a]" : ""}`}>
                    {l.label}
                    <span className={`absolute inset-x-0 -bottom-0.5 h-px origin-left bg-[#d8b46a] transition-transform duration-500 ${on ? "scale-x-100" : "scale-x-0"}`} />
                  </Link>
                );
              })}
              <a href={`https://wa.me/${whatsappNumber}`} target="_blank" rel="noopener noreferrer"
                className="rounded-full border border-[#d8b46a]/50 px-5 py-2 text-[#d8b46a] transition hover:bg-[#d8b46a] hover:text-[#1d0f17]">
                Book a shoot
              </a>
            </div>

            <MobileMenu links={NAV_LINKS} whatsappHref={`https://wa.me/${whatsappNumber}`} />
          </div>
        </nav>

        {/* HERO: full-bleed slideshow of the best work */}
        {!activeAlbum && (
          <>
            <section id="home" className="relative flex min-h-[100svh] items-end overflow-hidden">
              <div ref={heroBgRef} className="absolute inset-0 will-change-transform">
                {heroSlides.map((src, i) => (
                  <img
                    key={src}
                    src={src}
                    alt=""
                    loading={i === 0 ? "eager" : "lazy"}
                    onError={() => setBadSlides((b) => (b.includes(src) ? b : [...b, src]))}
                    className="absolute inset-0 h-full w-full object-cover transition-opacity duration-[2200ms]"
                    style={{ opacity: i === slide % (heroSlides.length || 1) ? 1 : 0, animation: i === slide % (heroSlides.length || 1) ? "hpKen 14s ease-out both" : undefined }}
                  />
                ))}
              </div>
              <div className="absolute inset-0 bg-gradient-to-t from-[#12080d] via-[#12080d]/55 to-[#12080d]/25" />
              <div className="absolute inset-0 bg-gradient-to-r from-[#12080d]/85 via-[#12080d]/25 to-transparent" />
              <div className="absolute inset-0 opacity-[0.09] mix-blend-overlay" style={{ backgroundImage: GRAIN }} />
              <div className="pointer-events-none absolute inset-4 rounded-[2rem] border border-[#d8b46a]/20 md:inset-8" />

              <div className="relative mx-auto w-full max-w-[1500px] px-6 pb-44 pt-40 md:px-14 md:pb-48">
                <div className="max-w-3xl">
                  <p className="hp-fade mb-5 flex items-center gap-4 text-sm text-[#e6c987]" style={{ animationDelay: "1.2s" }}>
                    <span className="h-px w-12 bg-[#d8b46a]" /> Wedding and event photographer
                  </p>
                  <h1 className="hp-serif text-[4.2rem] font-semibold leading-[0.92] drop-shadow-[0_10px_40px_rgba(0,0,0,0.6)] sm:text-8xl lg:text-[9.5rem]">
                    <SplitName text={ownerName} />
                  </h1>
                  <p className="hp-serif hp-fade mt-7 max-w-xl text-xl italic leading-relaxed text-[#f3e9d8]/80 md:text-3xl" style={{ animationDelay: "1.6s" }}>{bioText}</p>
                  <div className="hp-fade mt-10 flex flex-col gap-4 sm:flex-row" style={{ animationDelay: "2s" }}>
                    <Magnetic>
                      <a href={`https://wa.me/${whatsappNumber}`} target="_blank" rel="noopener noreferrer" className="block">
                        <Button className="h-14 w-full rounded-full bg-gradient-to-r from-[#e6c987] to-[#c79c4d] px-9 font-medium text-[#1d0f17] shadow-[0_16px_44px_rgba(216,180,106,0.35)] transition hover:scale-[1.03] sm:w-auto">
                          <Phone className="mr-2 h-4 w-4" /> Book your shoot
                        </Button>
                      </a>
                    </Magnetic>
                    <Link href="#gallery">
                      <Button variant="outline" className="h-14 w-full rounded-full border-[#f3e9d8]/30 bg-[#12080d]/30 px-9 font-medium text-[#f3e9d8] backdrop-blur hover:bg-[#f3e9d8]/10 sm:w-auto">
                        View portfolio
                      </Button>
                    </Link>
                  </div>
                </div>
              </div>

              {/* glass stats bar + slide dots */}
              <div className="absolute inset-x-0 bottom-0 z-10 px-4 pb-6 md:px-14 md:pb-10">
                <div className="mx-auto flex max-w-[1500px] flex-col gap-4 md:flex-row md:items-end md:justify-between">
                  <dl className="grid grid-cols-3 divide-x divide-[#d8b46a]/25 rounded-3xl border border-[#d8b46a]/25 bg-[#12080d]/55 px-2 py-4 backdrop-blur-xl md:min-w-[560px]">
                    {stats.map(({ icon: Icon, value, label }) => (
                      <div key={label} className="px-3 text-center md:px-6 md:text-left">
                        <Icon className="mx-auto mb-1 h-4 w-4 text-[#d8b46a] md:mx-0" />
                        <dt className="hp-serif hp-gold-text text-3xl font-semibold md:text-4xl"><CountUp value={value} /></dt>
                        <dd className="mt-0.5 text-[11px] leading-snug text-[#f3e9d8]/60 md:text-xs">{label}</dd>
                      </div>
                    ))}
                  </dl>
                  {heroSlides.length > 1 && (
                    <div className="flex items-center justify-center gap-2 md:pb-4">
                      {heroSlides.map((_, i) => (
                        <button key={i} onClick={() => setSlide(i)} aria-label={`Show photo ${i + 1}`}
                          className={`h-1.5 rounded-full transition-all duration-500 ${i === slide % (heroSlides.length || 1) ? "w-10 bg-[#d8b46a]" : "w-4 bg-[#f3e9d8]/30 hover:bg-[#f3e9d8]/60"}`} />
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </section>

            {/* Moving strip of recent work */}
            {(covers.length > 0 || showcase.length > 0) && (
              <section className="hp-marq-wrap overflow-hidden border-y border-[#d8b46a]/10 bg-[#12080d]/70 py-8 backdrop-blur-sm" aria-hidden>
                {[false, true].map((reverse) => {
                  const pool = showcase.length >= 6 ? showcase.map((s) => s.thumb) : covers;
                  const half = pool.filter((_, i) => i % 2 === (reverse ? 1 : 0));
                  const own = half.length ? half : pool;
                  const row = Array.from({ length: Math.max(1, Math.ceil(10 / own.length)) }).flatMap(() => own);
                  return (
                    <div key={String(reverse)} className={`hp-marquee ${reverse ? "rev mt-4" : ""}`}>
                      {[...row, ...row].map((src, i) => (
                        <img key={i} src={src} alt="" loading="lazy" onError={(e) => { e.currentTarget.style.display = "none"; }}
                          className="h-44 w-32 shrink-0 rounded-2xl object-cover opacity-80 ring-1 ring-[#d8b46a]/15 md:h-60 md:w-44" />
                      ))}
                    </div>
                  );
                })}
              </section>
            )}
          </>
        )}

        {/* COLLECTIONS */}
        {!activeAlbum && (
          <section id="gallery" className="border-t border-[#d8b46a]/10 py-20 md:py-28">
            <div className="mx-auto max-w-[1500px] px-5 md:px-10">
              <div className="mb-14 text-center">
                <Ornament />
                <h2 className="hp-serif mt-6 text-5xl font-semibold md:text-7xl">Our collections</h2>
                <p className="mx-auto mt-4 max-w-md text-[#f3e9d8]/60">Pick a collection to see the full story of the day.</p>
              </div>

              {loadingPhotos ? (
                <div className="grid grid-cols-2 gap-4 md:grid-cols-4 md:gap-6">
                  {Array.from({ length: 4 }).map((_, i) => (
                    <div key={i} className="aspect-[3/4] animate-pulse rounded-3xl bg-[#f3e9d8]/[0.06]" />
                  ))}
                </div>
              ) : albumsWithPhotos.length === 0 ? (
                <p className="rounded-3xl border border-[#d8b46a]/15 p-12 text-center text-[#f3e9d8]/60">Collections are being prepared. Please check back soon.</p>
              ) : (
                <div className="grid auto-rows-[minmax(0,1fr)] grid-cols-2 gap-4 md:grid-cols-4 md:gap-6">
                  {albumsWithPhotos.map((album: any, index: number) => (
                    <Reveal key={album.id || index} delay={Math.min(index, 6) * 90} className={index === 0 ? "col-span-2 row-span-2" : ""}>
                    <Tilt className="h-full">
                    <button
                      onClick={() => openAlbum(album.id)}
                      className={`group relative h-full w-full overflow-hidden rounded-3xl border border-[#d8b46a]/15 bg-[#1d0f17] text-left transition-colors duration-500 hover:border-[#d8b46a]/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#d8b46a] ${
                        index === 0 ? "aspect-[4/5] md:aspect-auto md:min-h-[640px]" : "aspect-[3/4]"
                      }`}
                    >
                      {album.displayItems?.[0]?.url ? (
                        <img src={album.displayItems[0].url} alt={album.name || "Collection"} loading="lazy"
                          className="absolute inset-0 h-full w-full object-cover transition-transform duration-[1.4s] ease-out group-hover:scale-[1.07]" />
                      ) : (
                        <div className="absolute inset-0 flex items-center justify-center"><Camera className="h-12 w-12 text-[#d8b46a]/40" /></div>
                      )}
                      <div className="absolute inset-0 bg-gradient-to-t from-[#12080d] via-[#12080d]/30 to-transparent" />
                      <span className="pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-500 group-hover:opacity-100"
                        style={{ background: "radial-gradient(420px circle at var(--mx,50%) var(--my,50%), rgba(216,180,106,0.2), transparent 60%)" }} />
                      <div className="absolute inset-x-0 bottom-0 p-5 md:p-7">
                        <p className={`hp-serif font-semibold capitalize leading-tight ${index === 0 ? "text-4xl md:text-6xl" : "text-2xl md:text-3xl"}`}>{album.name || "Collection"}</p>
                        <div className="mt-3 flex items-center gap-3 text-sm text-[#d8b46a]">
                          <span>{album.photos?.length || 0} photos and videos</span>
                          <span className="h-px w-8 bg-[#d8b46a]/60 transition-all duration-500 group-hover:w-16" />
                          <ArrowRight className="h-4 w-4 -translate-x-1 opacity-0 transition-all duration-500 group-hover:translate-x-0 group-hover:opacity-100" />
                        </div>
                      </div>
                    </button>
                    </Tilt>
                    </Reveal>
                  ))}
                </div>
              )}
            </div>
          </section>
        )}

        {/* ALBUM VIEW */}
        {activeAlbum && (
          <section className="mx-auto max-w-[1500px] px-5 pb-20 pt-32 md:px-10 md:pt-40">
            <div className="hp-fade">
              <div className="relative mb-12 overflow-hidden rounded-[2rem] border border-[#d8b46a]/25 bg-[#1d0f17]">
                {currentAlbum?.displayItems?.[0]?.url && (
                  <img src={currentAlbum.displayItems[0].url} alt="" className="absolute inset-0 h-full w-full object-cover" style={{ animation: "hpKen 20s ease-out both" }} />
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-[#12080d] via-[#12080d]/60 to-[#12080d]/40" />
                <div className="absolute inset-0 opacity-[0.09] mix-blend-overlay" style={{ backgroundImage: GRAIN }} />
                <div className="relative flex min-h-[340px] flex-col items-center justify-center px-6 py-16 text-center md:min-h-[480px]">
                  <button onClick={backToAllAlbums}
                    className="mb-8 inline-flex items-center gap-2 rounded-full border border-[#d8b46a]/40 bg-[#12080d]/40 px-6 py-3 text-sm text-[#e6c987] backdrop-blur transition hover:bg-[#d8b46a]/15">
                    <ArrowLeft className="h-4 w-4" /> All collections
                  </button>
                  <h1 className="hp-serif text-6xl font-semibold capitalize drop-shadow-[0_10px_40px_rgba(0,0,0,0.6)] md:text-9xl">{currentAlbum?.name}</h1>
                  <div className="mt-5"><Ornament /></div>
                  <p className="mt-4 text-[#f3e9d8]/70">
                    {loadingAlbumPhotos ? "Loading the collection…" : `${visiblePhotos.length} ${visiblePhotos.length === 1 ? "item" : "items"}`}
                  </p>
                </div>
              </div>

              {currentGroups.length > 0 && (
                <div className="hp-scroll mb-10 flex gap-6 overflow-x-auto pb-4 md:justify-center md:gap-8">
                  {[null, ...currentGroups].map((group, i) => {
                    const active = (group ?? null) === activeGroup;
                    const first = group ? albumPhotos.find((item: any) => item.caption === group && item.thumbUrl) : null;
                    return (
                      <button key={i} onClick={() => openGroup(group)} className="group flex shrink-0 flex-col items-center gap-3">
                        <span className={`rounded-full p-[3px] transition-all duration-300 ${active ? "scale-105 bg-gradient-to-tr from-[#f1dba3] via-[#d8b46a] to-[#c98a92] shadow-[0_0_28px_rgba(216,180,106,0.35)]" : "bg-[#f3e9d8]/15 group-hover:bg-[#f3e9d8]/30"}`}>
                          <span className="relative flex h-20 w-20 items-center justify-center overflow-hidden rounded-full border-[3px] border-[#12080d] bg-[#1d0f17] md:h-24 md:w-24">
                            {group ? (
                              first?.thumbUrl ? <img src={first.thumbUrl} alt={group} className="h-full w-full object-cover" /> : <span className="text-xs text-[#f3e9d8]/50">No image</span>
                            ) : (
                              <ImageIcon className={`h-8 w-8 ${active ? "text-[#d8b46a]" : "text-[#f3e9d8]/50"}`} />
                            )}
                          </span>
                        </span>
                        <span className={`hp-serif text-lg font-semibold capitalize ${active ? "text-[#d8b46a]" : "text-[#f3e9d8]/65"}`}>{group ?? "All work"}</span>
                      </button>
                    );
                  })}
                </div>
              )}

              <div className="mx-auto mb-12 flex w-fit gap-1 rounded-full border border-[#d8b46a]/20 bg-[#1d0f17]/70 p-1 backdrop-blur">
                {([["all", "All", Grid], ["photos", "Photos", ImageIcon], ["videos", "Videos", Video]] as const).map(([key, label, Icon]) => (
                  <button key={key} onClick={() => setMediaFilter(key)}
                    className={`flex items-center gap-2 rounded-full px-5 py-2 text-sm transition ${mediaFilter === key ? "bg-[#d8b46a] font-medium text-[#1d0f17]" : "text-[#f3e9d8]/60 hover:text-[#f3e9d8]"}`}>
                    <Icon className="h-4 w-4" /> {label}
                  </button>
                ))}
              </div>

              {loadingAlbumPhotos ? (
                <div className="columns-2 gap-3 md:columns-3 md:gap-4 lg:columns-4">
                  {Array.from({ length: 8 }).map((_, i) => (
                    <div key={i} className={`mb-3 animate-pulse break-inside-avoid rounded-2xl bg-[#f3e9d8]/[0.06] md:mb-4 ${i % 3 === 0 ? "aspect-[3/4]" : i % 3 === 1 ? "aspect-square" : "aspect-[4/5]"}`} />
                  ))}
                </div>
              ) : visiblePhotos.length === 0 ? (
                <p className="rounded-3xl border border-[#d8b46a]/15 p-12 text-center text-[#f3e9d8]/60">Nothing here yet. Try another filter.</p>
              ) : (
                <div className="columns-2 gap-3 md:columns-3 md:gap-4 lg:columns-4">
                  {visiblePhotos.map((media, index) => (
                    <button key={`${media.url}-${index}`} onClick={() => openLightbox(index)}
                      className="group relative mb-3 block w-full break-inside-avoid overflow-hidden rounded-2xl bg-[#1d0f17] ring-1 ring-[#d8b46a]/10 transition hover:ring-[#d8b46a]/50 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#d8b46a] md:mb-4">
                      {isVideo(media.url) ? (
                        <div className="relative aspect-video w-full">
                          <video src={media.url} className="h-full w-full object-cover" muted playsInline preload="metadata" />
                          <div className="absolute inset-0 flex items-center justify-center bg-[#12080d]/30">
                            <span className="flex h-12 w-12 items-center justify-center rounded-full border border-[#f3e9d8]/50 bg-[#12080d]/50 backdrop-blur"><Play className="ml-0.5 h-5 w-5 fill-[#f3e9d8] text-[#f3e9d8]" /></span>
                          </div>
                        </div>
                      ) : (
                        <img src={media.thumb} alt="Portfolio photo" loading={index < 8 ? "eager" : "lazy"} decoding="async"
                          style={media.w && media.h ? { aspectRatio: `${media.w} / ${media.h}` } : undefined}
                          onError={(e) => {
                            const el = e.currentTarget;
                            if (el.src !== media.url) el.src = media.url;
                            else el.closest("button")!.style.display = "none";
                          }}
                          className="block h-auto w-full object-cover transition-transform duration-[1.2s] ease-out group-hover:scale-[1.04]" />
                      )}
                      <span className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#12080d]/50 to-transparent opacity-0 transition-opacity duration-500 group-hover:opacity-100" />
                    </button>
                  ))}
                </div>
              )}
            </div>
          </section>
        )}

        {/* HOW IT WORKS */}
        {!activeAlbum && (
          <section className="px-5 py-24 md:px-10 md:py-32">
            <div className="mx-auto max-w-6xl">
              <div className="mb-14 text-center">
                <Ornament />
                <h2 className="hp-serif mt-6 text-5xl font-semibold md:text-6xl">From booking to your private gallery</h2>
              </div>
              <div className="grid gap-5 md:grid-cols-3">
                {[
                  { icon: CalendarCheck, title: "Pick your date", text: "Message us on WhatsApp with the date and the type of event. We confirm availability and the package." },
                  { icon: Camera, title: "We cover your day", text: "Relax and enjoy it. We photograph the big moments and the quiet ones in between." },
                  { icon: Images, title: "Get your online gallery", text: "Your photos arrive in a private gallery where you can view, favourite, download and share them with family." },
                ].map(({ icon: Icon, title, text }, i) => (
                  <Reveal key={title} delay={i * 130}>
                    <div className="relative h-full overflow-hidden rounded-3xl border border-[#d8b46a]/20 bg-gradient-to-b from-[#2a1320]/80 to-[#1d0f17]/80 p-8 backdrop-blur transition-colors duration-500 hover:border-[#d8b46a]/50">
                      <span className="hp-serif pointer-events-none absolute -right-2 -top-6 text-[8rem] font-semibold leading-none text-[#d8b46a]/[0.08]">{i + 1}</span>
                      <span className="relative flex h-12 w-12 items-center justify-center rounded-2xl bg-[#d8b46a]/15 ring-1 ring-[#d8b46a]/40"><Icon className="h-5 w-5 text-[#d8b46a]" /></span>
                      <h3 className="hp-serif relative mt-6 text-3xl font-semibold">{title}</h3>
                      <p className="relative mt-3 leading-relaxed text-[#f3e9d8]/65">{text}</p>
                    </div>
                  </Reveal>
                ))}
              </div>
            </div>
          </section>
        )}

        {/* TESTIMONIALS (only when added in admin: basicData.testimonials) */}
        {!activeAlbum && <Testimonials items={basicData?.testimonials} />}

        {/* ABOUT */}
        <section id="about" className="border-t border-[#d8b46a]/10 bg-[#1d0f17]/60 px-5 py-24 backdrop-blur-sm md:px-10 md:py-32">
          <div className="mx-auto grid max-w-5xl items-center gap-12 md:grid-cols-[0.8fr_1.2fr] md:gap-20">
            <div className="relative mx-auto w-full max-w-[320px]">
              <div className="absolute -inset-3 rounded-[2rem] border border-[#d8b46a]/25" />
              <img src={aboutImage} alt={ownerName} className="relative aspect-[4/5] w-full rounded-[1.6rem] object-cover" loading="lazy" />
            </div>
            <div>
              <h2 className="hp-serif text-5xl font-semibold md:text-6xl">The person behind the camera</h2>
              <p className="mt-6 max-w-xl whitespace-pre-line text-lg leading-relaxed text-[#f3e9d8]/65">
                {aboutText}
              </p>
            </div>
          </div>
        </section>

        {/* CONTACT */}
        <section id="contact" className="px-5 py-24 md:px-10 md:py-32">
          <div className="relative mx-auto max-w-4xl overflow-hidden rounded-[2.5rem] border border-[#d8b46a]/30 bg-gradient-to-br from-[#2a1320] via-[#1d0f17] to-[#12080d] p-10 text-center shadow-[0_40px_120px_rgba(0,0,0,0.5)] md:p-16">
            <div className="pointer-events-none absolute -right-20 -top-20 h-64 w-64 rounded-full bg-[#d8b46a]/15 blur-[80px]" />
            <h2 className="hp-serif relative text-5xl font-semibold md:text-6xl">Let's plan your day</h2>
            <p className="relative mx-auto mt-5 max-w-lg text-lg text-[#f3e9d8]/65">Tell me the date and the type of event. I will reply with availability and packages.</p>
            <div className="relative mt-10 flex flex-col items-center justify-center gap-4 sm:flex-row">
              <Magnetic>
                <a href={`https://wa.me/${whatsappNumber}`} target="_blank" rel="noopener noreferrer">
                  <Button className="h-14 rounded-full bg-gradient-to-r from-[#e6c987] to-[#c79c4d] px-9 font-medium text-[#1d0f17] shadow-[0_16px_44px_rgba(216,180,106,0.3)] hover:scale-[1.03]">
                    <Phone className="mr-2 h-5 w-5" /> Message on WhatsApp
                  </Button>
                </a>
              </Magnetic>
              <a href={`mailto:${contactEmail}`}>
                <Button variant="outline" className="h-14 rounded-full border-[#f3e9d8]/25 bg-transparent px-9 font-medium text-[#f3e9d8] hover:bg-[#f3e9d8]/10">
                  <Mail className="mr-2 h-5 w-5" /> Send an email
                </Button>
              </a>
              {instagramUrl && (
                <a href={instagramUrl} target="_blank" rel="noopener noreferrer">
                  <Button variant="outline" className="h-14 rounded-full border-[#f3e9d8]/25 bg-transparent px-9 font-medium text-[#f3e9d8] hover:bg-[#f3e9d8]/10">
                    <Camera className="mr-2 h-5 w-5" /> Instagram
                  </Button>
                </a>
              )}
            </div>
          </div>
        </section>

        <footer className="border-t border-[#d8b46a]/10 px-5 py-10 text-center text-sm text-[#f3e9d8]/45">
          © {new Date().getFullYear()} Hafash Production. All rights reserved.
        </footer>

        {!selectedImage && (
          <div className="fixed bottom-5 right-5 z-[70] flex flex-col items-center gap-3 md:bottom-8 md:right-8">
            {showTop && (
              <button onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })} aria-label="Back to top"
                className="flex h-11 w-11 items-center justify-center rounded-full border border-[#d8b46a]/40 bg-[#12080d]/70 text-[#d8b46a] backdrop-blur-md transition hover:bg-[#d8b46a] hover:text-[#1d0f17]">
                <ArrowUp className="h-5 w-5" />
              </button>
            )}
            <a href={`https://wa.me/${whatsappNumber}`} target="_blank" rel="noopener noreferrer" aria-label="Chat on WhatsApp"
              className="relative flex h-14 w-14 items-center justify-center rounded-full bg-gradient-to-br from-[#e6c987] to-[#c79c4d] text-[#1d0f17] shadow-[0_12px_40px_rgba(216,180,106,0.45)] transition hover:scale-110">
              <span className="absolute inset-0 animate-ping rounded-full bg-[#d8b46a]/30 motion-reduce:animate-none [animation-duration:2.8s]" />
              <MessageCircle className="relative h-6 w-6" />
            </a>
          </div>
        )}

        {/* LIGHTBOX */}
        {selectedImage && (
          <div
            className="fixed inset-0 z-[150] flex select-none items-center justify-center bg-[#0b0408]/95 p-4 backdrop-blur-2xl"
            onClick={closeLightbox}
            onContextMenu={(e) => e.preventDefault()}
            onTouchStart={(e) => { touchX.current = e.touches.length === 1 ? e.touches[0].clientX : null; }}
            onTouchEnd={(e) => {
              if (touchX.current === null) return;
              const dx = touchX.current - e.changedTouches[0].clientX;
              touchX.current = null;
              if (Math.abs(dx) > 60) (dx > 0 ? showNext : showPrevious)();
            }}
          >
            <div className="absolute inset-x-0 top-0 z-[160] flex items-center justify-between bg-gradient-to-b from-[#0b0408]/90 to-transparent p-4 md:p-8">
              <span className="rounded-full border border-[#d8b46a]/25 bg-[#12080d]/60 px-4 py-2 text-sm text-[#f3e9d8]/85 backdrop-blur-md">
                {(lightboxIndex ?? 0) + 1} of {visiblePhotos.length}
              </span>
              <button onClick={(e) => { e.stopPropagation(); closeLightbox(); }} aria-label="Close"
                className="flex h-11 w-11 items-center justify-center rounded-full border border-[#f3e9d8]/20 bg-[#12080d]/60 text-[#f3e9d8] transition hover:bg-[#d8b46a] hover:text-[#1d0f17]">
                <X className="h-5 w-5" />
              </button>
            </div>

            {visiblePhotos.length > 1 && (
              <button onClick={(e) => { e.stopPropagation(); showPrevious(); }} aria-label="Previous"
                className="absolute left-3 top-1/2 z-[160] flex h-12 w-12 -translate-y-1/2 items-center justify-center rounded-full border border-[#f3e9d8]/20 bg-[#12080d]/60 text-[#f3e9d8] backdrop-blur-md transition hover:bg-[#d8b46a] hover:text-[#1d0f17] md:left-8 md:h-14 md:w-14">
                <ChevronLeft className="h-6 w-6 md:h-7 md:w-7" />
              </button>
            )}

            <div className="relative flex max-h-[78vh] max-w-[94vw] items-center justify-center" onClick={(e) => e.stopPropagation()} onContextMenu={(e) => e.preventDefault()}>
              {isVideo(selectedImage) ? (
                <video key={selectedImage} src={selectedImage} controls autoPlay playsInline className="max-h-[78vh] max-w-full rounded-2xl shadow-2xl" />
              ) : (
                <img key={selectedImage} src={selectedImage} alt="Portfolio photo, full size"
                  onError={() => closeLightbox()}
                  className="hp-fade pointer-events-none max-h-[78vh] max-w-full select-none rounded-2xl object-contain shadow-[0_0_120px_rgba(0,0,0,0.8)] ring-1 ring-[#d8b46a]/20" />
              )}
            </div>

            {visiblePhotos.length > 1 && (
              <div className="absolute inset-x-0 bottom-0 z-[160] hidden justify-center p-4 md:flex" onClick={(e) => e.stopPropagation()}>
                <div className="hp-scroll flex max-w-[90vw] gap-2 overflow-x-auto rounded-2xl border border-[#d8b46a]/15 bg-[#12080d]/60 p-2 backdrop-blur-md">
                  {visiblePhotos.map((m, i) =>
                    Math.abs(i - (lightboxIndex ?? 0)) <= 12 && !isVideo(m.url) ? (
                      <button key={i} onClick={() => setLightboxIndex(i)} aria-label={`Photo ${i + 1}`}
                        className={`h-14 w-14 shrink-0 overflow-hidden rounded-lg ring-2 transition ${i === lightboxIndex ? "ring-[#d8b46a]" : "opacity-60 ring-transparent hover:opacity-100"}`}>
                        <img src={m.thumb} alt="" loading="lazy" className="h-full w-full object-cover" />
                      </button>
                    ) : null
                  )}
                </div>
              </div>
            )}

            {visiblePhotos.length > 1 && (
              <button onClick={(e) => { e.stopPropagation(); showNext(); }} aria-label="Next"
                className="absolute right-3 top-1/2 z-[160] flex h-12 w-12 -translate-y-1/2 items-center justify-center rounded-full border border-[#f3e9d8]/20 bg-[#12080d]/60 text-[#f3e9d8] backdrop-blur-md transition hover:bg-[#d8b46a] hover:text-[#1d0f17] md:right-8 md:h-14 md:w-14">
                <ChevronRight className="h-6 w-6 md:h-7 md:w-7" />
              </button>
            )}
          </div>
        )}
      </div>
    </main>
  );
}