'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import {
  Camera, Shield, Heart, Share2, ArrowRight, Check, Sparkles, Gift, HardDrive,
  Award, Video, Upload, Send, Crown, Menu, X, ChevronDown, MessageCircle,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { HAFASH_PLANS } from '@/lib/plans';
import { useUser } from '@/firebase';

const HERO_IMG = 'https://images.unsplash.com/photo-1516035069371-29a1b244cc32?q=80&w=2070&auto=format&fit=crop';

/* ═══════════ CSS: motion + effects ═══════════ */
const CSS = `
@property --a { syntax:'<angle>'; initial-value:0deg; inherits:false; }
@keyframes l-spin { to { --a:360deg; } }
@keyframes l-float { 0%,100%{transform:translateY(0)} 50%{transform:translateY(-12px)} }
@keyframes l-float2 { 0%,100%{transform:translateY(0) rotate(-2deg)} 50%{transform:translateY(10px) rotate(1deg)} }
@keyframes l-aurora { 0%,100%{transform:translate3d(0,0,0) scale(1)} 50%{transform:translate3d(50px,-30px,0) scale(1.2)} }
@keyframes l-dust { 0%{transform:translateY(0) scale(.6);opacity:0} 15%{opacity:.9} 100%{transform:translateY(-110vh) scale(1.2);opacity:0} }
@keyframes l-text { to { background-position:200% center } }
@keyframes l-sweep { 0%{transform:translateX(-120%) skewX(-18deg)} 60%,100%{transform:translateX(260%) skewX(-18deg)} }
@keyframes l-marquee { to { transform:translateX(-50%) } }
@keyframes l-zoom { from{transform:scale(1.05)} to{transform:scale(1.18)} }
@keyframes l-word { from{opacity:0;transform:translateY(40px) rotateX(-40deg);filter:blur(10px)} to{opacity:1;transform:none;filter:none} }
@keyframes l-pulse { 0%,100%{box-shadow:0 0 0 0 hsl(var(--primary)/.5)} 70%{box-shadow:0 0 0 14px hsl(var(--primary)/0)} }
@keyframes l-ring { from{stroke-dashoffset:var(--full)} }
@keyframes l-cue { 0%,100%{transform:translateY(0);opacity:.4} 50%{transform:translateY(8px);opacity:1} }

.l-word { display:inline-block; opacity:0; animation:l-word 1s cubic-bezier(.2,.8,.2,1) forwards; animation-delay:calc(var(--w)*130ms + 250ms); }
.l-gold { background:linear-gradient(100deg,hsl(var(--primary)) 20%,#fff3c4 45%,hsl(var(--primary)) 70%); background-size:200% auto; -webkit-background-clip:text; background-clip:text; color:transparent; animation:l-text 5s linear infinite; }
.l-reveal { opacity:0; transform:translateY(34px); filter:blur(6px); transition:opacity .9s cubic-bezier(.2,.8,.2,1),transform .9s cubic-bezier(.2,.8,.2,1),filter .9s; transition-delay:calc(var(--d,0)*90ms); }
.l-reveal.in { opacity:1; transform:none; filter:none; }

.l-card { position:relative; isolation:isolate; }
.l-card::before { content:""; position:absolute; inset:0; border-radius:inherit; pointer-events:none; z-index:1; opacity:0; transition:opacity .4s;
  background:radial-gradient(420px circle at var(--mx,50%) var(--my,50%),hsl(var(--primary)/.16),transparent 45%); }
.l-card::after { content:""; position:absolute; inset:0; border-radius:inherit; pointer-events:none; z-index:2; padding:1px; opacity:0; transition:opacity .4s;
  background:radial-gradient(260px circle at var(--mx,50%) var(--my,50%),hsl(var(--primary)/.75),transparent 60%);
  -webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0); -webkit-mask-composite:xor; mask-composite:exclude; }
.l-card:hover::before,.l-card:hover::after { opacity:1; }

.l-border { position:relative; }
.l-border::before { content:""; position:absolute; inset:-1px; border-radius:inherit; padding:1.5px; pointer-events:none;
  background:conic-gradient(from var(--a),transparent 0 55%,hsl(var(--primary)) 78%,#fff3c4 88%,transparent 100%);
  -webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0); -webkit-mask-composite:xor; mask-composite:exclude; animation:l-spin 5s linear infinite; }

.l-shine { position:relative; overflow:hidden; }
.l-shine::after { content:""; position:absolute; top:0; bottom:0; width:40%; left:0; pointer-events:none; background:linear-gradient(90deg,transparent,rgba(255,255,255,.4),transparent); animation:l-sweep 3.4s ease-in-out infinite; }

.l-grid { background-image:linear-gradient(hsl(var(--primary)/.08) 1px,transparent 1px),linear-gradient(90deg,hsl(var(--primary)/.08) 1px,transparent 1px); background-size:64px 64px;
  -webkit-mask-image:radial-gradient(ellipse 70% 60% at 50% 30%,#000 20%,transparent 75%); mask-image:radial-gradient(ellipse 70% 60% at 50% 30%,#000 20%,transparent 75%); }
.l-grain::after { content:""; position:absolute; inset:0; pointer-events:none; opacity:.05; mix-blend-mode:overlay;
  background-image:url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='160' height='160'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='2'/></filter><rect width='100%' height='100%' filter='url(%23n)'/></svg>"); }

@media (prefers-reduced-motion:reduce){
  .l-word,.l-reveal{ opacity:1!important; transform:none!important; filter:none!important; transition:none!important; animation:none!important }
  .l-gold,.l-border::before,.l-shine::after,.l-dust,.l-anim{ animation:none!important }
}
`;

