"use client";

import { useState, useMemo, useCallback, useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useFirestore, useUser, useCollection, useDoc } from '@/firebase';
import Image from 'next/image';
import {
  Plus, Search, LayoutGrid, List, Trash2, MoreVertical, Camera,
  Calendar as CalendarIcon, CalendarDays, User as UserIcon, Heart, ArrowRight,
  AlertCircle, AlertTriangle, Settings, Image as ImageIcon, CreditCard, HardDrive,
  Sparkles, TrendingUp, MapPin, Eye, Building2, UserCheck, Briefcase, Gift,
  Clock, Star, Crown, Copy,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useToast } from '@/hooks/use-toast';
import { collection, query, where, doc, deleteDoc, updateDoc, getDocs } from 'firebase/firestore';
import { deleteGalleryFiles } from '@/app/actions/storage';
import { cn } from '@/lib/utils';
import { Skeleton } from "@/components/ui/skeleton";
import { getUserPlan, calculateUsageGb, isOwnerEmail, getTrialDaysRemaining, getTrialHoursRemaining } from '@/lib/plans';

/* ═══════════════════════════════════════════════════════════════
   VIP MOTION + EFFECTS (pure CSS, koi extra library nahi chahiye)
   ═══════════════════════════════════════════════════════════════ */
const VIP_CSS = `
@property --vip-angle { syntax: '<angle>'; initial-value: 0deg; inherits: false; }

@keyframes vip-rise   { from { opacity:0; transform: translateY(26px) scale(.985); filter: blur(6px);} to { opacity:1; transform:none; filter:none;} }
@keyframes vip-spin   { to { --vip-angle: 360deg; } }
@keyframes vip-aurora { 0%,100% { transform: translate3d(0,0,0) scale(1);} 50% { transform: translate3d(40px,-24px,0) scale(1.18);} }
@keyframes vip-float  { 0%,100% { transform: translateY(0);} 50% { transform: translateY(-6px);} }
@keyframes vip-sweep  { 0% { transform: translateX(-120%) skewX(-18deg);} 60%,100% { transform: translateX(260%) skewX(-18deg);} }
@keyframes vip-pulse  { 0%,100% { box-shadow: 0 0 0 0 hsl(var(--primary) / .45);} 70% { box-shadow: 0 0 0 10px hsl(var(--primary) / 0);} }
@keyframes vip-text   { to { background-position: 200% center; } }
@keyframes vip-bar    { from { transform: scaleX(0);} to { transform: scaleX(1);} }
@keyframes vip-ring   { from { stroke-dashoffset: var(--ring-full);} }


@keyframes vip-particle { 0% { transform: translateY(0) scale(.6); opacity:0;} 15% { opacity:.9;} 100% { transform: translateY(-110vh) scale(1.2); opacity:0;} }
@keyframes vip-beam { to { transform: rotate(360deg);} }
@keyframes vip-grid { from { background-position: 0 0;} to { background-position: 0 56px;} }
.vip-gridlines {
  background-image:
    linear-gradient(hsl(var(--primary) / .09) 1px, transparent 1px),
    linear-gradient(90deg, hsl(var(--primary) / .09) 1px, transparent 1px);
  background-size: 56px 56px;
  -webkit-mask-image: radial-gradient(ellipse 70% 60% at 50% 20%, #000 20%, transparent 75%);
  mask-image: radial-gradient(ellipse 70% 60% at 50% 20%, #000 20%, transparent 75%);
  animation: vip-grid 6s linear infinite;
}

.vip-rise { opacity:0; animation: vip-rise .9s cubic-bezier(.2,.8,.2,1) forwards; animation-delay: calc(var(--i, 0) * 90ms); }

.vip-gold-text {
  background: linear-gradient(100deg, hsl(var(--primary)) 20%, #fff3c4 45%, hsl(var(--primary)) 70%);
  background-size: 200% auto; -webkit-background-clip: text; background-clip: text;
  color: transparent; animation: vip-text 5s linear infinite;
}

/* spotlight kart: mouse ke saath chalne wali roshni */
.vip-card { position: relative; isolation: isolate; }
.vip-card::before {
  content:""; position:absolute; inset:0; border-radius:inherit; pointer-events:none; z-index:1;
  background: radial-gradient(420px circle at var(--mx,50%) var(--my,50%), hsl(var(--primary) / .16), transparent 45%);
  opacity:0; transition: opacity .4s;
}
.vip-card:hover::before { opacity:1; }
.vip-card::after {
  content:""; position:absolute; inset:0; border-radius:inherit; pointer-events:none; z-index:2; padding:1px;
  background: radial-gradient(260px circle at var(--mx,50%) var(--my,50%), hsl(var(--primary) / .7), transparent 60%);
  -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
  -webkit-mask-composite: xor; mask-composite: exclude; opacity:0; transition: opacity .4s;
}
.vip-card:hover::after { opacity:1; }

/* ghoomta hua sunehri border */
.vip-border { position: relative; }
.vip-border::before {
  content:""; position:absolute; inset:-1px; border-radius:inherit; padding:1.5px; pointer-events:none;
  background: conic-gradient(from var(--vip-angle), transparent 0 55%, hsl(var(--primary)) 78%, #fff3c4 88%, transparent 100%);
  -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
  -webkit-mask-composite: xor; mask-composite: exclude; animation: vip-spin 5s linear infinite;
}

/* shimmer sweep button par */
.vip-shine { position:relative; overflow:hidden; }
.vip-shine::after {
  content:""; position:absolute; top:0; bottom:0; width:40%; left:0; pointer-events:none;
  background: linear-gradient(90deg, transparent, rgba(255,255,255,.35), transparent);
  animation: vip-sweep 3.6s ease-in-out infinite;
}

.vip-grain::after {
  content:""; position:absolute; inset:0; pointer-events:none; opacity:.05; mix-blend-mode: overlay;
  background-image: url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='160' height='160'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='2'/></filter><rect width='100%' height='100%' filter='url(%23n)'/></svg>");
}

.vip-bar-fill { transform-origin: left; animation: vip-bar 1.4s cubic-bezier(.2,.8,.2,1) both .3s; }
.vip-ring-fill { animation: vip-ring 1.6s cubic-bezier(.2,.8,.2,1) both .3s; }

@media (prefers-reduced-motion: reduce) {
  .vip-rise, .vip-gold-text, .vip-border::before, .vip-shine::after,
  .vip-bar-fill, .vip-ring-fill, .vip-gridlines, .vip-particle, .vip-beam { animation: none !important; opacity: 1; }
}
`;

/* ═══════════════════════════════════════════════════════════════
   HELPERS
   ═══════════════════════════════════════════════════════════════ */
function useCountUp(target: number, duration = 1400) {
  const [val, setVal] = useState(0);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { setVal(target); return; }
    let raf = 0;
    const start = performance.now();
    const tick = (t: number) => {
      const p = Math.min((t - start) / duration, 1);
      setVal(Math.round(target * (1 - Math.pow(1 - p, 4))));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, duration]);
  return val;
}


function Glow({ className, children, style }: { className?: string; children: React.ReactNode; style?: React.CSSProperties }) {
  const onMove = (e: React.MouseEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    e.currentTarget.style.setProperty('--mx', `${e.clientX - r.left}px`);
    e.currentTarget.style.setProperty('--my', `${e.clientY - r.top}px`);
  };
  return <div onMouseMove={onMove} style={style} className={cn("vip-card", className)}>{children}</div>;
}

