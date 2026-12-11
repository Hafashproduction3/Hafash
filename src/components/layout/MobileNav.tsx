'use client';

import { useState, useMemo, useEffect } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Menu, LogOut, LayoutDashboard, PlusCircle, Heart, HardDrive, Settings, Package,
  Users, CreditCard, MessageSquare, Search, CalendarDays, ChevronDown, UserCircle,
  Send, Inbox, Sparkles, Shield,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetTrigger, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { useAuth, useUser, useFirestore, useCollection, useDoc } from '@/firebase';
import { signOut } from 'firebase/auth';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import { collection, query, where, doc } from 'firebase/firestore';
import { calculateUsageGb, HAFASH_PLANS, type PlanId, DEFAULT_PLAN } from '@/lib/plans';
import { NAV_CSS } from './DashboardSidebar';

const navItems = [
  { icon: LayoutDashboard, label: 'Dashboard', href: '/dashboard' },
  { icon: PlusCircle, label: 'Create Event', href: '/events/create' },
  { icon: Users, label: 'Clients', href: '/clients' },
  { icon: CreditCard, label: 'Payments', href: '/payments' },
  { icon: MessageSquare, label: 'Communications', href: '/communications' },
  { icon: Package, label: 'Album Selections', href: '/album-selections' },
  { icon: Heart, label: 'Workflow Portal', href: '/favorites' },
  { icon: HardDrive, label: 'Storage', href: '/storage' },
  { icon: Settings, label: 'Settings', href: '/dashboard/settings' },
];

function Row({ href, icon: Icon, label, active, badge, small, index = 0, onClick }: {
  href: string; icon: any; label: string; active: boolean; badge?: number | null; small?: boolean; index?: number; onClick: () => void;
}) {
  return (
    <Link href={href} onClick={onClick} style={{ ['--i' as any]: index }}
      className={cn(
        "sb-in group relative flex items-center gap-3 rounded-xl px-3 transition-all duration-300",
        small ? "h-10 text-xs" : "h-12 text-sm",
        active ? "font-bold text-primary bg-gradient-to-r from-primary/20 via-primary/5 to-transparent"
               : "text-muted-foreground active:bg-primary/10 hover:text-primary hover:bg-white/[0.04]"
      )}>
      {active && <span className="absolute left-0 top-1/2 -translate-y-1/2 h-6 w-[3px] rounded-full bg-primary shadow-[0_0_14px_hsl(var(--primary))]" />}
      <span className={cn("grid place-items-center shrink-0 rounded-lg", small ? "h-7 w-7" : "h-8 w-8", active && "bg-primary/20 shadow-[0_0_14px_hsl(var(--primary)/0.35)]")}>
        <Icon className={small ? "w-4 h-4" : "w-5 h-5"} />
      </span>
      <span className="flex-1 text-left truncate">{label}</span>
      {badge != null && badge > 0 && (
        <span className="sb-anim shrink-0 min-w-[20px] h-5 px-1.5 rounded-full bg-primary text-primary-foreground text-[10px] font-bold flex items-center justify-center" style={{ animation: 'sb-pulse 2s infinite' }}>
          {badge > 9 ? '9+' : badge}
        </span>
      )}
    </Link>
  );
}