/* ═══════════ helpers ═══════════ */
function useInView<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') { setSeen(true); return; }
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setSeen(true); io.disconnect(); } }, { threshold: 0.15 });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return [ref, seen] as const;
}

function Reveal({ children, d = 0, className = '' }: { children: React.ReactNode; d?: number; className?: string }) {
  const [ref, seen] = useInView<HTMLDivElement>();
  return <div ref={ref} style={{ ['--d' as any]: d }} className={`l-reveal ${seen ? 'in' : ''} ${className}`}>{children}</div>;
}

function CountUp({ to, suffix = '', prefix = '' }: { to: number; suffix?: string; prefix?: string }) {
  const [ref, seen] = useInView<HTMLSpanElement>();
  const [v, setV] = useState(0);
  useEffect(() => {
    if (!seen) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { setV(to); return; }
    let raf = 0; const s = performance.now();
    const tick = (t: number) => { const p = Math.min((t - s) / 1600, 1); setV(Math.round(to * (1 - Math.pow(1 - p, 4)))); if (p < 1) raf = requestAnimationFrame(tick); };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [seen, to]);
  return <span ref={ref} className="tabular-nums">{prefix}{v}{suffix}</span>;
}

function Glow({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  const onMove = (e: React.MouseEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    e.currentTarget.style.setProperty('--mx', `${e.clientX - r.left}px`);
    e.currentTarget.style.setProperty('--my', `${e.clientY - r.top}px`);
  };
  return <div onMouseMove={onMove} className={`l-card ${className}`}>{children}</div>;
}

function GoldDust({ n = 26 }: { n?: number }) {
  return (
    <>
      {Array.from({ length: n }, (_, i) => (
        <span key={i} className="l-dust absolute bottom-[-10px] rounded-full bg-primary"
          style={{ left: `${(i * 37 + 11) % 100}%`, width: 2 + ((i * 5) % 4), height: 2 + ((i * 5) % 4),
            boxShadow: '0 0 10px 2px hsl(var(--primary)/.6)',
            animation: `l-dust ${14 + ((i * 3) % 12)}s linear infinite`, animationDelay: `${-((i * 1.7) % 18)}s` }} />
      ))}
    </>
  );
}

/* ═══════════ PAGE ═══════════ */
export default function LandingPage() {
  const { user } = useUser();
  const [scrolled, setScrolled] = useState(false);
  const [progress, setProgress] = useState(0);
  const [menu, setMenu] = useState(false);

  useEffect(() => {
    if (user) {
      user.getIdTokenResult(true).then((token) => {
        console.log("🔍 ADMIN CLAIM CHECK:", token.claims.admin);
      });
    }
  }, [user]);

  useEffect(() => {
    const on = () => {
      const h = document.documentElement;
      setScrolled(window.scrollY > 24);
      setProgress(h.scrollHeight - h.clientHeight > 0 ? (window.scrollY / (h.scrollHeight - h.clientHeight)) * 100 : 0);
    };
    on();
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, []);

  const navLinks = [['#features', 'Features'], ['#how', 'How it works'], ['#pricing', 'Pricing'], ['#referral', 'Refer & Earn'], ['#about', 'About']];
  const plans = Object.values(HAFASH_PLANS).filter((p: any) => p.id !== 'trial');

  return (
    <div className="relative flex flex-col min-h-screen bg-background selection:bg-primary selection:text-primary-foreground overflow-x-hidden">
      <style dangerouslySetInnerHTML={{ __html: CSS }} />

      {/* scroll progress */}
      <div className="fixed top-0 left-0 right-0 h-[3px] z-[60] pointer-events-none">
        <div className="h-full bg-gradient-to-r from-primary/40 via-primary to-[#fff3c4] shadow-[0_0_12px_hsl(var(--primary))]" style={{ width: `${progress}%` }} />
      </div>

      {/* ═══ HEADER ═══ */}
      <header className={`sticky top-0 z-50 px-4 lg:px-12 flex items-center justify-between border-b transition-all duration-500 backdrop-blur-2xl ${
        scrolled ? 'h-[72px] bg-background/80 border-primary/20 shadow-[0_10px_40px_rgba(0,0,0,0.5)]' : 'h-24 bg-background/30 border-white/5'}`}>
        <Link href="/" className="flex items-center gap-3 group">
          <img src="/hafash-logo.png" alt="Hafash Platform" className={`w-auto transition-all duration-500 group-hover:scale-110 group-hover:rotate-3 ${scrolled ? 'h-[36px] lg:h-[42px]' : 'h-[40px] lg:h-[55px]'}`} />
          <span className="text-2xl lg:text-3xl font-headline font-bold l-gold tracking-tighter italic">Hafash.pk</span>
        </Link>

        <nav className="hidden md:flex gap-9">
          {navLinks.map(([h, t]) => (
            <Link key={h} href={h} className="relative text-sm font-medium text-white/70 hover:text-primary transition-colors group py-1">
              {t}
              <span className="absolute left-0 -bottom-0.5 h-px w-0 bg-primary group-hover:w-full transition-all duration-500" />
            </Link>
          ))}
        </nav>

        <div className="flex items-center gap-2 lg:gap-4">
          <Link href="/login" className="hidden sm:block">
            <Button variant="ghost" className="text-sm font-bold text-white/80 hover:text-white hover:bg-white/5 h-10 px-5 rounded-full">Login</Button>
          </Link>
          <Link href="/signup">
            <Button className="l-shine bg-primary text-primary-foreground hover:bg-primary/90 text-sm font-bold h-10 px-6 rounded-full shadow-[0_0_24px_rgba(212,175,55,0.35)] transition-all hover:scale-105 active:scale-95">Join Now</Button>
          </Link>
          <button className="md:hidden h-10 w-10 grid place-items-center rounded-full border border-white/10 text-white" onClick={() => setMenu((m) => !m)} aria-label="Menu">
            {menu ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>

        {menu && (
          <div className="md:hidden absolute top-full left-0 right-0 bg-background/95 backdrop-blur-2xl border-b border-primary/20 p-6 flex flex-col gap-4">
            {navLinks.map(([h, t]) => (
              <Link key={h} href={h} onClick={() => setMenu(false)} className="text-lg font-headline text-white/80 hover:text-primary">{t}</Link>
            ))}
            <Link href="/login" className="text-lg font-headline text-primary">Login</Link>
          </div>
        )}
      </header>

      <main className="flex-1">
        {/* ═══ HERO ═══ */}
        <section className="l-grain relative min-h-[100svh] flex items-center overflow-hidden -mt-24 pt-28">
          <div className="absolute inset-0 z-0">
            <img src={HERO_IMG} alt="Luxury Photography Setup" className="l-anim w-full h-full object-cover opacity-30" style={{ animation: 'l-zoom 24s ease-in-out infinite alternate' }} />
            <div className="absolute inset-0 bg-gradient-to-t from-background via-background/50 to-background/70" />
            <div className="absolute inset-0 bg-[radial-gradient(ellipse_80%_55%_at_50%_-5%,hsl(var(--primary)/0.28),transparent_60%)]" />
            <div className="l-grid absolute inset-0" />
            <div className="l-anim absolute -top-32 left-[5%] h-[34rem] w-[34rem] rounded-full bg-primary/20 blur-[130px]" style={{ animation: 'l-aurora 14s ease-in-out infinite' }} />
            <div className="l-anim absolute bottom-[-10rem] right-[5%] h-[30rem] w-[30rem] rounded-full bg-amber-600/15 blur-[130px]" style={{ animation: 'l-aurora 19s ease-in-out infinite reverse' }} />
            <GoldDust />
            <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_50%,rgba(0,0,0,0.65)_100%)]" />
          </div>

          <div className="relative z-10 w-full max-w-7xl mx-auto px-6 lg:px-12 grid lg:grid-cols-[1.1fr_0.9fr] gap-14 items-center py-16">
            <div className="space-y-8 text-center lg:text-left">
              <div className="inline-flex items-center gap-2 px-5 py-2 rounded-full bg-white/5 border border-primary/30 backdrop-blur-md text-primary text-[11px] font-bold uppercase tracking-[0.3em]" style={{ animation: 'l-word 1s both' }}>
                <Crown className="w-3.5 h-3.5" /> Built for Pakistan&apos;s finest photographers
              </div>

              <h1 className="text-5xl sm:text-7xl xl:text-8xl font-headline font-light tracking-tight leading-[1.05] text-white drop-shadow-2xl [perspective:800px]">
                {['Deliver', 'Memories'].map((w, i) => <span key={w} className="l-word mr-4" style={{ ['--w' as any]: i }}>{w}</span>)}
                <br />
                <span className="l-word l-gold italic font-normal" style={{ ['--w' as any]: 2 }}>Beautifully</span>
              </h1>

              <p className="text-lg lg:text-xl text-white/65 max-w-xl mx-auto lg:mx-0 leading-relaxed font-light l-word" style={{ ['--w' as any]: 4 }}>
                The luxury gallery delivery platform designed exclusively for wedding and event photographers.
              </p>

              <div className="flex flex-col sm:flex-row items-center justify-center lg:justify-start gap-4 pt-2 l-word" style={{ ['--w' as any]: 5 }}>
                <Link href="/signup" className="w-full sm:w-auto">
                  <Button size="lg" className="l-shine group w-full sm:w-auto h-14 px-10 text-sm font-bold rounded-full bg-gradient-to-br from-primary to-primary/80 text-primary-foreground shadow-[0_0_50px_rgba(212,175,55,0.4)] hover:scale-105 active:scale-95 transition-all">
                    Start Your Studio <ArrowRight className="ml-2 w-4 h-4 group-hover:translate-x-1.5 transition-transform" />
                  </Button>
                </Link>
                <Link href="/test-drive" className="w-full sm:w-auto">
                  <Button size="lg" variant="outline" className="w-full sm:w-auto h-14 px-10 text-sm font-bold rounded-full bg-white/5 backdrop-blur-xl border-white/15 text-white hover:bg-white/10 hover:border-primary/40 hover:scale-105 active:scale-95 transition-all">
                    Explore Test Mode
                  </Button>
                </Link>
              </div>

              <div className="flex items-center justify-center lg:justify-start gap-6 pt-2 text-[12px] text-white/50 l-word" style={{ ['--w' as any]: 6 }}>
                {['3-day free trial', 'No credit card', 'Up to 4K video'].map((t) => (
                  <span key={t} className="flex items-center gap-1.5"><Check className="w-3.5 h-3.5 text-primary" />{t}</span>
                ))}
              </div>
            </div>

            {/* floating product preview */}
            <div className="relative hidden lg:block h-[560px] l-word" style={{ ['--w' as any]: 3 }}>
              <div className="absolute inset-x-6 inset-y-10 rounded-[3rem] bg-primary/20 blur-3xl" />
              <div className="l-border l-anim absolute left-6 top-6 w-[340px] rounded-[2rem] overflow-hidden border border-white/10 bg-card/70 backdrop-blur-2xl shadow-[0_40px_90px_rgba(0,0,0,0.6)]" style={{ animation: 'l-float 7s ease-in-out infinite' }}>
                <div className="relative aspect-[4/3]">
                  <img src={HERO_IMG} alt="" className="absolute inset-0 w-full h-full object-cover" />
                  <div className="absolute inset-0 bg-gradient-to-t from-background via-background/20 to-transparent" />
                  <div className="absolute bottom-4 left-5 right-5">
                    <span className="text-[9px] font-bold uppercase tracking-[0.2em] text-primary bg-primary/20 border border-primary/30 px-3 py-1 rounded-md backdrop-blur">Wedding</span>
                    <h4 className="mt-2 text-2xl font-headline font-bold text-white">Walima Collection</h4>
                  </div>
                </div>
                <div className="p-5 flex items-center justify-between">
                  <div>
                    <p className="text-[10px] uppercase tracking-widest text-primary font-bold">Delivered</p>
                    <p className="text-sm text-white/80">248 Assets</p>
                  </div>
                  <div className="flex -space-x-2">
                    {[0, 1, 2].map((i) => <span key={i} className="h-8 w-8 rounded-full border-2 border-card bg-gradient-to-br from-primary/60 to-amber-700/60" />)}
                  </div>
                </div>
              </div>

              <div className="l-anim absolute right-0 top-24 flex items-center gap-3 rounded-2xl border border-red-400/30 bg-card/80 backdrop-blur-2xl px-4 py-3 shadow-2xl" style={{ animation: 'l-float2 6s ease-in-out infinite' }}>
                <span className="h-10 w-10 rounded-xl bg-red-500/15 grid place-items-center"><Heart className="w-5 h-5 text-red-400 fill-red-400" /></span>
                <div><p className="text-sm font-bold text-white">12 new favorites</p><p className="text-[11px] text-white/50">Client curated just now</p></div>
              </div>

              <div className="l-anim absolute left-0 bottom-28 flex items-center gap-3 rounded-2xl border border-emerald-400/30 bg-card/80 backdrop-blur-2xl px-4 py-3 shadow-2xl" style={{ animation: 'l-float 8s ease-in-out infinite' }}>
                <span className="h-10 w-10 rounded-xl bg-emerald-500/15 grid place-items-center"><MessageCircle className="w-5 h-5 text-emerald-400" /></span>
                <div><p className="text-sm font-bold text-white">Shared on WhatsApp</p><p className="text-[11px] text-white/50">One-click link</p></div>
              </div>

              <div className="l-anim absolute right-4 bottom-4 flex items-center gap-4 rounded-2xl border border-primary/30 bg-card/80 backdrop-blur-2xl p-4 shadow-2xl" style={{ animation: 'l-float2 9s ease-in-out infinite' }}>
                <svg viewBox="0 0 100 100" className="h-14 w-14 -rotate-90">
                  <circle cx="50" cy="50" r="42" fill="none" strokeWidth="9" className="stroke-white/10" />
                  <circle cx="50" cy="50" r="42" fill="none" strokeWidth="9" strokeLinecap="round" className="stroke-primary" strokeDasharray="264" strokeDashoffset="76"
                    style={{ ['--full' as any]: 264, animation: 'l-ring 2s cubic-bezier(.2,.8,.2,1) both .8s' }} />
                </svg>
                <div><p className="text-xl font-headline font-bold text-primary">72%</p><p className="text-[11px] text-white/50">Cloud storage</p></div>
              </div>
            </div>
          </div>

          <a href="#features" className="absolute bottom-8 left-1/2 -translate-x-1/2 text-primary/70 hidden sm:block" aria-label="Scroll">
            <ChevronDown className="w-6 h-6 l-anim" style={{ animation: 'l-cue 2s ease-in-out infinite' }} />
          </a>
        </section>

        {/* ═══ MARQUEE ═══ */}
        <section className="relative border-y border-primary/15 bg-black/40 backdrop-blur-xl overflow-hidden py-5">
          <div className="l-anim flex w-max gap-14 whitespace-nowrap" style={{ animation: 'l-marquee 38s linear infinite' }}>
            {Array.from({ length: 2 }).flatMap((_, k) =>
              ['Cinematic Galleries', 'Smart Watermarking', 'Client Favorites', 'WhatsApp Delivery', 'Hafash Drive', '4K Video', 'Custom Branding', 'Refer & Earn'].map((t) => (
                <span key={`${k}-${t}`} className="flex items-center gap-14 text-sm font-headline italic text-white/60">
                  {t}<Sparkles className="w-3.5 h-3.5 text-primary" />
                </span>
              ))
            )}
          </div>
        </section>

        {/* ═══ FEATURES (bento) ═══ */}
        <section id="features" className="py-24 lg:py-32 px-6 relative overflow-hidden">
          <div className="absolute inset-0 bg-gradient-to-b from-card/30 via-card/10 to-transparent" />
          <div className="absolute top-1/3 -left-40 h-[30rem] w-[30rem] rounded-full bg-primary/10 blur-[130px] l-anim" style={{ animation: 'l-aurora 16s ease-in-out infinite' }} />
          <div className="max-w-7xl mx-auto relative z-10">
            <Reveal className="text-center mb-16 space-y-4">
              <h2 className="text-4xl lg:text-6xl font-headline font-bold">Crafted for <span className="l-gold italic">Excellence</span></h2>
              <p className="text-muted-foreground text-lg max-w-2xl mx-auto">Every feature built with luxury in mind, from upload to final delivery.</p>
            </Reveal>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5 auto-rows-[minmax(220px,auto)]">
              <Reveal className="lg:col-span-2 lg:row-span-2"><FeatureCard big icon={<Camera className="w-7 h-7" />} title="Cinematic Galleries" description="Experience blazing fast, mobile-optimized galleries that feel like a high-end digital editorial." /></Reveal>
              <Reveal d={1}><FeatureCard icon={<Shield className="w-6 h-6" />} title="Smart Protection" description="Toggle downloads on or off with integrated dynamic watermarking system." /></Reveal>
              <Reveal d={2}><FeatureCard icon={<Heart className="w-6 h-6" />} title="Curation Hub" description="Let clients favorite their moments and sync them instantly to your professional panel." /></Reveal>
              <Reveal d={1}><FeatureCard icon={<Share2 className="w-6 h-6" />} title="Instant Delivery" description="One-click sharing via WhatsApp or direct links for an effortless client experience." /></Reveal>
              <Reveal d={2}><FeatureCard icon={<Video className="w-6 h-6" />} title="HD Video Support" description="Deliver cinematic videos in up to 4K quality alongside your photos." /></Reveal>
              <Reveal className="lg:col-span-2"><FeatureCard wide icon={<HardDrive className="w-6 h-6" />} title="Hafash Drive" description="A powerful cloud storage for your raw files. Manage, organize, and create galleries from your drive." /></Reveal>
              <Reveal d={1}><FeatureCard icon={<Gift className="w-6 h-6" />} title="Refer & Earn" description="Invite fellow photographers and earn 10GB bonus storage for every active referral." /></Reveal>
              <Reveal d={2}><FeatureCard icon={<Award className="w-6 h-6" />} title="Custom Branding" description="White-label your galleries with your own logo, colors, and custom subdomain." /></Reveal>
            </div>
          </div>
        </section>

        {/* ═══ HOW IT WORKS ═══ */}
        <section id="how" className="py-24 px-6 relative">
          <div className="max-w-6xl mx-auto">
            <Reveal className="text-center mb-16 space-y-4">
              <h2 className="text-4xl lg:text-5xl font-headline font-bold">Three steps to <span className="l-gold italic">delivery</span></h2>
            </Reveal>
            <div className="relative grid md:grid-cols-3 gap-8">
              <div className="hidden md:block absolute top-10 left-[16%] right-[16%] h-px bg-gradient-to-r from-transparent via-primary/50 to-transparent" />
              {[
                { i: <Upload className="w-7 h-7" />, t: 'Upload', d: 'Drop your photos and videos into a gallery, or pick them from Hafash Drive.' },
                { i: <Send className="w-7 h-7" />, t: 'Share', d: 'Send one private link to your client on WhatsApp. Watermarks and downloads are yours to control.' },
                { i: <Heart className="w-7 h-7" />, t: 'Collect favorites', d: 'Clients pick their favorite moments and you see them instantly in your panel.' },
              ].map((s, idx) => (
                <Reveal key={s.t} d={idx} className="text-center">
                  <div className="relative mx-auto h-20 w-20 rounded-3xl bg-card/80 border border-primary/30 grid place-items-center text-primary shadow-[0_0_40px_hsl(var(--primary)/0.2)] l-anim" style={{ animation: `l-float ${6 + idx}s ease-in-out infinite` }}>
                    {s.i}
                    <span className="absolute -top-2 -right-2 h-7 w-7 rounded-full bg-primary text-primary-foreground text-xs font-bold grid place-items-center">{idx + 1}</span>
                  </div>
                  <h3 className="mt-6 text-xl font-headline font-bold text-white">{s.t}</h3>
                  <p className="mt-2 text-sm text-white/55 leading-relaxed max-w-xs mx-auto">{s.d}</p>
                </Reveal>
              ))}
            </div>

            <Reveal className="mt-20 grid grid-cols-2 lg:grid-cols-4 gap-4">
              {[
                { n: 3, s: ' Days', l: 'Free trial' }, { n: 10, s: ' GB', l: 'Per referral' },
                { n: 4, s: 'K', l: 'Video quality' }, { n: 0, s: '', l: 'Credit card needed' },
              ].map((x) => (
                <div key={x.l} className="rounded-3xl border border-white/10 bg-white/[0.03] backdrop-blur-xl p-6 text-center hover:border-primary/40 hover:-translate-y-1 transition-all duration-500">
                  <p className="text-4xl lg:text-5xl font-headline font-bold l-gold"><CountUp to={x.n} suffix={x.s} /></p>
                  <p className="mt-2 text-xs uppercase tracking-widest text-white/50 font-bold">{x.l}</p>
                </div>
              ))}
            </Reveal>
          </div>
        </section>

        {/* ═══ REFERRAL ═══ */}
        <section id="referral" className="py-24 px-6 relative overflow-hidden">
          <div className="absolute inset-0 bg-gradient-to-br from-violet-500/10 via-background to-background" />
          <div className="l-anim absolute top-0 right-0 w-[520px] h-[520px] bg-violet-500/15 blur-[120px] rounded-full" style={{ animation: 'l-aurora 15s ease-in-out infinite' }} />
          <div className="max-w-5xl mx-auto relative z-10 grid md:grid-cols-2 gap-14 items-center">
            <Reveal className="space-y-6">
              <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-violet-500/15 border border-violet-500/30 text-violet-400 text-[10px] font-bold uppercase tracking-widest">
                <Gift className="w-3 h-3" /> Referral Program
              </div>
              <h2 className="text-4xl lg:text-5xl font-headline font-bold leading-tight">Invite Friends,<br /><span className="text-violet-400 italic">Earn 10GB Free</span></h2>
              <p className="text-lg text-white/60 leading-relaxed">
                Share your unique referral link with fellow photographers. Every time a friend subscribes to a paid plan, you get <span className="text-violet-400 font-bold">10GB bonus storage</span> — completely free, for as long as they stay subscribed.
              </p>
              <div className="flex flex-wrap gap-5 pt-2">
                {['Unlimited referrals', 'Automatic rewards', 'No expiration'].map((t) => (
                  <span key={t} className="flex items-center gap-2 text-sm text-white/80"><Check className="w-5 h-5 text-violet-400" />{t}</span>
                ))}
              </div>
            </Reveal>

            <Reveal d={1}>
              <Glow className="relative bg-card/80 backdrop-blur-2xl border border-violet-500/30 rounded-3xl p-8 space-y-6 shadow-[0_30px_80px_rgba(139,92,246,0.15)]">
                <div className="relative z-10 flex items-center gap-3">
                  <div className="w-12 h-12 rounded-xl bg-violet-500/20 grid place-items-center l-anim" style={{ animation: 'l-pulse 2.4s infinite' }}><Gift className="w-6 h-6 text-violet-400" /></div>
                  <div>
                    <p className="text-xs uppercase tracking-widest text-white/50 font-bold">Your Rewards</p>
                    <p className="text-3xl font-headline font-bold text-white">+<CountUp to={30} /> GB</p>
                  </div>
                </div>
                <div className="relative z-10 space-y-3">
                  <div className="flex justify-between text-sm"><span className="text-white/60">Active Referrals</span><span className="text-violet-400 font-bold">3 Friends</span></div>
                  <div className="h-2 bg-background/50 rounded-full overflow-hidden"><div className="h-full w-full bg-gradient-to-r from-violet-500 to-violet-300 rounded-full" /></div>
                  <div className="flex justify-between text-xs"><span className="text-white/40">Storage Bonus</span><span className="text-white/80 font-bold">+30GB</span></div>
                </div>
              </Glow>
            </Reveal>
          </div>
        </section>

        {/* ═══ PRICING ═══ */}
        <section id="pricing" className="py-24 lg:py-32 px-6 relative overflow-hidden">
          <div className="absolute inset-0 bg-[radial-gradient(ellipse_70%_50%_at_50%_0%,hsl(var(--primary)/0.12),transparent_70%)]" />
          <div className="max-w-7xl mx-auto relative z-10">
            <Reveal className="text-center mb-20 space-y-4">
              <h2 className="text-4xl lg:text-6xl font-headline font-bold">Choose Your <span className="l-gold italic">Tier</span></h2>
              <p className="text-muted-foreground text-lg max-w-2xl mx-auto">Scalable cloud storage and tiered processing for studios of all sizes.</p>
            </Reveal>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8 items-stretch">
              {plans.map((plan: any, i: number) => <Reveal key={plan.id} d={i} className="h-full"><PricingCard plan={plan} /></Reveal>)}
            </div>
          </div>
        </section>

        {/* ═══ ABOUT ═══ */}
        <section id="about" className="py-24 lg:py-32 px-6 bg-card/30 relative border-y border-white/5 overflow-hidden">
          <div className="max-w-4xl mx-auto text-center relative z-10">
            <Reveal><h2 className="text-4xl lg:text-6xl font-headline font-bold mb-12">Our <span className="l-gold italic">Vision</span></h2></Reveal>
            <Reveal d={1}>
              <p className="text-xl lg:text-2xl text-white/80 leading-relaxed font-light">
                &quot;Hafash is more than just a delivery tool; it is a premium ecosystem crafted exclusively for professional photographers. We believe that the moment of delivery should be as impactful as the event itself.&quot;
              </p>
            </Reveal>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 text-left pt-12 mt-12 border-t border-white/10">
              <Reveal><div className="rounded-3xl border border-white/10 bg-white/[0.02] p-7 h-full hover:border-primary/30 transition-colors"><h4 className="text-primary font-bold uppercase tracking-widest text-xs mb-3">Who It&apos;s For</h4><p className="text-base text-muted-foreground font-light leading-relaxed">Wedding, event, and portrait photographers who demand excellence and want to provide their clients with a high-end digital experience.</p></div></Reveal>
              <Reveal d={1}><div className="rounded-3xl border border-white/10 bg-white/[0.02] p-7 h-full hover:border-primary/30 transition-colors"><h4 className="text-primary font-bold uppercase tracking-widest text-xs mb-3">Why Hafash?</h4><p className="text-base text-muted-foreground font-light leading-relaxed">Because generic cloud storage isn&apos;t enough. Your work deserves specialized tools like dynamic watermarking, curated client favoriting, and blazing fast mobile-first galleries.</p></div></Reveal>
            </div>
          </div>
        </section>

        {/* ═══ TAGLINE ═══ */}
        <section className="py-32 relative overflow-hidden">
          <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(212,175,55,0.10)_0%,transparent_70%)]" />
          <Reveal className="max-w-4xl mx-auto text-center px-6 relative z-10">
            <h3 className="l-gold font-headline text-3xl sm:text-5xl lg:text-6xl italic mb-8 leading-tight">&quot;Deliver your work in a way that reflects its value.&quot;</h3>
            <p className="text-white/50 text-sm uppercase tracking-[0.3em] font-bold">— Hafash.pk Philosophy</p>
          </Reveal>
        </section>

        {/* ═══ CTA ═══ */}
        <section className="py-24 px-6 relative overflow-hidden">
          <Reveal className="max-w-5xl mx-auto">
            <div className="l-border l-grain relative overflow-hidden rounded-[2.5rem] border border-primary/20 bg-gradient-to-br from-primary/15 via-card/70 to-background p-10 lg:p-16 text-center space-y-8 shadow-[0_40px_100px_rgba(0,0,0,0.5)]">
              <div className="absolute inset-0 overflow-hidden"><GoldDust n={14} /></div>
              <div className="l-anim absolute -top-24 left-1/2 -translate-x-1/2 h-72 w-72 rounded-full bg-primary/25 blur-3xl" style={{ animation: 'l-aurora 10s ease-in-out infinite' }} />
              <div className="relative z-10 space-y-8">
                <div className="inline-flex items-center gap-2 px-5 py-2 rounded-full bg-primary/10 border border-primary/20 text-primary text-[11px] font-bold uppercase tracking-[0.3em]">
                  <Sparkles className="w-3.5 h-3.5" /> Start Free Today
                </div>
                <h2 className="text-4xl lg:text-6xl font-headline font-bold leading-tight">Ready to Deliver <span className="l-gold italic">Beautifully?</span></h2>
                <p className="text-lg text-white/60 max-w-2xl mx-auto">Join hundreds of photographers who are transforming how they deliver memories.</p>
                <Link href="/signup" className="inline-block">
                  <Button size="lg" className="l-shine group h-14 px-12 rounded-full bg-gradient-to-br from-primary to-primary/80 text-primary-foreground font-bold text-sm shadow-[0_0_50px_rgba(212,175,55,0.45)] hover:scale-105 active:scale-95 transition-all">
                    Start Free Trial <ArrowRight className="ml-2 w-4 h-4 group-hover:translate-x-1.5 transition-transform" />
                  </Button>
                </Link>
              </div>
            </div>
          </Reveal>
        </section>
      </main>

      <footer className="py-12 px-6 border-t border-primary/15 bg-black/50 backdrop-blur-xl">
        <div className="max-w-7xl mx-auto flex flex-col md:flex-row justify-between items-center gap-8">
          <div className="flex flex-col items-center md:items-start">
            <span className="text-3xl font-headline font-bold l-gold italic">Hafash.pk</span>
            <p className="text-sm text-white/40 mt-2 font-light">© 2026 Hafash.pk. All rights reserved.</p>
          </div>
          <div className="flex flex-wrap justify-center gap-8 text-sm font-medium text-white/50">
            {[['/terms', 'Terms'], ['/privacy', 'Privacy'], ['/refund-policy', 'Refund Policy'], ['/contact', 'Contact']].map(([h, t]) => (
              <Link key={h} href={h} className="hover:text-primary hover:-translate-y-0.5 transition-all">{t}</Link>
            ))}
          </div>
        </div>
      </footer>
    </div>
  );
}

