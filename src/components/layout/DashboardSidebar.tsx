"use client";

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useAuth, useUser, useFirestore, useCollection, useDoc } from '@/firebase';
import { signOut } from 'firebase/auth';
import {
  LayoutDashboard, Heart, HardDrive, Settings, LogOut, Package, Users,
  MessageSquare, Search, CalendarDays, ChevronDown, UserCircle, Send, Inbox,
  Sparkles, CalendarCheck, Wallet, Shield,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { useToast } from '@/hooks/use-toast';
import { useMemo, useCallback, useState, useEffect } from 'react';
import { collection, query, where, doc } from 'firebase/firestore';
import { HAFASH_PLANS, type PlanId, DEFAULT_PLAN } from '@/lib/plans';

/* ═══ Shared CSS (MobileNav bhi isi ko import karta hai) ═══ */
export const NAV_CSS = `
@property --sb-a { syntax:'<angle>'; initial-value:0deg; inherits:false; }
@keyframes sb-spin { to { --sb-a:360deg; } }
@keyframes sb-sweep { 0%{transform:translateX(-120%) skewX(-18deg)} 60%,100%{transform:translateX(320%) skewX(-18deg)} }
@keyframes sb-pulse { 0%,100%{box-shadow:0 0 0 0 hsl(var(--primary)/.5)} 70%{box-shadow:0 0 0 7px hsl(var(--primary)/0)} }
@keyframes sb-pulse-red { 0%,100%{box-shadow:0 0 0 0 hsl(var(--destructive)/.6)} 70%{box-shadow:0 0 0 7px hsl(var(--destructive)/0)} }
@keyframes sb-float { 0%,100%{transform:translateY(0)} 50%{transform:translateY(-3px)} }
@keyframes sb-aurora { 0%,100%{transform:translate3d(0,0,0) scale(1)} 50%{transform:translate3d(14px,10px,0) scale(1.25)} }
@keyframes sb-text { to { background-position:200% center } }
@keyframes sb-in { from{opacity:0;transform:translateX(-14px)} to{opacity:1;transform:none} }
@keyframes sb-fill { from{transform:scaleX(0)} to{transform:scaleX(1)} }

.sb-in { opacity:0; animation: sb-in .6s cubic-bezier(.2,.8,.2,1) forwards; animation-delay: calc(var(--i,0) * 45ms + 120ms); }
.sb-gold { background:linear-gradient(100deg,hsl(var(--primary)) 20%,#fff3c4 45%,hsl(var(--primary)) 70%); background-size:200% auto; -webkit-background-clip:text; background-clip:text; color:transparent; animation: sb-text 5s linear infinite; }
.sb-border { position:relative; }
.sb-border::before { content:""; position:absolute; inset:-1px; border-radius:inherit; padding:1.5px; pointer-events:none;
  background:conic-gradient(from var(--sb-a),transparent 0 55%,hsl(var(--primary)) 78%,#fff3c4 88%,transparent 100%);
  -webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0); -webkit-mask-composite:xor; mask-composite:exclude; animation: sb-spin 5s linear infinite; }
.sb-shine { position:relative; overflow:hidden; }
.sb-shine::after { content:""; position:absolute; top:0; bottom:0; width:30%; left:0; pointer-events:none; background:linear-gradient(90deg,transparent,rgba(255,255,255,.28),transparent); animation: sb-sweep 4s ease-in-out infinite; }
.sb-bar { transform-origin:left; animation: sb-fill 1.4s cubic-bezier(.2,.8,.2,1) both .3s; }
.sb-scroll::-webkit-scrollbar { width:4px }
.sb-scroll::-webkit-scrollbar-thumb { background:hsl(var(--primary)/.25); border-radius:9px }
@media (prefers-reduced-motion:reduce){ .sb-in{opacity:1;animation:none} .sb-gold,.sb-border::before,.sb-shine::after,.sb-bar,.sb-anim{animation:none!important} }
`;

const MENU_SECTIONS = [
  {
    label: 'Main',
    items: [
      { icon: LayoutDashboard, label: 'Dashboard', href: '/dashboard', priority: true },
      { icon: CalendarCheck, label: 'Bookings', href: '/dashboard/bookings', priority: true, showBadge: true },
      { icon: Users, label: 'Clients', href: '/clients', priority: true },
    ],
  },
  {
    label: 'Studio',
    items: [
      { icon: MessageSquare, label: 'Communications', href: '/communications', priority: false },
      { icon: Package, label: 'Album Selections', href: '/album-selections', priority: true },
      { icon: Heart, label: 'Workflow Portal', href: '/favorites', priority: true },
    ],
  },
  {
    label: 'Billing',
    items: [
      { icon: Wallet, label: 'Payments', href: '/dashboard/payments', priority: true, showPaymentBadge: true },
      { icon: HardDrive, label: 'Storage', href: '/storage', priority: true },
      { icon: Settings, label: 'Settings', href: '/dashboard/settings', priority: false },
    ],
  },
];

/* ═══ Ek nav item ═══ */
function NavItem({ href, icon: Icon, label, active, prefetch, badge, tone = 'primary', small, index = 0, onClick }: {
  href: string; icon: any; label: string; active: boolean; prefetch?: boolean;
  badge?: number | null; tone?: 'primary' | 'red'; small?: boolean; index?: number; onClick?: () => void;
}) {
  return (
    <Link href={href} prefetch={prefetch} onClick={onClick}
      style={{ ['--i' as any]: index }}
      className={cn(
        "sb-in group relative flex items-center gap-3 rounded-xl px-3 transition-all duration-300",
        small ? "h-9 text-[12px]" : "h-11 text-[13px]",
        active
          ? "font-bold text-primary bg-gradient-to-r from-primary/20 via-primary/5 to-transparent"
          : "text-muted-foreground hover:text-primary hover:bg-white/[0.04] hover:translate-x-1"
      )}>
      {active && (
        <span className="absolute left-0 top-1/2 -translate-y-1/2 h-6 w-[3px] rounded-full bg-primary shadow-[0_0_14px_hsl(var(--primary))]" />
      )}
      <span className={cn(
        "grid place-items-center shrink-0 rounded-lg transition-all duration-300 group-hover:scale-110 group-hover:-rotate-6",
        small ? "h-6 w-6" : "h-7 w-7",
        active ? "bg-primary/20 shadow-[0_0_14px_hsl(var(--primary)/0.35)]" : "group-hover:bg-primary/10"
      )}>
        <Icon className={small ? "w-3.5 h-3.5" : "w-4 h-4"} />
      </span>
      <span className="flex-1 text-left truncate">{label}</span>
      {badge != null && badge > 0 && (
        <span className={cn(
          "sb-anim shrink-0 min-w-[20px] h-5 px-1.5 rounded-full text-[10px] font-bold flex items-center justify-center",
          tone === 'red' ? "bg-destructive text-white" : "bg-primary text-primary-foreground"
        )} style={{ animation: `${tone === 'red' ? 'sb-pulse-red' : 'sb-pulse'} 2s infinite` }}>
          {badge > 9 ? '9+' : badge}
        </span>
      )}
    </Link>
  );
}

export function DashboardSidebar() {
  const pathname = usePathname();
  const auth = useAuth();
  const firestore = useFirestore();
  const { user } = useUser();
  const router = useRouter();
  const { toast } = useToast();

  const [networkOpen, setNetworkOpen] = useState(pathname.startsWith('/network'));

  useEffect(() => {
    if (pathname.startsWith('/network')) {
      setNetworkOpen(true);
    }
  }, [pathname]);

  const handleLogout = useCallback(async () => {
    if (!auth) return;
    try {
      await signOut(auth);
      toast({ title: "Signed Out", description: "You have been logged out of your studio." });
      router.push('/login');
    } catch (error: any) {
      toast({ variant: "destructive", title: "Logout Failed", description: error.message });
    }
  }, [auth, router, toast]);

  const galleriesQuery = useMemo(() => {
    if (!firestore || !user) return null;
    return query(collection(firestore, 'galleries'), where('userId', '==', user.uid));
  }, [firestore, user?.uid]);

  const { data: galleries } = useCollection(galleriesQuery);

  const profileRef = useMemo(() => {
    if (!firestore || !user) return null;
    return doc(firestore, 'users', user.uid);
  }, [firestore, user?.uid]);

  const { data: profile } = useDoc(profileRef);

  // ✅ Pending bookings count
  const pendingBookingsQuery = useMemo(() => {
    if (!firestore || !user) return null;
    return query(
      collection(firestore, 'bookings'),
      where('photographerId', '==', user.uid),
      where('status', '==', 'pending')
    );
  }, [firestore, user?.uid]);

  const { data: pendingBookings } = useCollection(pendingBookingsQuery);
  const pendingBookingsCount = pendingBookings?.length || 0;

  // ✅ Overdue payments count
  const allBookingsQuery = useMemo(() => {
    if (!firestore || !user) return null;
    return query(collection(firestore, 'bookings'), where('photographerId', '==', user.uid));
  }, [firestore, user?.uid]);

  const { data: allBookings } = useCollection(allBookingsQuery);

  const overduePaymentsCount = useMemo(() => {
    if (!allBookings) return 0;
    const now = new Date();
    let count = 0;
    allBookings.forEach((b: any) => {
      if (b.status === 'auto_cancelled' || b.status === 'manually_cancelled') return;
      (b.invoice?.paymentSchedule || []).forEach((p: any) => {
        if (p.status !== 'paid' && p.dueDate && new Date(p.dueDate) < now) {
          count++;
        }
      });
    });
    return count;
  }, [allBookings]);

  const incomingQuery = useMemo(() => {
    if (!firestore || !user) return null;
    return query(
      collection(firestore, 'networkRequests'),
      where('professionalId', '==', user.uid),
      where('status', '==', 'pending')
    );
  }, [firestore, user?.uid]);

  const { data: incomingRequests } = useCollection(incomingQuery);
  const newRequestsCount = incomingRequests?.length || 0;

  const networkProfileRef = useMemo(() => {
    if (!firestore || !user) return null;
    return doc(firestore, 'networkProfiles', user.uid);
  }, [firestore, user?.uid]);

  const { data: myNetworkProfile } = useDoc(networkProfileRef);
  const hasNetworkProfile = !!myNetworkProfile;

  const savedCount = profile?.savedNetworkProfiles?.length || 0;

  const currentPlan = useMemo(() => {
    const planId = (profile?.planId as PlanId) || 'starter';
    return HAFASH_PLANS[planId] || DEFAULT_PLAN;
  }, [profile?.planId]);

  // ✅ ASAL STORAGE (Server API se)
  const [usageStats, setUsageStats] = useState({ usageGb: 0, usagePercent: 0 });
  const [storageLoading, setStorageLoading] = useState(true);

  useEffect(() => {
    const userId = user?.uid;
    if (!userId) {
      setStorageLoading(false);
      return;
    }

    async function fetchStorage() {
      try {
        const res = await fetch(`/api/storage-stats?userId=${userId}`);
        const data = await res.json();

        if (data.success) {
          const usageGb = data.usedGb || 0;
          const usagePercent = currentPlan.storageGb > 0
            ? Math.min((usageGb / currentPlan.storageGb) * 100, 100)
            : 0;
          setUsageStats({ usageGb, usagePercent });
        }
      } catch (err) {
        console.error('[STORAGE_FETCH]', err);
      } finally {
        setStorageLoading(false);
      }
    }

    fetchStorage();
  }, [user?.uid, currentPlan.storageGb]);

  const networkActive = pathname.startsWith('/network');

  const networkItems = [
    { icon: Search, label: 'Find Professionals', href: '/network', exact: true },
    {
      icon: UserCircle,
      label: hasNetworkProfile ? 'My Profile' : 'Create Profile',
      href: hasNetworkProfile ? `/network/professional/${user?.uid}` : '/network/join',
    },
    { icon: Send, label: 'My Requests', href: '/network/requests' },
    { icon: Inbox, label: 'Incoming', href: '/network/incoming', badge: newRequestsCount > 0 ? newRequestsCount : null },
    { icon: MessageSquare, label: 'Messages', href: '/network/messages' },
    { icon: Heart, label: 'Saved', href: '/network/saved', badge: savedCount > 0 ? savedCount : null },
    { icon: CalendarDays, label: 'My Availability', href: '/network/availability' },
  ];

  const isHigh = usageStats.usagePercent >= 90;
  const initials = (user?.displayName || user?.email || 'H').trim().slice(0, 1).toUpperCase();
  let rowIndex = 0;

  return (
    <aside className="relative w-64 h-screen sticky top-0 hidden lg:flex flex-col overflow-hidden border-r border-primary/15 bg-gradient-to-b from-[#17140d]/95 via-card/90 to-[#0d0c09]/95 backdrop-blur-2xl shadow-[10px_0_60px_rgba(0,0,0,0.5)]">
      <style dangerouslySetInnerHTML={{ __html: NAV_CSS }} />

      {/* ambient glows */}
      <div className="sb-anim pointer-events-none absolute -top-24 -left-16 h-56 w-56 rounded-full bg-primary/20 blur-3xl" style={{ animation: 'sb-aurora 10s ease-in-out infinite' }} />
      <div className="sb-anim pointer-events-none absolute bottom-10 -right-20 h-56 w-56 rounded-full bg-amber-600/10 blur-3xl" style={{ animation: 'sb-aurora 14s ease-in-out infinite reverse' }} />
      {/* gold edge line */}
      <div className="pointer-events-none absolute right-0 top-0 h-full w-px bg-gradient-to-b from-transparent via-primary/60 to-transparent" />

      {/* ═══ LOGO ═══ */}
      <div className="relative p-7 pb-6">
        <Link href="/dashboard" className="flex items-center justify-center gap-2 group">
          <img
            src="/hafash-logo.png"
            alt="Hafash Logo"
            className="w-[60px] h-[60px] min-w-[60px] min-h-[60px] shrink-0 object-contain transition-transform duration-700 group-hover:scale-110 group-hover:rotate-[8deg] drop-shadow-[0_0_14px_hsl(var(--primary)/0.5)]"
          />
          <span className="text-[24px] font-headline font-bold sb-gold italic tracking-tighter">Hafash.pk</span>
        </Link>
        <div className="mt-6 h-px bg-gradient-to-r from-transparent via-primary/40 to-transparent" />
      </div>

      <nav className="relative flex-1 px-4 pb-6 space-y-5 overflow-y-auto sb-scroll custom-scrollbar">

        {/* ✅ ADMIN PANEL (sirf admin ko) */}
        {profile?.isAdmin === true && (
          <Link href="/admin" style={{ ['--i' as any]: rowIndex++ }}
            className="sb-in sb-border sb-shine group relative flex items-center gap-3 rounded-2xl border border-primary/25 bg-gradient-to-br from-primary/20 via-primary/10 to-transparent px-3.5 h-14 shadow-[0_0_30px_hsl(var(--primary)/0.15)] hover:shadow-[0_0_40px_hsl(var(--primary)/0.3)] hover:-translate-y-0.5 transition-all duration-300">
            <span className="sb-anim grid place-items-center h-9 w-9 rounded-xl bg-primary/20 text-primary" style={{ animation: 'sb-float 3s ease-in-out infinite' }}>
              <Shield className="w-4 h-4" />
            </span>
            <span className="flex-1 leading-tight">
              <span className="block text-[13px] font-bold text-primary">Admin Panel</span>
              <span className="block text-[10px] text-primary/60">Full access</span>
            </span>
          </Link>
        )}

        {MENU_SECTIONS.map((section) => (
          <div key={section.label} className="space-y-1">
            <p className="px-3 mb-2 flex items-center gap-2 text-[9px] font-bold uppercase tracking-[0.25em] text-muted-foreground/50">
              <span className="h-px w-3 bg-primary/40" />{section.label}
            </p>

            {section.items.map((item: any) => {
              const isActive = pathname === item.href || (item.href !== '/dashboard' && pathname.startsWith(item.href + '/'));
              const badge = item.showBadge ? pendingBookingsCount : item.showPaymentBadge ? overduePaymentsCount : null;
              return (
                <NavItem key={item.href} href={item.href} icon={item.icon} label={item.label}
                  active={isActive} prefetch={item.priority} badge={badge}
                  tone={item.showPaymentBadge ? 'red' : 'primary'} index={rowIndex++} />
              );
            })}
          </div>
        ))}

        {/* ═══ MARKETPLACE ═══ */}
        <div className="pt-4 border-t border-primary/10">
          <button
            type="button"
            onClick={() => setNetworkOpen((open) => !open)}
            className="w-full px-3 flex items-center justify-between text-[9px] font-bold uppercase tracking-[0.25em] text-muted-foreground/50 hover:text-primary transition-colors mb-2"
          >
            <span className="flex items-center gap-2"><span className="h-px w-3 bg-primary/40" />Marketplace</span>
            <ChevronDown className={cn("w-3 h-3 transition-transform duration-500", networkOpen && "rotate-180")} />
          </button>

          <NavItem href="/network" icon={Sparkles} label="Hafash Network" active={networkActive}
            badge={newRequestsCount} index={rowIndex++} />

          <div className={cn("grid transition-[grid-template-rows,opacity] duration-500 ease-out", networkOpen ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0")}>
            <div className="overflow-hidden">
              <div className="ml-5 mt-1 pl-3 border-l border-primary/20 space-y-0.5">
                {networkItems.map((item: any, i: number) => {
                  const isActive = item.exact
                    ? pathname === item.href
                    : pathname === item.href || pathname.startsWith(item.href + '/');
                  return (
                    <NavItem key={item.href} href={item.href} icon={item.icon} label={item.label}
                      active={isActive} badge={item.badge} small index={i} />
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </nav>

      {/* ═══ FOOTER ═══ */}
      <div className="relative p-4 border-t border-primary/15 space-y-3 bg-black/20 backdrop-blur-xl">
        {/* storage */}
        <div className="rounded-2xl border border-primary/15 bg-background/40 p-3.5">
          <div className="flex items-center justify-between text-[10px] uppercase font-bold tracking-wider mb-2">
            <span className="flex items-center gap-1.5 text-muted-foreground"><HardDrive className="w-3 h-3 text-primary" />Storage</span>
            <span className={cn("text-primary", isHigh && "text-destructive")}>
              {storageLoading ? "..." : usageStats.usageGb.toFixed(1)} / {currentPlan.storageGb} GB
            </span>
          </div>
          <div className="h-1.5 w-full bg-white/5 rounded-full overflow-hidden">
            <div
              className={cn("sb-bar sb-shine h-full rounded-full",
                isHigh ? "bg-gradient-to-r from-destructive to-red-400" : "bg-gradient-to-r from-primary/60 to-primary shadow-[0_0_10px_hsl(var(--primary)/0.6)]")}
              style={{ width: `${usageStats.usagePercent}%` }}
            />
          </div>
        </div>

        {/* user chip */}
        <div className="flex items-center gap-3 rounded-2xl px-2 py-1.5">
          <span className="grid place-items-center h-9 w-9 rounded-full bg-gradient-to-br from-primary to-amber-700 text-primary-foreground text-sm font-bold shadow-[0_0_14px_hsl(var(--primary)/0.4)]">{initials}</span>
          <div className="min-w-0 flex-1 leading-tight">
            <p className="truncate text-[12px] font-bold text-white/90">{user?.displayName || user?.email}</p>
            <p className="text-[10px] uppercase tracking-widest text-primary/70">{currentPlan.name}</p>
          </div>
        </div>

        <button
          onClick={handleLogout}
          className="group w-full flex items-center gap-3 h-11 px-3 rounded-xl text-destructive font-bold text-[13px] hover:bg-destructive/10 hover:translate-x-1 transition-all duration-300"
        >
          <LogOut className="w-4 h-4 transition-transform duration-300 group-hover:-translate-x-0.5" />
          Logout
        </button>
      </div>
    </aside>
  );
}