type Tone = 'primary' | 'red' | 'orange' | 'amber' | 'emerald' | 'violet' | 'cyan' | 'blue' | 'purple';

const NAV_TONES: Record<Tone, { box: string; icon: string }> = {
  primary: { box: 'border-primary/30 bg-primary/5 hover:bg-primary/10 hover:border-primary/60 hover:shadow-primary/20', icon: 'text-primary' },
  red:     { box: 'border-red-500/30 bg-red-500/5 hover:bg-red-500/10 hover:border-red-500/60', icon: 'text-red-400' },
  orange:  { box: 'border-orange-500/30 bg-orange-500/5 hover:bg-orange-500/10 hover:border-orange-500/60', icon: 'text-orange-400' },
  amber:   { box: 'border-amber-500/30 bg-amber-500/5 hover:bg-amber-500/10 hover:border-amber-500/60 hover:shadow-amber-500/20', icon: 'text-amber-400' },
  emerald: { box: 'border-emerald-500/30 bg-emerald-500/5 hover:bg-emerald-500/10 hover:border-emerald-500/60 hover:shadow-emerald-500/20', icon: 'text-emerald-400' },
  violet:  { box: 'border-violet-500/30 bg-violet-500/5 hover:bg-violet-500/10 hover:border-violet-500/60', icon: 'text-violet-400' },
  cyan:    { box: 'border-cyan-500/30 bg-cyan-500/5 hover:bg-cyan-500/10 hover:border-cyan-500/60 hover:shadow-cyan-500/20', icon: 'text-cyan-400' },
  blue:    { box: 'border-blue-500/30 bg-blue-500/5 hover:bg-blue-500/10 hover:border-blue-500/60 hover:shadow-blue-500/20', icon: 'text-blue-400' },
  purple:  { box: 'border-purple-500/30 bg-purple-500/5 hover:bg-purple-500/10 hover:border-purple-500/60 hover:shadow-purple-500/20', icon: 'text-purple-400' },
};

const BANNER_TONES: Record<Tone, { box: string; blob: string; icon: string; btn: string }> = {
  primary: { box: 'border-primary/40 from-primary/15 via-primary/5 to-card/40', blob: 'bg-primary/20', icon: 'bg-primary/20 border-primary/30 text-primary', btn: 'bg-primary text-primary-foreground hover:bg-primary/90 shadow-primary/30' },
  red:     { box: 'border-red-500/40 from-red-500/15 via-red-500/5 to-card/40', blob: 'bg-red-500/15', icon: 'bg-red-500/20 border-red-500/30 text-red-500', btn: 'bg-red-500 text-white hover:bg-red-600 shadow-red-500/30' },
  orange:  { box: 'border-orange-500/40 from-orange-500/15 via-orange-500/5 to-card/40', blob: 'bg-orange-500/15', icon: 'bg-orange-500/20 border-orange-500/30 text-orange-500', btn: 'bg-orange-500 text-white hover:bg-orange-600 shadow-orange-500/30' },
  amber:   { box: 'border-amber-500/30 from-amber-500/10 via-amber-500/5 to-card/40', blob: 'bg-amber-500/10', icon: 'bg-amber-500/20 border-amber-500/30 text-amber-500', btn: 'border border-amber-500/40 bg-transparent text-amber-500 hover:bg-amber-500/10' },
  emerald: { box: 'border-emerald-500/30 from-emerald-500/10 via-card/60 to-background', blob: 'bg-emerald-500/15', icon: 'bg-emerald-500/15 border-emerald-500/25 text-emerald-400', btn: '' },
  violet:  { box: 'border-violet-500/30 from-violet-500/10 via-card/60 to-background', blob: 'bg-violet-500/15', icon: 'bg-violet-500/15 border-violet-500/25 text-violet-400', btn: '' },
  cyan: { box: '', blob: '', icon: '', btn: '' }, blue: { box: '', blob: '', icon: '', btn: '' }, purple: { box: '', blob: '', icon: '', btn: '' },
};

function NavPill({ href, icon: Icon, label, tone, badge, soon }: {
  href?: string; icon: any; label: string; tone: Tone; badge?: number; soon?: boolean;
}) {
  const t = NAV_TONES[tone];
  const inner = (
    <Button
      variant="outline"
      disabled={soon}
      className={cn(
        "rounded-2xl h-11 px-5 font-bold gap-2.5 backdrop-blur-md transition-all duration-300 group",
        "hover:-translate-y-1 hover:shadow-xl active:scale-95", t.box,
        soon && "opacity-60 cursor-not-allowed hover:translate-y-0"
      )}
    >
      <Icon className={cn("w-4 h-4 transition-transform duration-300 group-hover:scale-125 group-hover:-rotate-6", soon ? "text-muted-foreground" : t.icon)} />
      <span className="text-[13px]">{label}</span>
      {soon && (
        <span className="text-[9px] uppercase tracking-widest text-primary bg-primary/10 border border-primary/20 px-2 py-0.5 rounded-md">Soon</span>
      )}
      {!!badge && badge > 0 && (
        <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-amber-500 text-black text-[10px] font-bold flex items-center justify-center" style={{ animation: 'vip-pulse 2s infinite' }}>
          {badge}
        </span>
      )}
      {!soon && <ArrowRight className={cn("w-3.5 h-3.5 opacity-0 -ml-2 group-hover:opacity-100 group-hover:ml-0 transition-all duration-300", t.icon)} />}
    </Button>
  );
  return soon || !href ? inner : <Link href={href}>{inner}</Link>;
}

function Banner({ tone, icon: Icon, title, desc, chip, cta, href, pulse, delay = 0 }: {
  tone: Tone; icon: any; title: React.ReactNode; desc: React.ReactNode; chip?: string;
  cta: string; href: string; pulse?: boolean; delay?: number;
}) {
  const t = BANNER_TONES[tone];
  return (
    <Glow style={{ ['--i' as any]: delay }} className={cn(
      "vip-rise relative overflow-hidden rounded-3xl border bg-gradient-to-r backdrop-blur-xl p-5 md:p-6 shadow-2xl", t.box
    )}>
      <div className={cn("absolute -top-12 -right-12 w-44 h-44 rounded-full blur-3xl pointer-events-none", t.blob)} style={{ animation: 'vip-aurora 9s ease-in-out infinite' }} />
      <div className="relative z-10 flex flex-col md:flex-row items-start md:items-center gap-4">
        <div className={cn("h-13 w-13 h-12 w-12 rounded-2xl border flex items-center justify-center shrink-0", t.icon, pulse && "[animation:vip-pulse_2s_infinite]")} style={{ animation: pulse ? undefined : 'vip-float 4s ease-in-out infinite' }}>
          <Icon className="w-6 h-6" />
        </div>
        <div className="flex-1">
          <h3 className="font-headline font-bold text-lg text-white flex items-center gap-2 flex-wrap">
            {title}
            {chip && <span className="text-[9px] font-bold uppercase tracking-widest text-primary bg-primary/15 border border-primary/30 px-2 py-0.5 rounded-md">{chip}</span>}
          </h3>
          <p className="text-[13px] text-white/70 mt-1">{desc}</p>
        </div>
        <Link href={href} className="w-full md:w-auto shrink-0">
          <Button className={cn("vip-shine w-full md:w-auto h-11 px-6 rounded-xl font-bold text-[12px] gap-2 shadow-lg group", t.btn)}>
            {cta}
            <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
          </Button>
        </Link>
      </div>
    </Glow>
  );
}