/* ═══════════ components ═══════════ */
function FeatureCard({ icon, title, description, big, wide }: { icon: React.ReactNode; title: string; description: string; big?: boolean; wide?: boolean }) {
  return (
    <Glow className={`group h-full overflow-hidden rounded-3xl border border-white/10 bg-white/[0.03] backdrop-blur-sm hover:border-primary/30 hover:-translate-y-1.5 transition-all duration-500 ${big ? 'p-10 flex flex-col justify-end min-h-[320px]' : 'p-7'} ${wide ? 'flex items-center gap-6' : ''}`}>
      {big && <div className="absolute -top-16 -right-16 h-64 w-64 rounded-full bg-primary/15 blur-3xl" />}
      <div className={`relative z-10 ${big ? 'mb-auto' : ''}`}>
        <div className={`${big ? 'p-4' : 'p-3'} mb-5 w-fit rounded-2xl bg-primary/10 text-primary group-hover:scale-110 group-hover:-rotate-6 group-hover:bg-primary/20 transition-all duration-500 ${wide ? 'mb-0' : ''}`}>{icon}</div>
      </div>
      <div className="relative z-10">
        <h4 className={`${big ? 'text-3xl' : 'text-xl'} font-headline font-bold mb-3 text-white`}>{title}</h4>
        <p className={`${big ? 'text-base' : 'text-sm'} text-white/55 leading-relaxed font-light`}>{description}</p>
      </div>
    </Glow>
  );
}

