"use client";

import { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  signInWithEmailAndPassword, sendPasswordResetEmail, setPersistence,
  browserLocalPersistence, browserSessionPersistence,
} from 'firebase/auth';
import { Mail, Lock, Loader2, ArrowRight, ArrowLeft, Eye, EyeOff } from 'lucide-react';
import { useAuth, useUser } from '@/firebase';
import { getFirebaseErrorMessage } from '@/lib/firebase-errors';
import { useToast } from '@/hooks/use-toast';
import { HafashLoader } from '@/components/ui/hafash-loader';

const input =
  'peer h-14 w-full rounded-2xl border border-white/10 bg-white/[0.04] pl-12 pr-12 text-base text-white outline-none transition placeholder:text-white/30 hover:border-white/20 focus:border-primary focus:bg-white/[0.07] focus:ring-4 focus:ring-primary/15';
const icon = 'pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-white/40 peer-focus:text-primary';

/* Aperture ko narmi se khulne/band hone deta hai */
function useSmooth(target: number) {
  const [value, setValue] = useState(target);
  const current = useRef(target);
  useEffect(() => {
    let frame = 0;
    const step = () => {
      const diff = target - current.current;
      current.current = Math.abs(diff) < 0.3 ? target : current.current + diff * 0.12;
      setValue(current.current);
      if (current.current !== target) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [target]);
  return value;
}

const css = `
@keyframes dial { to { transform: rotate(360deg) } }
@keyframes shake { 20%,60% { transform: translateX(-9px) } 40%,80% { transform: translateX(9px) } }
@keyframes shine { 0%,60% { transform: translateX(-120%) } 100% { transform: translateX(420%) } }
.dial { transform-origin: 200px 200px; animation: dial 90s linear infinite }
.shake { animation: shake .45s }
.shine { animation: shine 4.5s ease-in-out infinite }
@media (prefers-reduced-motion: reduce) { .dial,.shake,.shine { animation: none } }
`;

/* Lens aperture: password likhte waqt band hota hai, "show" par khul jata hai */
function Aperture({ open }: { open: number }) {
  const point = (r: number, i: number) => {
    const a = (Math.PI / 3) * i;
    return [200 + r * Math.cos(a), 200 + r * Math.sin(a)];
  };
  const hole = [0, 1, 2, 3, 4, 5].map((i) => point(open, i));
  return (
    <svg viewBox="0 0 400 400" aria-hidden className="w-full max-w-[420px]">
      <defs>
        <radialGradient id="glow">
          <stop offset="0" stopColor="#fff4df" />
          <stop offset="1" stopColor="hsl(var(--primary))" />
        </radialGradient>
      </defs>
      <circle cx="200" cy="200" r="196" fill="none" stroke="white" strokeOpacity=".12" />
      <circle className="dial" cx="200" cy="200" r="184" fill="none" stroke="white" strokeOpacity=".25" strokeWidth="8" strokeDasharray="1 11" />
      <circle cx="200" cy="200" r="168" fill="#17130f" stroke="hsl(var(--primary))" strokeWidth="2" />
      <polygon points={hole.join(' ')} fill="url(#glow)" />
      {hole.map(([x, y], i) => {
        // blade ki line: hexagon ke kinare ko bahar ring tak barhayein
        const [px, py] = hole[(i + 5) % 6];
        const dx = (x - px) / open, dy = (y - py) / open;
        const b = (x - 200) * dx + (y - 200) * dy;
        const t = -b + Math.sqrt(b * b - (open * open - 168 * 168));
        return <line key={i} x1={x} y1={y} x2={x + dx * t} y2={y + dy * t} stroke="white" strokeOpacity=".22" strokeWidth="1.5" />;
      })}
    </svg>
  );
}

export default function LoginPage() {
  const [mode, setMode] = useState<'login' | 'reset'>('login');
  const [loading, setLoading] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [capsOn, setCapsOn] = useState(false);
  const [remember, setRemember] = useState(true);
  const [failed, setFailed] = useState(false);
  const open = useSmooth(showPassword ? 130 : Math.max(24, 86 - password.length * 6));
  const fStop = (200 / open).toFixed(1);

  const auth = useAuth();
  const { user, loading: authLoading } = useUser();
  const router = useRouter();
  const { toast } = useToast();
  const isReset = mode === 'reset';

  useEffect(() => {
    if (!authLoading && user) router.push(user.emailVerified ? '/dashboard' : '/verify-email');
  }, [user, authLoading, router]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!auth || loading) return;
    setLoading(true);
    setFailed(false);
    try {
      if (isReset) {
        await sendPasswordResetEmail(auth, email.trim());
        toast({ title: 'Reset Email Sent', description: 'Apna inbox aur spam folder check karein.' });
        setMode('login');
        return;
      }
      await setPersistence(auth, remember ? browserLocalPersistence : browserSessionPersistence);
      const { user: signedIn } = await signInWithEmailAndPassword(auth, email.trim(), password);
      toast(signedIn.emailVerified
        ? { title: 'Success', description: 'Welcome back!' }
        : { title: 'Verify Your Email', description: 'Dashboard se pehle email verify karein.' });
      router.push(signedIn.emailVerified ? '/dashboard' : '/verify-email');
    } catch (error) {
      setFailed(true);
      toast({ variant: 'destructive', ...getFirebaseErrorMessage(error) });
    } finally {
      setLoading(false);
    }
  };

  if (authLoading) return <HafashLoader text="Preparing Your Studio..." />;

  return (
    <main className="min-h-screen bg-[#0e0b09] text-white lg:grid lg:grid-cols-[1.1fr_1fr]"
      onMouseMove={(e) => {
        const el = e.currentTarget;
        el.style.setProperty('--x', `${e.clientX}px`);
        el.style.setProperty('--y', `${e.clientY}px`);
        el.style.setProperty('--mx', String(e.clientX / window.innerWidth - 0.5));
        el.style.setProperty('--my', String(e.clientY / window.innerHeight - 0.5));
      }}>
      <style>{css}</style>
      {/* cursor ke saath chalne wali roshni */}
      <div aria-hidden className="pointer-events-none fixed inset-0 hidden lg:block"
        style={{ background: 'radial-gradient(420px circle at var(--x,70%) var(--y,40%), hsl(var(--primary) / .09), transparent 70%)' }} />
      <aside className="relative hidden flex-col items-center justify-between overflow-hidden border-r border-white/10 p-12 lg:flex"
        style={{ background: 'radial-gradient(circle at 50% 42%, hsl(var(--primary) / .22), transparent 60%)' }}>
        <Link href="/" className="flex items-center gap-2 self-start">
          <img src="/hafash-logo.png" alt="" className="h-14 w-auto" />
          <span className="font-headline text-3xl font-bold italic">Hafash.pk</span>
        </Link>
        <div aria-hidden className="pointer-events-none absolute inset-6">
          {['left-0 top-0 border-l-2 border-t-2', 'right-0 top-0 border-r-2 border-t-2',
            'bottom-0 left-0 border-b-2 border-l-2', 'bottom-0 right-0 border-b-2 border-r-2'].map((c) => (
            <span key={c} className={`absolute h-8 w-8 border-primary/70 ${c}`} />
          ))}
        </div>
        <div className="flex w-full flex-col items-center py-8">
          <div className="flex w-full justify-center drop-shadow-[0_30px_60px_rgba(0,0,0,.7)] transition-transform duration-300 ease-out motion-reduce:!transform-none"
            style={{ transform: 'perspective(900px) rotateY(calc(var(--mx,0) * 18deg)) rotateX(calc(var(--my,0) * -18deg))' }}>
            <Aperture open={open} />
          </div>
          {/* camera readout: aperture ke saath badalta hai */}
          <dl aria-hidden className="mt-8 flex gap-8 rounded-full border border-white/10 bg-black/40 px-7 py-3 text-sm tabular-nums backdrop-blur">
            {[['Aperture', `f/${fStop}`], ['Shutter', '1/250'], ['ISO', '100']].map(([k, v]) => (
              <div key={k} className="flex items-baseline gap-2">
                <dt className="text-white/40">{k}</dt>
                <dd className="min-w-[3rem] font-semibold text-primary">{v}</dd>
              </div>
            ))}
          </dl>
        </div>
        <div className="text-center">
          <p className="font-headline text-4xl font-bold">Aap ki nazar. Aap ka studio.</p>
          <p className="mt-3 text-white/60">Galleries, bookings aur clients, ek hi dashboard mein.</p>
        </div>
      </aside>

      <section className="relative flex min-h-screen items-center justify-center px-5 py-12">
        <div className={`w-full max-w-lg rounded-[2rem] bg-gradient-to-b from-primary/50 via-white/10 to-white/5 p-px shadow-[0_50px_100px_-40px_black] ${failed ? 'shake' : ''}`}
          onAnimationEnd={(e) => e.animationName === 'shake' && setFailed(false)}>
        <div className="rounded-[calc(2rem-1px)] bg-[#14100d]/95 px-6 py-10 backdrop-blur-xl sm:px-11 sm:py-12">
          <Link href="/" className="mb-12 flex items-center gap-2 lg:hidden">
            <img src="/hafash-logo.png" alt="" className="h-12 w-auto" />
            <span className="font-headline text-2xl font-bold italic text-primary">Hafash.pk</span>
          </Link>

          <h1 className="font-headline text-4xl font-bold tracking-tight sm:text-5xl">
            {isReset ? 'Reset password' : 'Welcome back'}
          </h1>
          <p className="mt-3 text-white/60">
            {isReset ? 'Apni email likhein, hum reset link bhej denge.' : 'Apne studio mein login karein.'}
          </p>

          <form onSubmit={handleSubmit} className="mt-10 space-y-5">
            <div>
              <label htmlFor="email" className="mb-2 block text-sm text-white/80">Email address</label>
              <div className="relative">
                <input id="email" type="email" required autoComplete="email" placeholder="name@studio.com"
                  value={email} onChange={(e) => setEmail(e.target.value)} className={input} />
                <Mail className={icon} />
              </div>
            </div>

            {!isReset && (
              <div>
                <div className="mb-2 flex justify-between text-sm">
                  <label htmlFor="password" className="text-white/80">Password</label>
                  <button type="button" onClick={() => setMode('reset')} className="font-medium text-primary hover:underline">
                    Forgot password?
                  </button>
                </div>
                <div className="relative">
                  <input id="password" type={showPassword ? 'text' : 'password'} required autoComplete="current-password"
                    placeholder="Your password" value={password} className={input}
                    onChange={(e) => setPassword(e.target.value)}
                    onKeyUp={(e) => setCapsOn(e.getModifierState('CapsLock'))} />
                  <Lock className={icon} />
                  <button type="button" onClick={() => setShowPassword(!showPassword)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-4 top-1/2 -translate-y-1/2 text-white/40 hover:text-primary">
                    {showPassword ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
                  </button>
                </div>
                {capsOn && <p role="status" className="mt-2 text-sm text-amber-400">Caps Lock on hai.</p>}
                <label className="mt-4 flex cursor-pointer items-center gap-2 text-sm text-white/70">
                  <input type="checkbox" role="switch" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="peer sr-only" />
                  <span aria-hidden className="relative h-6 w-11 rounded-full bg-white/15 transition-colors after:absolute after:left-1 after:top-1 after:h-4 after:w-4 after:rounded-full after:bg-white after:transition-transform peer-checked:bg-primary peer-checked:after:translate-x-5 peer-focus-visible:ring-2 peer-focus-visible:ring-primary" />
                  Mujhe logged in rakhein
                </label>
              </div>
            )}

            <button type="submit" disabled={loading}
              className="group relative flex h-14 w-full items-center justify-center gap-2 overflow-hidden rounded-2xl bg-primary text-base font-bold text-primary-foreground shadow-[0_16px_45px_-15px_hsl(var(--primary))] transition hover:brightness-110 active:scale-[0.98] disabled:opacity-60">
              <span aria-hidden className="shine absolute inset-y-0 left-0 w-1/4 -skew-x-12 bg-white/30 blur-md" />
              {loading && <Loader2 className="h-5 w-5 animate-spin" />}
              {isReset ? (loading ? 'Sending...' : 'Send reset link') : loading ? 'Logging in...' : 'Log in'}
              {!loading && <ArrowRight className="h-5 w-5 transition-transform group-hover:translate-x-1" />}
            </button>
          </form>

          {isReset ? (
            <button type="button" onClick={() => setMode('login')} className="mx-auto mt-8 flex items-center gap-2 text-sm text-white/70 hover:text-white">
              <ArrowLeft className="h-4 w-4" /> Back to login
            </button>
          ) : (
            <p className="mt-8 text-center text-sm text-white/60">
              New to Hafash?{' '}
              <Link href="/signup" className="font-bold text-primary hover:underline">Create an account</Link>
            </p>
          )}
        </div>
        </div>
      </section>
    </main>
  );
}