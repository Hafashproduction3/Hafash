"use client";

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useUser } from '@/firebase';
import { DashboardSidebar } from '@/components/layout/DashboardSidebar';
import { MobileNav } from '@/components/layout/MobileNav';
import { VipBackground } from '@/components/layout/VipBackground';
import { HafashLoader } from '@/components/ui/hafash-loader';
import { NotificationBell } from '@/components/network/NotificationBell';
import { NotificationPermission } from '@/components/network/NotificationPermission';
import { stopImpersonating } from '@/lib/impersonate';
import { GlobalBanner } from '@/components/layout/GlobalBanner';
import { ContactSupportWidget } from '@/components/dashboard/ContactSupportWidget';
import GlobalFaceIndexer from '@/components/gallery/GlobalFaceIndexer';

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const { user, loading } = useUser();
  const router = useRouter();
  const [isImpersonating, setIsImpersonating] = useState(false);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      setIsImpersonating(sessionStorage.getItem('impersonating') === 'true');
    }

    if (!loading) {
      if (!user) {
        router.push('/login');
      } else if (!user.emailVerified) {
        router.push('/verify-email');
      }
    }
  }, [user, loading, router]);

  if (loading || !user || !user.emailVerified) {
    return (
      <HafashLoader text="Authenticating Studio Workspace..." />
    );
  }

  return (
    // `isolate` + (bg-background hata diya): VipBackground (-z-10) sidebar aur content ke peeche rehta hai,
    // body ka bg-background uske neeche already maujood hai.
    <div className="relative isolate flex flex-col lg:flex-row min-h-screen">
      <VipBackground />

      {/* ═══ ADMIN BANNER ═══ */}
      {isImpersonating && (
        <div className="fixed top-0 left-0 right-0 z-[100] bg-red-600 text-white text-center py-2 text-sm font-bold flex items-center justify-center gap-4 shadow-lg">
          You are logged in as {user.email}
          <button
            onClick={() => stopImpersonating()}
            className="bg-white text-red-600 px-3 py-1 rounded-md text-xs uppercase tracking-wider hover:bg-gray-200 transition-colors"
          >
            Return to Admin
          </button>
        </div>
      )}

      <DashboardSidebar />
      <MobileNav />
      <main className={`flex-1 min-w-0 lg:overflow-y-auto flex flex-col ${isImpersonating ? 'pt-12' : ''}`}>

        {/* ═══ GLOBAL ANNOUNCEMENT BANNER ═══ */}
        <GlobalBanner />

        {/* ═══ TOP BAR (Support + Bell Icon) ═══ */}
        <div className="sticky top-0 z-30 backdrop-blur-xl bg-background/50 border-b border-primary/10 lg:border-b-0 lg:bg-transparent lg:backdrop-blur-none">
          <div className="max-w-6xl mx-auto px-6 lg:px-12 flex items-center justify-end h-16 lg:h-20 gap-3">
            <ContactSupportWidget />
            <NotificationBell />
          </div>
        </div>

        {/* ═══ MAIN CONTENT ═══ */}
        <div className="p-6 lg:p-12 lg:pt-4 flex-1">
          <div className="max-w-6xl mx-auto">
            {children}
          </div>
        </div>
      </main>

      {/* ═══ NOTIFICATION PERMISSION POPUP ═══ */}
      <NotificationPermission />

      {/* ═══ BACKGROUND FACE INDEXER (upload ke baad chalta hai) ═══ */}
      <GlobalFaceIndexer />
    </div>
  );
}