export function MobileNav() {
  const [open, setOpen] = useState(false);
  const [networkOpen, setNetworkOpen] = useState(false);
  const pathname = usePathname();
  const auth = useAuth();
  const firestore = useFirestore();
  const { user } = useUser();
  const router = useRouter();
  const { toast } = useToast();

  useEffect(() => {
    if (pathname.startsWith('/network')) {
      setNetworkOpen(true);
    }
  }, [pathname]);

  const handleLogout = async () => {
    if (!auth) return;
    try {
      await signOut(auth);
      setOpen(false);
      toast({ title: "Signed Out", description: "You have been logged out of your studio." });
      router.push('/login');
    } catch (error: any) {
      toast({ variant: "destructive", title: "Logout Failed", description: error.message });
    }
  };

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

  const usageGb = useMemo(() => calculateUsageGb(galleries), [galleries]);
  const usagePercent = useMemo(() => {
    if (currentPlan.storageGb <= 0) return 0;
    return Math.min((usageGb / currentPlan.storageGb) * 100, 100);
  }, [usageGb, currentPlan.storageGb]);

  const networkItems = [
    { icon: Search, label: 'Find Professionals', href: '/network', exact: true },
    {
      icon: UserCircle,
      label: hasNetworkProfile ? 'My Profile' : 'Create Profile',
      href: hasNetworkProfile ? `/network/professional/${user?.uid}` : '/network/join',
    },
    { icon: Send, label: 'My Requests', href: '/network/requests' },
    { icon: Inbox, label: 'Incoming Requests', href: '/network/incoming', badge: newRequestsCount > 0 ? newRequestsCount : null },
    { icon: MessageSquare, label: 'Messages', href: '/network/messages' },
    { icon: Heart, label: 'Saved', href: '/network/saved', badge: savedCount > 0 ? savedCount : null },
    { icon: CalendarDays, label: 'My Availability', href: '/network/availability' },
  ];

  const close = () => setOpen(false);
  const initials = (user?.displayName || user?.email || 'H').trim().slice(0, 1).toUpperCase();

  return (
    <div className="lg:hidden flex items-center justify-between p-4 border-b border-primary/15 bg-background/70 backdrop-blur-2xl sticky top-0 z-40 h-20 shadow-[0_10px_40px_rgba(0,0,0,0.4)]">
      <style dangerouslySetInnerHTML={{ __html: NAV_CSS }} />
      <Link href="/dashboard" className="flex items-center gap-2">
        <img src="/hafash-logo.png" alt="Hafash Logo" className="h-10 w-auto object-contain drop-shadow-[0_0_10px_hsl(var(--primary)/0.5)]" />
        <span className="text-xl font-headline font-bold sb-gold italic tracking-tighter">Hafash.pk</span>
      </Link>

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger asChild>
          <Button variant="ghost" size="icon" className="text-primary hover:bg-primary/10 h-12 w-12 rounded-full relative border border-primary/20 active:scale-90 transition-transform">
            <Menu className="w-7 h-7" />
            {newRequestsCount > 0 && (
              <span className="absolute top-2 right-2 w-2.5 h-2.5 rounded-full bg-primary" style={{ animation: 'sb-pulse 2s infinite' }} />
            )}
          </Button>
        </SheetTrigger>

        <SheetContent side="left" className="relative overflow-hidden bg-gradient-to-b from-[#17140d] via-card to-[#0d0c09] border-r border-primary/20 p-0 flex flex-col w-72 lg:w-80">
          <div className="sb-anim pointer-events-none absolute -top-20 -left-16 h-56 w-56 rounded-full bg-primary/20 blur-3xl" style={{ animation: 'sb-aurora 10s ease-in-out infinite' }} />

          <SheetHeader className="relative p-6 border-b border-primary/15 text-left">
            <Link href="/dashboard" onClick={close} className="flex items-center gap-3">
              <img src="/hafash-logo.png" alt="Hafash Logo" className="h-10 lg:h-12 w-auto object-contain drop-shadow-[0_0_10px_hsl(var(--primary)/0.5)]" />
              <SheetTitle className="text-xl lg:text-2xl font-headline font-bold sb-gold italic tracking-tighter">Hafash.pk</SheetTitle>
            </Link>
          </SheetHeader>

          <nav className="relative flex-1 px-4 py-6 space-y-1 overflow-y-auto sb-scroll custom-scrollbar">

            {/* ✅ ADMIN PANEL (Mobile) */}
            {profile?.isAdmin === true && (
              <Link href="/admin" onClick={close}
                className="sb-border sb-shine mb-4 flex items-center gap-3 h-14 px-3.5 rounded-2xl border border-primary/25 bg-gradient-to-br from-primary/20 via-primary/10 to-transparent shadow-[0_0_30px_hsl(var(--primary)/0.15)]">
                <span className="grid place-items-center h-9 w-9 rounded-xl bg-primary/20 text-primary"><Shield className="w-5 h-5" /></span>
                <span className="flex-1 leading-tight">
                  <span className="block text-sm font-bold text-primary">Admin Panel</span>
                  <span className="block text-[10px] text-primary/60">Full access</span>
                </span>
              </Link>
            )}

            {navItems.map((item, i) => (
              <Row key={item.href} href={item.href} icon={item.icon} label={item.label} index={i} onClick={close}
                active={pathname === item.href || (item.href !== '/dashboard' && pathname.startsWith(item.href + '/'))} />
            ))}

            <div className="pt-3 mt-3 border-t border-primary/15">
              <button
                type="button"
                onClick={() => setNetworkOpen((o) => !o)}
                className={cn(
                  "w-full flex items-center gap-3 h-12 px-3 rounded-xl transition-all duration-300",
                  pathname.startsWith('/network')
                    ? "bg-gradient-to-r from-primary/20 to-primary/5 text-primary font-bold border border-primary/25"
                    : "text-muted-foreground hover:text-primary hover:bg-white/[0.04]"
                )}
              >
                <span className={cn("grid place-items-center h-8 w-8 rounded-lg", pathname.startsWith('/network') && "bg-primary/20")}>
                  <Sparkles className="w-5 h-5" />
                </span>
                <span className="text-sm flex-1 text-left">Hafash Network</span>
                {newRequestsCount > 0 && <span className="w-2 h-2 rounded-full bg-primary" style={{ animation: 'sb-pulse 2s infinite' }} />}
                <ChevronDown className={cn("w-4 h-4 transition-transform duration-500", networkOpen && "rotate-180")} />
              </button>

              <div className={cn("grid transition-[grid-template-rows,opacity] duration-500 ease-out", networkOpen ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0")}>
                <div className="overflow-hidden">
                  <div className="ml-5 mt-2 pl-3 border-l-2 border-primary/20 space-y-1">
                    {networkItems.map((item: any, i: number) => {
                      const isActive = item.exact
                        ? pathname === item.href
                        : pathname === item.href || pathname.startsWith(item.href + '/');
                      return (
                        <Row key={item.href} href={item.href} icon={item.icon} label={item.label}
                          active={isActive} badge={item.badge} small index={i} onClick={close} />
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          </nav>

          <div className="relative p-5 border-t border-primary/15 space-y-4 bg-black/20">
            <div className="rounded-2xl border border-primary/15 bg-background/40 p-4">
              <div className="flex items-center justify-between text-[10px] mb-2 font-bold uppercase tracking-wider">
                <span className="flex items-center gap-1.5 text-muted-foreground"><HardDrive className="w-3 h-3 text-primary" />Storage</span>
                <span className={cn("text-primary", usagePercent >= 90 && "text-destructive")}>{usageGb.toFixed(1)}GB / {currentPlan.storageGb}GB</span>
              </div>
              <div className="h-1.5 w-full bg-white/5 rounded-full overflow-hidden">
                <div
                  className={cn("sb-bar sb-shine h-full rounded-full",
                    usagePercent >= 90 ? "bg-gradient-to-r from-destructive to-red-400" : "bg-gradient-to-r from-primary/60 to-primary shadow-[0_0_10px_hsl(var(--primary)/0.6)]")}
                  style={{ width: `${usagePercent}%` }}
                />
              </div>
            </div>

            <div className="flex items-center gap-3 px-1">
              <span className="grid place-items-center h-9 w-9 rounded-full bg-gradient-to-br from-primary to-amber-700 text-primary-foreground text-sm font-bold">{initials}</span>
              <div className="min-w-0 flex-1 leading-tight">
                <p className="truncate text-[12px] font-bold text-white/90">{user?.displayName || user?.email}</p>
                <p className="text-[10px] uppercase tracking-widest text-primary/70">{currentPlan.name}</p>
              </div>
            </div>

            <button onClick={handleLogout}
              className="w-full flex items-center gap-3 h-12 px-3 rounded-xl text-destructive font-bold hover:bg-destructive/10 active:scale-95 transition-all">
              <LogOut className="w-5 h-5" />
              Logout
            </button>
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}