/* ═══════════════════════════════════════════════════════════════
   PAGE
   ═══════════════════════════════════════════════════════════════ */
export default function DashboardPage() {
  const firestore = useFirestore();
  const { user } = useUser();
  const router = useRouter();
  const { toast } = useToast();

  const [searchQuery, setSearchQuery] = useState("");
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [galleryToDelete, setGalleryToDelete] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [startingTrial, setStartingTrial] = useState(false);

  // ─── Galleries ───
  const galleriesQuery = useMemo(() => {
    if (!firestore || !user) return null;
    return query(collection(firestore, 'galleries'), where('userId', '==', user.uid));
  }, [firestore, user?.uid]);
  const { data: galleries, loading: dataLoading } = useCollection(galleriesQuery);

  // ─── Profile ───
  const profileRef = useMemo(() => {
    if (!firestore || !user) return null;
    return doc(firestore, 'users', user.uid);
  }, [firestore, user?.uid]);
  const { data: profile, loading: profileLoading } = useDoc(profileRef);

  // ═══ ROLE CHECK — Location owner ko redirect karein ═══
  useEffect(() => {
    if (profile && profile.role === 'location-owner') {
      router.replace('/location-dashboard');
    }
  }, [profile, router]);

  // ─── Network: Incoming requests ───
  const incomingQuery = useMemo(() => {
    if (!firestore || !user) return null;
    return query(collection(firestore, 'networkRequests'), where('professionalId', '==', user.uid), where('status', '==', 'pending'));
  }, [firestore, user?.uid]);
  const { data: incomingRequests } = useCollection(incomingQuery);
  const pendingCount = incomingRequests?.length || 0;

  // ─── Pending Bookings ───
  const pendingBookingsQuery = useMemo(() => {
    if (!firestore || !user) return null;
    return query(collection(firestore, 'bookings'), where('photographerId', '==', user.uid), where('status', '==', 'pending'));
  }, [firestore, user?.uid]);
  const { data: pendingBookings } = useCollection(pendingBookingsQuery);
  const pendingBookingsCount = pendingBookings?.length || 0;

  // ─── Bookings (for Payment Widget) ───
  const bookingsQuery = useMemo(() => {
    if (!firestore || !user) return null;
    return query(collection(firestore, 'bookings'), where('photographerId', '==', user.uid));
  }, [firestore, user?.uid]);
  const { data: bookingsForWidget } = useCollection(bookingsQuery);

  // ─── Network: Outgoing accepted ───
  const outgoingQuery = useMemo(() => {
    if (!firestore || !user) return null;
    return query(collection(firestore, 'networkRequests'), where('hirerId', '==', user.uid), where('status', 'in', ['accepted', 'completed']));
  }, [firestore, user?.uid]);
  const { data: outgoingAccepted } = useCollection(outgoingQuery);

  // ─── Network: Incoming accepted ───
  const incomingAcceptedQuery = useMemo(() => {
    if (!firestore || !user) return null;
    return query(collection(firestore, 'networkRequests'), where('professionalId', '==', user.uid), where('status', 'in', ['accepted', 'completed']));
  }, [firestore, user?.uid]);
  const { data: incomingAccepted } = useCollection(incomingAcceptedQuery);

  const totalAccepted = (outgoingAccepted?.length || 0) + (incomingAccepted?.length || 0);

  // ─── Network profile ───
  const networkProfileRef = useMemo(() => {
    if (!firestore || !user) return null;
    return doc(firestore, 'networkProfiles', user.uid);
  }, [firestore, user?.uid]);
  const { data: myNetworkProfile } = useDoc(networkProfileRef);
  const hasNetworkProfile = !!myNetworkProfile;

  // ─── Location Widget Data ───
  const myLocationsQuery = useMemo(() => {
    if (!firestore || !user) return null;
    return query(collection(firestore, 'shootLocations'), where('ownerId', '==', user.uid), where('isActive', '==', true));
  }, [firestore, user?.uid]);
  const { data: myLocations } = useCollection(myLocationsQuery);

  const locationStats = useMemo(() => {
    const locs = myLocations || [];
    const totalViews = locs.reduce((sum: number, l: any) => sum + (l.viewCount || 0), 0);
    const totalBookings = locs.reduce((sum: number, l: any) => {
      const bookedSlots = l.bookedSlots || {};
      return sum + Object.values(bookedSlots).reduce((s: number, slots: any) => s + (Array.isArray(slots) ? slots.length : 0), 0);
    }, 0);
    return { count: locs.length, totalViews, totalBookings };
  }, [myLocations]);

  // ─── Unread messages ───
  const allAcceptedRequests = useMemo(() => {
    const map = new Map<string, any>();
    [...(outgoingAccepted || []), ...(incomingAccepted || [])].forEach((r: any) => {
      if (r?.id) map.set(r.id, r);
    });
    return Array.from(map.values());
  }, [outgoingAccepted, incomingAccepted]);

  const [unreadCount, setUnreadCount] = useState(0);

  useEffect(() => {
    if (!firestore || !user || allAcceptedRequests.length === 0) {
      setUnreadCount(0);
      return;
    }
    let cancelled = false;

    async function countUnread() {
      const { getDoc } = await import('firebase/firestore');
      let count = 0;
      await Promise.all(
        allAcceptedRequests.map(async (req: any) => {
          try {
            const snap = await getDoc(doc(firestore!, 'networkChats', req.id));
            if (!snap.exists()) return;
            const data = snap.data();
            const lastMessageBy = data.lastMessageBy;
            const lastMessageAt = data.lastMessageAt?.seconds || 0;
            if (!lastMessageBy || lastMessageBy === user!.uid) return;
            const isHirer = req.hirerId === user!.uid;
            const readAt = isHirer ? data.readByHirarAt?.seconds : data.readByProfessionalAt?.seconds;
            if (!readAt) count++;
            else if (lastMessageAt > readAt) count++;
          } catch (e) { /* silent */ }
        })
      );
      if (!cancelled) setUnreadCount(count);
    }
    countUnread();
    return () => { cancelled = true; };
  }, [firestore, user, allAcceptedRequests]);

  // ─── Plan ───
  const currentPlan = useMemo(() => getUserPlan(profile?.planId, user?.email), [profile?.planId, user?.email]);
  const planExpiryDate = useMemo(() => {
    const raw = profile?.planExpiryDate;
    if (!raw) return null;
    return typeof raw?.toDate === 'function' ? raw.toDate() : new Date(raw);
  }, [profile?.planExpiryDate]);
  const hasActivePlan = useMemo(() => {
    if (isOwnerEmail(user?.email)) return true;
    if (!profile?.planId || currentPlan.id === 'none') return false;
    if (!planExpiryDate) return false;
    return planExpiryDate.getTime() > Date.now();
  }, [profile?.planId, currentPlan.id, planExpiryDate, user?.email]);

  // ─── Trial State ───
  const isTrial = profile?.planId === 'trial';
  const trialExpiry = profile?.trialExpiry;
  const trialDaysLeft = isTrial ? getTrialDaysRemaining(trialExpiry) : 0;
  const trialHoursLeft = isTrial ? getTrialHoursRemaining(trialExpiry) : 0;
  const isTrialExpired = isTrial && trialDaysLeft === 0 && trialHoursLeft === 0;
  const hasTrialStarted = !!profile?.trialStartedAt;
  const canStartTrial = !hasTrialStarted && !hasActivePlan && !isOwnerEmail(user?.email);

  const daysUntilExpiry = useMemo(() => {
    if (!planExpiryDate) return null;
    return Math.ceil((planExpiryDate.getTime() - Date.now()) / (1000 * 60 * 60 * 24));
  }, [planExpiryDate]);

  const currentUsageGb = useMemo(() => calculateUsageGb(galleries || []), [galleries]);
  const storageLimitGb = currentPlan.storageGb || 0;
  const usagePercent = storageLimitGb > 0 ? Math.min((currentUsageGb / storageLimitGb) * 100, 100) : 0;
  const isNearLimit = usagePercent >= 90 && usagePercent < 100;
  const isOverLimit = usagePercent >= 100;

  // ─── Start Trial Function ───
  const handleStartTrial = useCallback(async () => {
    if (!firestore || !user || startingTrial) return;
    setStartingTrial(true);
    try {
      const now = new Date();
      const expiry = new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000);
      await updateDoc(doc(firestore, 'users', user.uid), {
        planId: 'trial',
        trialStartedAt: now.toISOString(),
        trialExpiry: expiry.toISOString(),
        planStatus: 'trial',
        planActivatedAt: now.toISOString(),
        updatedAt: now.toISOString(),
      });
      toast({ title: "🎁 Free Trial Started!", description: "3 din ka trial shuru. 1 gallery banao aur clients ko share karo!" });
    } catch (err: any) {
      console.error('[START_TRIAL]', err);
      toast({ variant: "destructive", title: "Trial Start Failed", description: err.message || "Please try again." });
    } finally {
      setStartingTrial(false);
    }
  }, [firestore, user, startingTrial, toast]);

  // ─── Stats ───
  const stats = useMemo(() => {
    const active = galleries || [];
    return {
      totalDeliveries: active.length,
      totalPhotos: active.reduce((acc: number, g: any) => acc + (g.photoCount || g.items?.length || 0), 0),
      totalFavorites: active.reduce((acc: number, g: any) => acc + (g.items?.filter((i: any) => i.isFavorite).length || 0), 0),
    };
  }, [galleries]);

  const filteredGalleries = useMemo(() => {
    if (!galleries) return [];
    const queryLower = searchQuery.toLowerCase();
    return galleries
      .filter((g: any) => g.title?.toLowerCase().includes(queryLower) || g.clientName?.toLowerCase().includes(queryLower))
      .sort((a: any, b: any) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
  }, [galleries, searchQuery]);

  useEffect(() => {
    if (!galleryToDelete) {
      const timer = setTimeout(() => {
        if (typeof document !== 'undefined') document.body.style.pointerEvents = '';
      }, 300);
      return () => clearTimeout(timer);
    }
  }, [galleryToDelete]);

  const confirmDelete = useCallback(async () => {
    if (!firestore || !user || !galleryToDelete || isDeleting) return;
    const idToDelete = galleryToDelete;
    setIsDeleting(true);
    setGalleryToDelete(null);
    try {
      const photosRef = collection(firestore, "galleries", idToDelete, "photos");
      const photosSnap = await getDocs(photosRef);
      const storageKeys: string[] = [];
      photosSnap.docs.forEach((d) => {
        const data = d.data();
        if (data.storageKey) storageKeys.push(data.storageKey);
        if (data.thumbKey) storageKeys.push(data.thumbKey);
        if (data.originalKey) storageKeys.push(data.originalKey);
      });
      if (storageKeys.length > 0) {
        await deleteGalleryFiles(storageKeys).catch((e: any) => console.error('[DASHBOARD_DELETE] R2 cleanup error:', e));
      }
      await deleteDoc(doc(firestore, "galleries", idToDelete));
      toast({ title: "✅ Gallery Deleted", description: "Gallery aur uski saari photos storage se delete ho gayi hain." });
    } catch (err: any) {
      console.error("[DASHBOARD_DELETE] Error:", err);
      toast({ variant: "destructive", title: "Delete Failed", description: err.message || "Kuch masla hua. Please try again." });
    } finally {
      setIsDeleting(false);
    }
  }, [firestore, user, galleryToDelete, isDeleting, toast]);

  const firstName = (profile?.displayName || profile?.name || user?.displayName || '').toString().split(' ')[0];
  const storageTone = isOverLimit ? 'text-destructive' : isNearLimit ? 'text-orange-500' : 'text-primary';
  const RING_R = 44;
  const RING_C = 2 * Math.PI * RING_R;
  const showExpiry = !profileLoading && daysUntilExpiry !== null && !isOwnerEmail(user?.email) && !isTrial;

  return (
    <div className="relative isolate space-y-10 pb-24">
      <style dangerouslySetInnerHTML={{ __html: VIP_CSS }} />

      {/* ═══ HERO HEADER ═══ */}
      <section className="vip-rise vip-grain vip-border relative overflow-hidden rounded-[2.5rem] border border-white/10 bg-gradient-to-br from-card/80 via-card/40 to-background/60 backdrop-blur-2xl p-6 md:p-10 shadow-[0_30px_80px_rgba(0,0,0,0.45)]" style={{ ['--i' as any]: 0 }}>
        <div className="absolute -top-24 -right-24 h-72 w-72 rounded-full bg-primary/20 blur-3xl pointer-events-none" style={{ animation: 'vip-aurora 10s ease-in-out infinite' }} />
        <div className="absolute -bottom-24 -left-10 h-60 w-60 rounded-full bg-primary/10 blur-3xl pointer-events-none" />

        <div className="relative z-10 space-y-8">
          <div className="flex flex-col md:flex-row justify-between items-start md:items-end gap-6">
            <div className="space-y-3">
              <div className="inline-flex items-center gap-2 rounded-full border border-primary/30 bg-primary/10 px-3.5 py-1.5 backdrop-blur-md">
                <Crown className="w-3.5 h-3.5 text-primary" style={{ animation: 'vip-float 3s ease-in-out infinite' }} />
                <span className="text-[10px] font-bold uppercase tracking-[0.3em] text-primary">
                  {isOwnerEmail(user?.email) ? 'Owner Access' : `${currentPlan?.name || 'Studio'} Member`}
                </span>
              </div>
              <h1 className="text-4xl lg:text-6xl font-headline font-bold tracking-tight text-white leading-[1.05]">
                {firstName ? <>Welcome back, <span className="vip-gold-text italic">{firstName}</span></> : <>Studio <span className="vip-gold-text italic">Dashboard</span></>}
              </h1>
              <p className="text-white/60 text-sm md:text-[15px] font-medium max-w-xl">
                Aapki luxury deliveries, clients aur network — sab ek hi jagah, poori precision ke saath.
              </p>
            </div>

            <Link href="/events/create" className="w-full md:w-auto">
              <Button className="vip-shine w-full md:w-auto rounded-2xl h-14 px-8 bg-gradient-to-br from-primary via-primary to-primary/80 text-primary-foreground font-bold gap-3 shadow-xl shadow-primary/30 hover:-translate-y-1 hover:shadow-2xl hover:shadow-primary/40 transition-all duration-300 active:scale-95 group">
                <Plus className="w-5 h-5 group-hover:rotate-180 transition-transform duration-700" />
                <span className="text-sm">Create Event</span>
              </Button>
            </Link>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <NavPill href="/network/hub" icon={Sparkles} label="Hafash Network" tone="primary" badge={pendingCount} />
            <NavPill href="/network/my-hires" icon={UserCheck} label="My Hires" tone="cyan" badge={unreadCount} />
            <NavPill href="/network/my-jobs" icon={Briefcase} label="My Jobs" tone="emerald" />
            <NavPill icon={MapPin} label="Shoot Locations" tone="primary" soon />
            <NavPill href="/drive" icon={HardDrive} label="Hafash Drive" tone="blue" />
            <NavPill href="/dashboard/bookings" icon={CalendarDays} label="Bookings" tone="amber" badge={pendingBookingsCount} />
            <NavPill href="/dashboard/reviews" icon={Star} label="Reviews" tone="purple" />
          </div>
        </div>
      </section>

      {/* ═══ BANNERS ═══ */}
      {!profileLoading && isTrial && !isTrialExpired && (
        <Banner tone="primary" icon={Gift} delay={1} pulse
          title="🎁 Free Trial Active"
          chip={trialDaysLeft > 0 ? `${trialDaysLeft} days left` : `${trialHoursLeft} hours left`}
          desc={`1 Gallery · 5 GB Storage · Expires on ${new Date(trialExpiry).toLocaleDateString('en-PK', { day: 'numeric', month: 'short', year: 'numeric' })}`}
          cta="Upgrade to Starter — Rs. 499" href="/storage" />
      )}

      {!profileLoading && isTrial && isTrialExpired && (
        <Banner tone="red" icon={AlertTriangle} delay={1}
          title="⚠️ Aapka Free Trial Expire Ho Gaya Hai"
          desc="Trial khatam ho gaya. Starter plan lein aur galleries continue karein."
          cta="Upgrade — Rs. 499" href="/storage" />
      )}

      {showExpiry && daysUntilExpiry! < 0 && (
        <Banner tone="red" icon={AlertTriangle} delay={1}
          title="⚠️ Aapka Plan Expire Ho Gaya Hai"
          desc="Aapki galleries clients ko dikh rahi hain, lekin naye uploads band hain. Foran renew karein."
          cta="Renew Now" href="/storage" />
      )}
      {showExpiry && daysUntilExpiry! >= 0 && daysUntilExpiry! <= 3 && (
        <Banner tone="orange" icon={AlertTriangle} delay={1} pulse
          title={`🔔 Plan sirf ${daysUntilExpiry} din mein khatam hoga`}
          desc="Renew karein taake aapki galleries aur uploads chalu rahein."
          cta="Renew Now" href="/storage" />
      )}
      {showExpiry && daysUntilExpiry! > 3 && daysUntilExpiry! <= 7 && (
        <Banner tone="amber" icon={AlertCircle} delay={1}
          title={`Plan ${daysUntilExpiry} din mein expire hoga`}
          desc="Renewal ke liye tayyar rahein."
          cta="View Plans" href="/storage" />
      )}

      {/* ═══ LOCATION WIDGET ═══ */}
      {locationStats.count > 0 && (
        <Glow style={{ ['--i' as any]: 2 }} className="vip-rise relative overflow-hidden rounded-3xl border border-emerald-500/25 bg-gradient-to-br from-emerald-500/10 via-card/60 to-background p-6 shadow-2xl">
          <div className="absolute -top-20 -right-20 h-48 w-48 rounded-full bg-emerald-500/15 blur-3xl pointer-events-none" style={{ animation: 'vip-aurora 11s ease-in-out infinite' }} />
          <div className="relative z-10 space-y-5">
            <div className="flex items-center justify-between flex-wrap gap-3">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-2xl bg-emerald-500/15 border border-emerald-500/25 flex items-center justify-center shrink-0">
                  <MapPin className="w-5 h-5 text-emerald-400" />
                </div>
                <div>
                  <h3 className="font-headline font-bold text-lg text-white">Shoot Locations</h3>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {locationStats.count === 1 ? "Aapki 1 location live hai" : `Aapki ${locationStats.count} locations live hain`}
                  </p>
                </div>
              </div>
              <Link href="/locations">
                <Button size="sm" variant="outline" className="rounded-xl gap-1.5 border-emerald-500/30 hover:bg-emerald-500/10 hover:border-emerald-500/60 group">
                  Manage <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-1 transition-transform" />
                </Button>
              </Link>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <LocationStatCard icon={<Building2 className="w-4 h-4" />} label="Locations" value={locationStats.count} color="emerald" />
              <LocationStatCard icon={<Eye className="w-4 h-4" />} label="Views" value={locationStats.totalViews} color="primary" />
              <LocationStatCard icon={<TrendingUp className="w-4 h-4" />} label="Bookings" value={locationStats.totalBookings} color="green" />
            </div>
          </div>
        </Glow>
      )}

      {/* ═══ START FREE TRIAL ═══ */}
      {!profileLoading && canStartTrial && (
        <Glow style={{ ['--i' as any]: 2 }} className="vip-rise vip-border relative overflow-hidden rounded-[2rem] border border-primary/30 bg-gradient-to-br from-primary/15 via-card/60 to-card/40 backdrop-blur-xl p-6 md:p-9 shadow-2xl">
          <div className="absolute -top-20 -right-20 w-56 h-56 rounded-full bg-primary/20 blur-3xl pointer-events-none" style={{ animation: 'vip-aurora 9s ease-in-out infinite' }} />
          <div className="absolute -bottom-20 -left-20 w-56 h-56 rounded-full bg-primary/10 blur-3xl pointer-events-none" />
          <div className="relative z-10 flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
            <div className="flex items-start gap-5 flex-1">
              <div className="h-16 w-16 rounded-2xl bg-primary/15 border border-primary/30 flex items-center justify-center shrink-0 shadow-lg shadow-primary/20" style={{ animation: 'vip-float 3.5s ease-in-out infinite' }}>
                <Gift className="w-8 h-8 text-primary" />
              </div>
              <div className="space-y-2">
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="font-headline font-bold text-2xl text-white">Start Your Free Trial</h3>
                  <span className="text-[9px] font-bold uppercase tracking-widest text-primary bg-primary/15 border border-primary/30 px-2 py-0.5 rounded-md">3 Days Free</span>
                </div>
                <p className="text-sm text-white/60">Try Hafash free for 3 days. No credit card required.</p>
                <div className="flex flex-wrap items-center gap-4 pt-1">
                  {['1 Gallery', '5 GB Storage', 'No Credit Card'].map((t) => (
                    <div key={t} className="flex items-center gap-2">
                      <div className="w-4 h-4 rounded-full bg-primary/20 flex items-center justify-center">
                        <div className="w-1.5 h-1.5 rounded-full bg-primary" style={{ animation: 'vip-pulse 2s infinite' }} />
                      </div>
                      <span className="text-xs font-bold text-white/80">{t}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
            <div className="w-full md:w-auto shrink-0 space-y-3">
              <Button onClick={handleStartTrial} disabled={startingTrial}
                className="vip-shine w-full md:w-auto h-14 px-9 rounded-2xl bg-gradient-to-br from-primary via-primary to-primary/80 text-primary-foreground font-bold text-sm gap-2 shadow-xl shadow-primary/30 hover:-translate-y-1 hover:shadow-2xl hover:shadow-primary/40 transition-all duration-300 active:scale-95 group">
                {startingTrial ? (<><Clock className="w-5 h-5 animate-spin" /> Starting...</>) : (
                  <><Gift className="w-5 h-5 group-hover:scale-125 group-hover:-rotate-12 transition-transform" /> Start Free Trial <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" /></>
                )}
              </Button>
              <p className="text-center text-[10px] text-muted-foreground">
                Or <Link href="/storage" className="text-primary hover:underline font-bold">view paid plans</Link>
              </p>
            </div>
          </div>
        </Glow>
      )}

      {/* ═══ NO PLAN ═══ */}
      {!profileLoading && !hasActivePlan && !canStartTrial && !isTrial && (
        <Banner tone="primary" icon={CreditCard} delay={2}
          title="No Active Plan" chip="Setup"
          desc="Activate a plan to start delivering galleries to clients."
          cta="Activate Plan" href="/storage" />
      )}

      {/* ═══ STORAGE + REFERRAL ═══ */}
      {!profileLoading && (hasActivePlan || isTrial || profile?.referralCode) && (
        <div className={cn("grid gap-6", (hasActivePlan || isTrial) && profile?.referralCode ? "lg:grid-cols-2" : "grid-cols-1")}>

          {(hasActivePlan || isTrial) && (
            <Glow style={{ ['--i' as any]: 3 }} className={cn(
              "vip-rise relative overflow-hidden rounded-3xl border bg-[#141312]/90 backdrop-blur-xl p-6 shadow-2xl",
              isOverLimit ? "border-destructive/40" : isNearLimit ? "border-orange-500/30" : "border-white/10"
            )}>
              <div className="relative z-10 flex items-center gap-6">
                {/* animated ring */}
                <div className="relative h-28 w-28 shrink-0">
                  <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90">
                    <circle cx="50" cy="50" r={RING_R} fill="none" strokeWidth="7" className="stroke-white/5" />
                    <circle cx="50" cy="50" r={RING_R} fill="none" strokeWidth="7" strokeLinecap="round"
                      className={cn("vip-ring-fill", isOverLimit ? "stroke-destructive" : isNearLimit ? "stroke-orange-500" : "stroke-primary")}
                      style={{ ['--ring-full' as any]: RING_C, strokeDasharray: RING_C, strokeDashoffset: RING_C * (1 - usagePercent / 100), filter: 'drop-shadow(0 0 6px hsl(var(--primary) / .6))' }} />
                  </svg>
                  <div className="absolute inset-0 flex flex-col items-center justify-center">
                    <span className={cn("text-2xl font-headline font-bold leading-none", storageTone)}>{Math.round(usagePercent)}%</span>
                    <HardDrive className="w-3.5 h-3.5 mt-1 text-white/30" />
                  </div>
                </div>

                <div className="flex-1 min-w-0 space-y-3">
                  <div>
                    <h3 className="font-headline font-bold text-base text-white">{currentPlan.name} Storage</h3>
                    <p className="text-[11px] text-muted-foreground mt-0.5">
                      {isOverLimit ? "Storage full — upgrade to continue" : isNearLimit ? "Running low on storage space" : "Your studio's cloud storage usage"}
                    </p>
                  </div>
                  <div className="relative w-full h-1.5 bg-white/5 rounded-full overflow-hidden">
                    <div className={cn("vip-bar-fill h-full rounded-full",
                      isOverLimit ? "bg-gradient-to-r from-destructive to-red-400" : isNearLimit ? "bg-gradient-to-r from-orange-500 to-amber-400" : "bg-gradient-to-r from-primary/60 to-primary")}
                      style={{ width: `${usagePercent}%` }} />
                  </div>
                  <div className="flex justify-between items-center gap-4 text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
                    <p><span className={storageTone}>{currentUsageGb.toFixed(2)} GB</span><span className="text-muted-foreground/60"> / {storageLimitGb} GB</span></p>
                    <p>{Math.max(storageLimitGb - currentUsageGb, 0).toFixed(2)} GB left</p>
                  </div>
                  {(isNearLimit || isOverLimit) && (
                    <Link href="/storage">
                      <Button size="sm" className={cn("vip-shine h-9 px-4 rounded-xl font-bold text-[12px] gap-1.5", isOverLimit ? "bg-destructive text-white hover:bg-destructive/90" : "bg-primary text-primary-foreground hover:bg-primary/90")}>
                        <AlertTriangle className="w-3.5 h-3.5" /> Upgrade
                      </Button>
                    </Link>
                  )}
                </div>
              </div>
            </Glow>
          )}

          {profile?.referralCode && (
            <Glow style={{ ['--i' as any]: 4 }} className="vip-rise relative overflow-hidden rounded-3xl border border-violet-500/30 bg-gradient-to-br from-violet-500/10 via-card/60 to-background p-6 shadow-2xl">
              <div className="absolute -top-20 -right-20 h-44 w-44 rounded-full bg-violet-500/15 blur-3xl pointer-events-none" style={{ animation: 'vip-aurora 12s ease-in-out infinite' }} />
              <div className="relative z-10 space-y-4">
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-2xl bg-violet-500/15 border border-violet-500/25 flex items-center justify-center shrink-0" style={{ animation: 'vip-float 4s ease-in-out infinite' }}>
                    <Gift className="w-5 h-5 text-violet-400" />
                  </div>
                  <div>
                    <h3 className="font-headline font-bold text-base text-white">Referral Rewards</h3>
                    <p className="text-xs text-muted-foreground mt-0.5">Apne dost ko invite karein aur 10GB per friend kamayein</p>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <MiniStat label="Active Referrals" value={profile?.activeReferrals || 0} />
                  <MiniStat label="Bonus Storage" value={(profile?.activeReferrals || 0) * 10} suffix=" GB" />
                </div>
                <div className="rounded-2xl bg-background/40 border border-white/5 p-3">
                  <p className="text-[9px] font-bold uppercase tracking-[0.2em] text-muted-foreground mb-2">Your referral link</p>
                  <div className="flex gap-2">
                    <Input value={`https://hafash.pk/signup?ref=${profile.referralCode}`} readOnly className="text-xs font-mono bg-background/60 border-white/10" />
                    <Button size="sm" onClick={() => {
                      navigator.clipboard.writeText(`https://hafash.pk/signup?ref=${profile.referralCode}`);
                      toast({ title: "✅ Link Copied!", description: "Ab share karein aur earn karein!" });
                    }} className="bg-violet-500 hover:bg-violet-600 text-white shrink-0 gap-1.5 active:scale-95 transition-transform">
                      <Copy className="w-3.5 h-3.5" /> Copy
                    </Button>
                  </div>
                </div>
              </div>
            </Glow>
          )}
        </div>
      )}

      {/* ═══ STAT CARDS ═══ */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        <StatCard idx={5} label="Total Deliveries" value={stats.totalDeliveries} icon={<Camera className="w-5 h-5" />} loading={dataLoading} />
        <StatCard idx={6} label="Cloud Assets" value={stats.totalPhotos} icon={<LayoutGrid className="w-5 h-5" />} loading={dataLoading} />
        <StatCard idx={7} label="Client Favorites" value={stats.totalFavorites} icon={<Heart className="w-5 h-5" />} loading={dataLoading} color="text-red-400" />
      </div>

      {/* ═══ SEARCH + CONTROLS ═══ */}
      <div className="vip-rise sticky top-3 z-30 flex flex-col xl:flex-row gap-4 items-center justify-between bg-card/40 backdrop-blur-2xl p-3.5 rounded-2xl border border-white/10 shadow-[0_20px_50px_rgba(0,0,0,0.35)]" style={{ ['--i' as any]: 8 }}>
        <div className="relative flex-1 w-full group">
          <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground group-focus-within:text-primary group-focus-within:scale-110 transition-all" />
          <Input
            placeholder="Search galleries or clients..."
            className="pl-11 h-12 bg-background/40 border-white/5 rounded-xl focus-visible:ring-primary/30 focus-visible:border-primary/40 text-sm transition-all"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>
        <div className="flex bg-background/40 p-1 rounded-xl border border-white/5 shadow-inner">
          {(['grid', 'list'] as const).map((m) => (
            <Button key={m} variant={viewMode === m ? 'secondary' : 'ghost'} size="icon"
              className={cn("h-10 w-10 rounded-lg transition-all duration-300", viewMode === m && "bg-primary text-primary-foreground shadow-lg shadow-primary/30 scale-105")}
              onClick={() => setViewMode(m)} aria-label={m === 'grid' ? 'Grid view' : 'List view'}>
              {m === 'grid' ? <LayoutGrid className="w-4 h-4" /> : <List className="w-4 h-4" />}
            </Button>
          ))}
        </div>
      </div>

      {/* ═══ GALLERIES ═══ */}
      {dataLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
          {[1, 2, 3].map((i) => <Skeleton key={i} className="h-96 rounded-[2.5rem] bg-card/20 animate-pulse" />)}
        </div>
      ) : filteredGalleries.length === 0 ? (
        <div className="vip-rise text-center py-32 border-2 border-dashed border-white/10 rounded-[3rem] bg-card/10 backdrop-blur-sm">
          <div className="bg-primary/10 w-24 h-24 rounded-full flex items-center justify-center mx-auto mb-6 ring-1 ring-primary/20" style={{ animation: 'vip-float 4s ease-in-out infinite' }}>
            <Camera className="w-10 h-10 text-primary/60" />
          </div>
          <h3 className="text-2xl font-headline font-bold text-white mb-2">No galleries found</h3>
          <p className="text-muted-foreground italic max-w-xs mx-auto text-sm">Start your studio journey by creating your first luxury event.</p>
        </div>
      ) : viewMode === 'grid' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
          {filteredGalleries.map((gallery: any, idx: number) => (
            <Glow key={gallery.id} style={{ ['--i' as any]: Math.min(idx, 8) + 9 }}
              className="vip-rise group overflow-hidden rounded-[2.5rem] border border-white/10 bg-card/40 backdrop-blur-xl shadow-2xl transition-all duration-700 hover:-translate-y-2 hover:border-primary/40 hover:shadow-[0_30px_70px_hsl(var(--primary)/0.15)]">
              <div className="aspect-[4/3] relative overflow-hidden">
                {gallery.coverImage ? (
                  <Image src={gallery.thumbUrl || gallery.coverImage} alt={gallery.title} fill sizes="(max-width: 768px) 100vw, 33vw"
                    className="object-cover transition-transform duration-[900ms] ease-out group-hover:scale-110 group-hover:rotate-[0.6deg]" />
                ) : (
                  <div className="w-full h-full bg-muted flex items-center justify-center"><ImageIcon className="w-12 h-12 text-white/10" /></div>
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-background via-background/30 to-transparent opacity-90" />
                <div className="absolute inset-0 bg-gradient-to-tr from-primary/0 via-primary/0 to-primary/20 opacity-0 group-hover:opacity-100 transition-opacity duration-700" />

                <div className="absolute top-5 right-5 z-10">
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon" className="h-11 w-11 rounded-full bg-black/40 backdrop-blur-xl text-white border border-white/10 hover:bg-white/20 hover:rotate-90 transition-all duration-300 shadow-2xl">
                        <MoreVertical className="w-5 h-5" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-56 rounded-2xl bg-card/95 backdrop-blur-2xl border-white/10 p-2 shadow-2xl">
                      <DropdownMenuItem className="rounded-xl px-4 py-3 focus:bg-primary/20" onClick={() => router.push(`/events/${gallery.id}/manage`)}>
                        <Settings className="w-4 h-4 mr-3" /> Manage Gallery
                      </DropdownMenuItem>
                      <DropdownMenuItem className="rounded-xl px-4 py-3 focus:bg-primary/20" onClick={() => router.push(`/events/${gallery.id}/upload`)}>
                        <ImageIcon className="w-4 h-4 mr-3" /> Add Assets
                      </DropdownMenuItem>
                      <DropdownMenuItem className="rounded-xl px-4 py-3 focus:bg-primary/20" onClick={() => window.open(`/gallery/${gallery.slug || gallery.id}`, '_blank')}>
                        <LayoutGrid className="w-4 h-4 mr-3" /> Open Public View
                      </DropdownMenuItem>
                      <div className="h-px bg-white/5 my-2" />
                      <DropdownMenuItem className="rounded-xl px-4 py-3 text-destructive focus:bg-destructive/10 font-bold" onClick={() => setGalleryToDelete(gallery.id)}>
                        <Trash2 className="w-4 h-4 mr-3" /> Delete Record
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>

                <div className="absolute bottom-6 left-8 right-8 z-10 transition-transform duration-500 group-hover:-translate-y-1">
                  <Badge className="bg-primary/20 text-primary border border-primary/30 mb-3 px-4 py-1 text-[10px] font-bold uppercase tracking-[0.2em] backdrop-blur-md rounded-lg">
                    {gallery.category}
                  </Badge>
                  <h3 className="text-3xl font-headline font-bold text-white tracking-tight line-clamp-1 drop-shadow-2xl">{gallery.title}</h3>
                </div>
              </div>

              <div className="p-8 space-y-6 relative z-10">
                <div className="flex flex-col gap-3 text-[10px] font-bold uppercase tracking-[0.2em] text-muted-foreground">
                  <span className="flex items-center gap-3"><UserIcon className="w-4 h-4 text-primary" /> {gallery.clientName}</span>
                  <span className="flex items-center gap-3"><CalendarIcon className="w-4 h-4 text-primary" /> {gallery.date}</span>
                </div>
                <div className="pt-6 border-t border-white/10 flex justify-between items-center">
                  <div className="flex flex-col">
                    <span className="text-[10px] font-bold text-primary tracking-widest uppercase mb-1">Status</span>
                    <span className="text-xs font-medium text-white/80">{gallery.photoCount ?? gallery.items?.length ?? 0} Assets Delivered</span>
                  </div>
                  <Link href={`/events/${gallery.id}/manage`}>
                    <Button variant="ghost" size="sm" className="h-10 rounded-xl px-5 gap-2 text-[10px] font-bold uppercase hover:bg-primary/10 hover:text-primary transition-all active:scale-95 group/b">
                      Manage <ArrowRight className="w-4 h-4 group-hover/b:translate-x-1 transition-transform" />
                    </Button>
                  </Link>
                </div>
              </div>
            </Glow>
          ))}
        </div>
      ) : (
        <div className="space-y-4">
          {filteredGalleries.map((gallery: any, idx: number) => (
            <Glow key={gallery.id} style={{ ['--i' as any]: Math.min(idx, 8) + 9 }}
              className="vip-rise flex items-center gap-6 p-5 bg-card/40 backdrop-blur-md border border-white/10 rounded-3xl group hover:border-primary/40 transition-all duration-500 shadow-xl hover:translate-x-2">
              <div className="relative z-10 h-16 w-16 rounded-2xl overflow-hidden shrink-0 border border-white/10 shadow-2xl group-hover:scale-110 group-hover:rotate-3 transition-transform duration-500">
                {gallery.coverImage ? (
                  <img src={gallery.coverImage} className="w-full h-full object-cover" alt="Cover" loading="lazy" decoding="async" fetchPriority="low" />
                ) : (
                  <div className="w-full h-full bg-muted flex items-center justify-center"><ImageIcon className="w-6 h-6 text-white/10" /></div>
                )}
              </div>
              <div className="relative z-10 flex-1 min-w-0">
                <div className="flex items-center gap-4 mb-2">
                  <h4 className="font-headline font-bold text-lg line-clamp-1 group-hover:text-primary transition-colors">{gallery.title}</h4>
                  <Badge variant="outline" className="text-[9px] uppercase font-bold px-3 py-1 border-primary/20 text-primary bg-primary/5">{gallery.category}</Badge>
                </div>
                <div className="text-[10px] font-bold uppercase tracking-[0.1em] text-muted-foreground flex items-center gap-6 flex-wrap">
                  <span className="flex items-center gap-2"><UserIcon className="w-3.5 h-3.5 text-primary" /> {gallery.clientName}</span>
                  <span className="flex items-center gap-2"><CalendarIcon className="w-3.5 h-3.5 text-primary" /> {gallery.date}</span>
                  <span className="flex items-center gap-2 text-white/40"><LayoutGrid className="w-3.5 h-3.5" /> {gallery.photoCount ?? gallery.items?.length ?? 0} Assets</span>
                </div>
              </div>
              <div className="relative z-10 flex items-center gap-3">
                <Link href={`/events/${gallery.id}/manage`}>
                  <Button variant="outline" size="sm" className="h-10 px-5 rounded-xl border-white/10 font-bold hover:bg-primary hover:text-primary-foreground shadow-lg transition-all active:scale-95">Manage</Button>
                </Link>
                <Button variant="ghost" size="icon" className="h-10 w-10 text-destructive hover:bg-destructive/10 hover:rotate-12 rounded-xl transition-all" onClick={() => setGalleryToDelete(gallery.id)}>
                  <Trash2 className="w-5 h-5" />
                </Button>
              </div>
            </Glow>
          ))}
        </div>
      )}

      {/* ═══ DELETE DIALOG ═══ */}
      <AlertDialog open={!!galleryToDelete} onOpenChange={(open) => !open && setGalleryToDelete(null)}>
        <AlertDialogContent className="bg-card/90 backdrop-blur-3xl border border-white/10 rounded-[3rem] p-12 shadow-[0_50px_100px_rgba(0,0,0,0.5)] max-w-md ring-1 ring-white/10 overflow-hidden">
          <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-transparent via-destructive to-transparent opacity-60" />
          <AlertDialogHeader>
            <div className="bg-destructive/10 w-24 h-24 rounded-full flex items-center justify-center mx-auto mb-8 ring-8 ring-destructive/5 shadow-inner" style={{ animation: 'vip-pulse 2.4s infinite' }}>
              <AlertCircle className="w-12 h-12 text-destructive" />
            </div>
            <AlertDialogTitle className="text-3xl font-headline font-bold text-center text-white">Permanent Purge</AlertDialogTitle>
            <AlertDialogDescription className="text-center italic mt-4 text-muted-foreground text-base">
              Are you sure you want to remove this gallery? This will permanently delete all metadata from the studio registry.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="flex flex-col sm:flex-row gap-5 mt-10">
            <AlertDialogCancel className="rounded-2xl h-14 flex-1 font-bold text-[11px] uppercase tracking-[0.2em] border-white/10 hover:bg-white/5 transition-all">Abort</AlertDialogCancel>
            <AlertDialogAction className="rounded-2xl h-14 flex-1 bg-destructive text-white hover:bg-destructive/90 font-bold text-[11px] uppercase tracking-[0.2em] shadow-2xl transition-all active:scale-95" onClick={confirmDelete}>
              Confirm Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════
   Small components
   ═══════════════════════════════════════════════════════════════ */
function MiniStat({ label, value, suffix = '' }: { label: string; value: number; suffix?: string }) {
  const v = useCountUp(value);
  return (
    <div className="rounded-2xl bg-background/40 border border-white/5 p-4">
      <p className="text-[9px] font-bold uppercase tracking-[0.2em] text-muted-foreground">{label}</p>
      <p className="text-3xl font-headline font-bold leading-tight mt-1 text-violet-400 tabular-nums">{v}{suffix}</p>
    </div>
  );
}

function LocationStatCard({ icon, label, value, color }: {
  icon: React.ReactNode; label: string; value: number; color: 'emerald' | 'primary' | 'green';
}) {
  const c = {
    emerald: { border: 'border-emerald-500/20', bg: 'bg-emerald-500/5', icon: 'text-emerald-400', iconBg: 'bg-emerald-500/15' },
    primary: { border: 'border-primary/20', bg: 'bg-primary/5', icon: 'text-primary', iconBg: 'bg-primary/15' },
    green:   { border: 'border-green-500/20', bg: 'bg-green-500/5', icon: 'text-green-400', iconBg: 'bg-green-500/15' },
  }[color];
  const v = useCountUp(value);
  return (
    <div className={cn("relative overflow-hidden rounded-2xl border p-4 transition-all duration-300 hover:-translate-y-1 hover:shadow-lg", c.border, c.bg)}>
      <div className="flex items-center gap-3">
        <div className={cn("w-10 h-10 rounded-xl flex items-center justify-center shrink-0", c.iconBg)}>
          <div className={c.icon}>{icon}</div>
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-[9px] font-bold uppercase tracking-[0.2em] text-muted-foreground">{label}</p>
          <p className="text-2xl font-headline font-bold leading-tight mt-0.5 text-white tabular-nums">{v.toLocaleString()}</p>
        </div>
      </div>
    </div>
  );
}

function StatCard({ label, value, icon, loading, color = "text-primary", idx = 0 }: {
  label: string; value: number; icon: React.ReactNode; loading: boolean; color?: string; idx?: number;
}) {
  const v = useCountUp(loading ? 0 : value);
  return (
    <Glow style={{ ['--i' as any]: idx }} className="vip-rise group overflow-hidden bg-card/30 backdrop-blur-xl border border-white/10 rounded-[2rem] shadow-2xl transition-all duration-500 hover:-translate-y-1.5 hover:border-primary/30">
      <Card className="bg-transparent border-0 shadow-none">
        <CardContent className="p-7 flex items-center justify-between relative z-10">
          <div className="space-y-2">
            <p className="text-[10px] font-bold uppercase tracking-[0.35em] text-muted-foreground/70 group-hover:text-primary transition-colors">{label}</p>
            {loading ? (
              <Skeleton className="h-12 w-20 bg-white/5" />
            ) : (
              <h3 className={cn("text-5xl font-headline font-bold tracking-tighter tabular-nums", color)}>{v.toLocaleString()}</h3>
            )}
          </div>
          <div className="h-16 w-16 rounded-2xl bg-background/60 flex items-center justify-center text-primary shadow-[inset_0_2px_4px_rgba(0,0,0,0.3)] border border-white/10 group-hover:scale-110 group-hover:-rotate-6 group-hover:border-primary/40 transition-all duration-500">
            {icon}
          </div>
        </CardContent>
      </Card>
    </Glow>
  );
}