function PricingCard({ plan }: { plan: any }) {
  const isPopular = plan.id === 'professional';
  return (
    <Glow className={`flex flex-col h-full p-8 lg:p-10 rounded-[2rem] border transition-all duration-500 group overflow-hidden ${
      isPopular
        ? 'l-border bg-gradient-to-b from-primary/15 to-card/40 border-primary/40 shadow-[0_0_70px_rgba(212,175,55,0.15)] lg:scale-105'
        : 'bg-white/[0.03] border-white/10 hover:border-primary/30 hover:-translate-y-2'}`}>
      {isPopular && (
        <div className="absolute top-0 right-0 z-10 bg-primary text-primary-foreground text-[10px] font-bold px-5 py-1.5 rounded-bl-xl uppercase tracking-widest flex items-center gap-1.5">
          <Crown className="w-3 h-3" /> Most Popular
        </div>
      )}
      <div className="relative z-10 mb-8">
        <h4 className="text-2xl font-headline font-bold mb-2 text-white">{plan.name}</h4>
        <div className="flex items-baseline gap-1 mt-4">
          <span className="text-4xl lg:text-5xl font-headline font-bold l-gold">{plan.price}</span>
          <span className="text-white/40 text-sm">/mo</span>
        </div>
        <p className="mt-4 text-xs font-bold text-white/40 uppercase tracking-wider">{plan.storageGb}GB Storage Capacity</p>
      </div>
      <ul className="relative z-10 flex-1 space-y-4 mb-10">
        {plan.features.map((feature: string) => (
          <li key={feature} className="flex items-start gap-3 text-sm text-white/70 font-light">
            <span className="mt-0.5 h-4 w-4 rounded-full bg-primary/15 grid place-items-center shrink-0"><Check className="w-3 h-3 text-primary" /></span>
            <span className="leading-tight">{feature}</span>
          </li>
        ))}
      </ul>
      <Link href="/signup" className="relative z-10">
        <Button className={`w-full rounded-xl font-bold h-12 transition-all duration-300 active:scale-95 ${
          isPopular ? 'l-shine bg-primary text-primary-foreground hover:bg-primary/90 shadow-[0_0_24px_rgba(212,175,55,0.4)]'
                    : 'bg-white/5 text-white hover:bg-primary hover:text-primary-foreground border border-white/10'}`}>
          Start Your Studio
        </Button>
      </Link>
    </Glow>
  );
}