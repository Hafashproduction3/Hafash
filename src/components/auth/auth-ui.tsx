"use client";
// Rakhein: src/components/auth/auth-ui.tsx
import { useId, type ReactNode, type ComponentProps, type ElementType } from 'react';
import Link from 'next/link';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';

export const cta =
  'w-full h-14 rounded-xl text-base font-bold bg-primary text-primary-foreground hover:bg-primary/90 shadow-[0_12px_40px_-12px_hsl(var(--primary)/0.7)] transition-transform active:scale-[0.99]';

export function AuthShell({ title, subtitle, children, wide }: {
  title: string; subtitle: string; children: ReactNode; wide?: boolean;
}) {
  const corner = 'absolute h-10 w-10 border-primary';
  return (
    <main className="min-h-screen bg-background lg:grid lg:grid-cols-[5fr_6fr]">
      {/* Viewfinder panel. public/auth-cover.jpg mein apni wedding photo rakhein */}
      <aside
        className="hidden lg:flex sticky top-0 h-screen flex-col justify-between p-14 text-white bg-cover bg-center"
        style={{ backgroundImage: "linear-gradient(180deg,rgba(18,12,8,.35),rgba(18,12,8,.92)),url('/auth-cover.jpg'),radial-gradient(circle at 70% 25%,#7a5226,#1c120b 65%)" }}
      >
        <div aria-hidden className="pointer-events-none absolute inset-7">
          <span className={cn(corner, 'left-0 top-0 border-l-2 border-t-2')} />
          <span className={cn(corner, 'right-0 top-0 border-r-2 border-t-2')} />
          <span className={cn(corner, 'bottom-0 left-0 border-b-2 border-l-2')} />
          <span className={cn(corner, 'bottom-0 right-0 border-b-2 border-r-2')} />
          <span className="absolute left-1/2 top-[38%] h-20 w-28 -translate-x-1/2 border border-white/40 motion-safe:animate-in motion-safe:zoom-in-150 motion-safe:fade-in duration-1000" />
        </div>
        <Link href="/" className="relative flex items-center gap-2">
          <img src="/hafash-logo.png" alt="" className="h-14 w-auto" />
          <span className="font-headline text-3xl font-bold italic">Hafash.pk</span>
        </Link>
        <div className="relative max-w-md">
          <p className="font-headline text-5xl font-bold leading-[1.1]">Har yaadgar lamha, aap ke naam se.</p>
          <p className="mt-5 text-lg leading-relaxed text-white/70">
            Client galleries, bookings aur locations, sab ek jagah.
          </p>
        </div>
      </aside>

      <section className="flex justify-center px-5 py-10 sm:px-10">
        <div className={cn('w-full self-center', wide ? 'max-w-xl' : 'max-w-md')}>
          <Link href="/" className="mb-10 flex items-center gap-2 lg:hidden">
            <img src="/hafash-logo.png" alt="" className="h-12 w-auto" />
            <span className="font-headline text-2xl font-bold italic text-primary">Hafash.pk</span>
          </Link>
          <h1 className="font-headline text-4xl font-bold tracking-tight">{title}</h1>
          <p className="mt-2 mb-8 text-muted-foreground">{subtitle}</p>
          {children}
        </div>
      </section>
    </main>
  );
}

export function Field({ label, icon: Icon, right, className, ...props }:
  ComponentProps<'input'> & { label: string; icon: ElementType; right?: ReactNode }) {
  const id = useId();
  return (
    <div className="space-y-2">
      <Label htmlFor={id} className="text-sm font-medium">{label}</Label>
      <div className="group relative">
        <Icon className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground group-focus-within:text-primary" />
        <Input id={id} {...props}
          className={cn('h-[52px] rounded-xl border-border bg-card pl-11 pr-11 focus-visible:border-primary', className)} />
        {right && <div className="absolute right-4 top-1/2 flex -translate-y-1/2">{right}</div>}
      </div>
    </div>
  );
}