"use client";

import { useState, useEffect, useMemo, useRef } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { createUserWithEmailAndPassword, updateProfile, sendEmailVerification } from 'firebase/auth';
import { doc, setDoc, collection, query, where, getDocs, limit, serverTimestamp } from 'firebase/firestore';
import {
  Lock, Mail, Briefcase, User as UserIcon, Phone, Loader2, CheckCircle2,
  Eye, EyeOff, MapPin, Instagram, Sparkles, Globe, Camera, Home, ArrowLeft, ArrowRight,
} from 'lucide-react';
import { useAuth, useUser, useFirestore } from '@/firebase';
import { getFirebaseErrorMessage } from '@/lib/firebase-errors';
import { useToast } from '@/hooks/use-toast';
import { HafashLoader } from '@/components/ui/hafash-loader';
import { generateSubdomain, validateSubdomain } from '@/lib/subdomain';
import { cn } from '@/lib/utils';

type UserRole = 'photographer' | 'location-owner';

const TERMS_VERSION = 'v1';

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

function Field({ label, icon: Icon, hint, ...props }: React.ComponentProps<'input'> & { label: string; icon: React.ElementType; hint?: string }) {
  return (
    <label className="block">
      <span className="mb-2 block text-sm text-white/80">{label}</span>
      <span className="relative block">
        <input {...props} className="peer h-[52px] w-full rounded-2xl border border-white/10 bg-white/[0.04] pl-12 pr-4 text-white outline-none transition placeholder:text-white/30 focus:border-primary focus:ring-4 focus:ring-primary/15" />
        <Icon className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-white/40 peer-focus:text-primary" />
      </span>
      {hint && <span className="mt-1.5 block text-xs text-white/40">{hint}</span>}
    </label>
  );
}

export default function SignupPage() {
  const [step, setStep] = useState<1 | 2>(1);
  const [loading, setLoading] = useState(false);
  const [role, setRole] = useState<UserRole>('photographer');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [whatsappNumber, setWhatsappNumber] = useState('');
  const [city, setCity] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [studioName, setStudioName] = useState('');
  const [tagline, setTagline] = useState('');
  const [instagramLink, setInstagramLink] = useState('');
  const [subdomainAvailable, setSubdomainAvailable] = useState<boolean | null>(null);
  const [checkingSubdomain, setCheckingSubdomain] = useState(false);
  const [referralCode, setReferralCode] = useState<string | null>(null);

  const filled = [fullName, whatsappNumber, email, password, confirmPassword, studioName].filter(Boolean).length;
  const open = useSmooth(30 + filled * 17);

  const auth = useAuth();
  const firestore = useFirestore();
  const { user, loading: authLoading } = useUser();
  const router = useRouter();
  const { toast } = useToast();

  useEffect(() => {
    const ref = new URLSearchParams(window.location.search).get('ref');
    if (ref) {
      setReferralCode(ref);
      localStorage.setItem('hafash_referred_by', ref);
    }
  }, []);

  const suggestedSubdomain = useMemo(
    () => (role === 'photographer' ? generateSubdomain(studioName) : ''),
    [studioName, role]
  );

  // publicProfiles mein check, kyun ke users collection private hai
  const isSubdomainFree = async (value: string) => {
    const snap = await getDocs(
      query(collection(firestore!, 'publicProfiles'), where('subdomain', '==', value), limit(1))
    );
    return snap.empty;
  };

  useEffect(() => {
    setSubdomainAvailable(null);
    setCheckingSubdomain(false);
    if (role !== 'photographer' || !suggestedSubdomain || suggestedSubdomain.length < 3 || !firestore) return;

    let cancelled = false;
    const timer = setTimeout(async () => {
      setCheckingSubdomain(true);
      try {
        const free = validateSubdomain(suggestedSubdomain).valid && (await isSubdomainFree(suggestedSubdomain));
        if (!cancelled) setSubdomainAvailable(free);
      } catch {
        if (!cancelled) setSubdomainAvailable(null);
      } finally {
        if (!cancelled) setCheckingSubdomain(false);
      }
    }, 500);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [suggestedSubdomain, firestore, role]);

  useEffect(() => {
    if (!authLoading && user) router.push(user.emailVerified ? '/dashboard' : '/verify-email');
  }, [user, authLoading, router]);

  const showError = (title: string, description: string) =>
    toast({ variant: 'destructive', title, description });

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (loading) return;

    const isStudio = role === 'photographer';
    const normalizedWhatsApp = whatsappNumber.replace(/\s+/g, '');

    if (!auth || !firestore) return showError('Configuration Error', 'Firebase services are not initialized.');
    if (!termsAccepted) return showError('Terms Acceptance Required', 'Account banane se pehle Terms & Conditions accept karein.');
    if (password !== confirmPassword) return showError('Validation Error', 'Passwords do not match.');
    if (!/^03\d{9}$/.test(normalizedWhatsApp)) return showError('Invalid WhatsApp', 'Valid Pakistani WhatsApp number enter karein (e.g., 03001234567).');
    if (!fullName.trim()) return showError('Name Required', 'Apna poora naam likhein.');
    if (isStudio) {
      if (!studioName.trim()) return showError('Studio Name Required', 'Studio ka naam likhein.');
      if (!suggestedSubdomain || suggestedSubdomain.length < 3 || !validateSubdomain(suggestedSubdomain).valid) {
        return showError('Invalid Studio Name', 'Studio name se valid subdomain nahi ban sakta. Kam az kam 3 valid characters enter karein.');
      }
      if (subdomainAvailable === false) return showError('Studio URL Unavailable', 'Doosra studio name choose karein.');
    }

    setLoading(true);
    try {
      const { user: newUser } = await createUserWithEmailAndPassword(auth, email.trim(), password);
      await updateProfile(newUser, { displayName: isStudio ? studioName.trim() : fullName.trim() });

      const now = new Date().toISOString();
      const common = {
        userId: newUser.uid,
        whatsappNumber: normalizedWhatsApp,
        email: newUser.email ?? email.trim(),
        city: city.trim(),
        subscriptionStatus: 'inactive',
        updatedAt: now,
        termsAccepted: true,
        termsVersion: TERMS_VERSION,
        termsAcceptedAt: serverTimestamp(),
        termsPage: '/terms',
      };

      if (isStudio) {
        let finalSubdomain = suggestedSubdomain;
        let counter = 1;
        while (counter < 100 && !(await isSubdomainFree(finalSubdomain))) {
          counter++;
          finalSubdomain = `${suggestedSubdomain}${counter}`;
        }
        if (counter >= 100) throw new Error('Studio URL reserve nahi ho saka. Please try another studio name.');

        const shared = {
          userId: newUser.uid,
          studioName: studioName.trim(),
          photographerName: fullName.trim(),
          whatsappNumber: normalizedWhatsApp,
          city: city.trim(),
          tagline: tagline.trim(),
          instagramLink: instagramLink.trim(),
          subdomain: finalSubdomain,
          planId: 'starter',
          theme: 'mixed',
          updatedAt: now,
        };

        await setDoc(doc(firestore, 'users', newUser.uid), {
          ...common,
          ...shared,
          role: 'photographer',
          subdomainReservedAt: now,
          referralCode: newUser.uid.substring(0, 8).toUpperCase(),
          referredBy: referralCode || localStorage.getItem('hafash_referred_by') || null,
          referralEarnings: 0,
          referralCount: 0,
        });

        await setDoc(doc(firestore, 'publicProfiles', newUser.uid), {
          ...shared,
          facebookLink: '', youtubeLink: '', tiktokLink: '',
          studioLogo: '', studioBanner: '', photographerPhoto: '',
          aboutBio: '', videoUrl: '',
          services: [], packages: [],
          stats: { years: 0, clients: 0, appreciations: 0 },
        });
      } else {
        await setDoc(doc(firestore, 'users', newUser.uid), {
          ...common,
          role: 'location-owner',
          fullName: fullName.trim(),
          verification: { status: 'unverified', verifiedAt: null, verifiedBy: null },
        });
      }

      try {
        await sendEmailVerification(newUser);
        toast({
          title: isStudio ? 'Studio Created!' : 'Account Created!',
          description: 'Verification email bhej di gayi hai.',
        });
      } catch {
        showError('Verification Delayed', 'Account create ho gaya, lekin verification email nahi ja saki. Dobara koshish karein.');
      }

      localStorage.removeItem('hafash_referred_by');
      router.push('/verify-email');
    } catch (error: unknown) {
      const { title, description } = getFirebaseErrorMessage(error);
      showError(title, description);
    } finally {
      setLoading(false);
    }
  };

  if (authLoading) return <HafashLoader text="Initializing Your Environment..." />;

  const isStudio = role === 'photographer';
  const required = [fullName, whatsappNumber, email, password, confirmPassword, termsAccepted, ...(isStudio ? [studioName] : [])];
  const progress = required.filter(Boolean).length / required.length;
  const strength = [password.length >= 6, password.length >= 10, /\d/.test(password), /[^A-Za-z0-9]/.test(password)].filter(Boolean).length;

  const onFormSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    if (step === 2) return handleSubmit(e);
    e.preventDefault();
    if (!/^03\d{9}$/.test(whatsappNumber.replace(/\s+/g, ''))) {
      return showError('Invalid WhatsApp', 'Valid Pakistani number likhein (e.g., 03001234567).');
    }
    if (isStudio && (checkingSubdomain || subdomainAvailable === false || suggestedSubdomain.length < 3 || !validateSubdomain(suggestedSubdomain).valid)) {
      return showError('Studio URL', 'Aisa studio name likhein jis ka URL available ho.');
    }
    setStep(2);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <main className="min-h-screen text-white lg:flex" style={{ background: '#0e0b09' }}>
      <style>{css}</style>

      <aside className="sticky top-0 hidden h-screen w-1/2 shrink-0 flex-col items-center gap-5 self-start overflow-y-auto border-r border-white/10 p-8 lg:flex"
        style={{ background: 'radial-gradient(circle at 50% 35%, hsl(var(--primary) / .22), transparent 60%)' }}>
        <Link href="/" className="flex items-center gap-2 self-start">
          <img src="/hafash-logo.png" alt="" className="h-12 w-auto" />
          <span className="font-headline text-3xl font-bold italic">Hafash.pk</span>
        </Link>
        {/* form bharne ke saath lens khulta hai */}
        <div className="my-auto shrink-0" style={{ width: 'min(260px, 28vh)' }}>
          <Aperture open={open} />
        </div>
        {/* live preview */}
        <div className="w-full max-w-md rounded-3xl border border-white/10 bg-black/40 p-6 backdrop-blur">
          <div className="flex items-center gap-4">
            <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-primary font-headline text-2xl font-bold text-primary-foreground">
              {((isStudio ? studioName : fullName).trim()[0] || 'H').toUpperCase()}
            </span>
            <div className="min-w-0">
              <p className="truncate font-headline text-xl font-bold">
                {(isStudio ? studioName : fullName) || (isStudio ? 'Aap ka studio' : 'Aap ka naam')}
              </p>
              <p className="truncate text-sm text-white/60">
                {(isStudio ? tagline : '') || city || (isStudio ? 'Aap ki tagline yahan' : 'Location owner')}
              </p>
            </div>
          </div>
          {isStudio && (
            <p className="mt-4 truncate rounded-full bg-white/5 px-4 py-2 text-sm text-primary">
              {suggestedSubdomain || 'yourstudio'}.hafash.pk
            </p>
          )}
          {(whatsappNumber || (isStudio && instagramLink)) && (
            <div className="mt-3 space-y-1 text-sm text-white/60">
              {whatsappNumber && <p className="flex items-center gap-2"><Phone className="h-4 w-4" />{whatsappNumber}</p>}
              {isStudio && instagramLink && <p className="flex items-center gap-2 truncate"><Instagram className="h-4 w-4" />{instagramLink}</p>}
            </div>
          )}
          <p className="mt-5 mb-2 text-xs text-white/50">Profile {Math.round(progress * 100)}% complete</p>
          <div className="h-1 overflow-hidden rounded-full bg-white/10">
            <div className="h-full bg-primary transition-all duration-500" style={{ width: `${progress * 100}%` }} />
          </div>
        </div>
        <ul className="mb-auto grid w-full max-w-md grid-cols-2 gap-x-4 gap-y-2 text-sm text-white/60">
          {(isStudio
            ? ['Client photo galleries', 'Bookings management', 'Find My Photos', 'Apna studio URL']
            : ['Venue listing', 'Booking requests', 'Photographers se chat', 'Location dashboard']
          ).map((item) => (
            <li key={item} className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-primary" />{item}
            </li>
          ))}
        </ul>
      </aside>

      <section className="flex min-h-screen min-w-0 flex-1 items-center justify-center px-4 py-10 sm:px-8">
        <div className="w-full max-w-xl rounded-3xl border border-white/10 shadow-2xl" style={{ background: '#14100d' }}>
          <div className="px-6 py-9 sm:px-10">
            <Link href="/" className="mb-8 flex items-center gap-2 lg:hidden">
              <img src="/hafash-logo.png" alt="" className="h-11 w-auto" />
              <span className="font-headline text-2xl font-bold italic text-primary">Hafash.pk</span>
            </Link>
            <h1 className="font-headline text-4xl font-bold tracking-tight">
              {step === 1 ? 'Create your account' : 'Secure your account'}
            </h1>
            <p className="mt-2 text-white/60">Step {step} of 2: {step === 1 ? 'aap ki pehchan' : 'login details'}</p>
            <div className="mt-5 grid grid-cols-2 gap-2">
              <span className="h-1 rounded-full bg-primary" />
              <span className={cn('h-1 rounded-full transition-colors', step === 2 ? 'bg-primary' : 'bg-white/10')} />
            </div>

            <form onSubmit={onFormSubmit} className="mt-8 space-y-5">
              {step === 1 ? (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    {([['photographer', 'Photographer', 'Galleries aur bookings', Camera],
                       ['location-owner', 'Location owner', 'Villa ya venue list karein', Home]] as const).map(([value, name, hint, Icon]) => (
                      <button key={value} type="button" aria-pressed={role === value} onClick={() => setRole(value)}
                        className={cn('relative rounded-2xl border p-4 text-left transition',
                          role === value ? 'border-primary bg-primary/10' : 'border-white/10 hover:border-white/30')}>
                        {role === value && <CheckCircle2 className="absolute right-3 top-3 h-5 w-5 text-primary" />}
                        <Icon className="mb-3 h-6 w-6 text-primary" />
                        <span className="block font-headline font-bold">{name}</span>
                        <span className="block text-xs text-white/50">{hint}</span>
                      </button>
                    ))}
                  </div>
                  {isStudio && (
                    <div>
                      <Field label="Studio name" icon={Briefcase} required placeholder="Ahmed Wedding Photography" hint="Isi naam se aap ka studio URL banega."
                        value={studioName} onChange={(e) => setStudioName(e.target.value)} />
                      {studioName.length >= 3 && (
                        <p aria-live="polite" className="mt-2 flex items-center gap-2 text-sm text-white/60">
                          {checkingSubdomain && <Loader2 className="h-4 w-4 animate-spin" />}
                          <span className="min-w-0 truncate">{suggestedSubdomain}.hafash.pk</span>
                          {!checkingSubdomain && subdomainAvailable === true && <span className="text-green-400">Available</span>}
                          {!checkingSubdomain && subdomainAvailable === false && <span className="text-amber-400">Taken / invalid</span>}
                        </p>
                      )}
                    </div>
                  )}
                  <Field label={isStudio ? 'Photographer name' : 'Full name'} icon={UserIcon} required autoComplete="name"
                    placeholder="Aap ka poora naam" value={fullName} onChange={(e) => setFullName(e.target.value)} />
                  <div className="grid gap-5 sm:grid-cols-2">
                    <Field label="WhatsApp" icon={Phone} type="tel" required placeholder="03001234567" hint="11 digits, 03 se shuru." inputMode="numeric" maxLength={11}
                      value={whatsappNumber} onChange={(e) => setWhatsappNumber(e.target.value)} />
                    <Field label="City (optional)" icon={MapPin} placeholder="Karachi"
                      value={city} onChange={(e) => setCity(e.target.value)} />
                  </div>
                </>
              ) : (
                <>
                  {isStudio && (
                    <div className="grid gap-5 sm:grid-cols-2">
                      <Field label="Tagline (optional)" icon={Sparkles} maxLength={80} placeholder="Wedding stories"
                        value={tagline} onChange={(e) => setTagline(e.target.value)} />
                      <Field label="Instagram (optional)" icon={Instagram} placeholder="@ahmedwedding"
                        value={instagramLink} onChange={(e) => setInstagramLink(e.target.value)} />
                    </div>
                  )}
                  <Field label="Email address" icon={Mail} type="email" required autoComplete="email"
                    placeholder="name@studio.com" hint="Verification link isi email par aayega." value={email} onChange={(e) => setEmail(e.target.value)} />
                  <div className="grid gap-5 sm:grid-cols-2">
                    <Field label="Password" icon={Lock} type={showPassword ? 'text' : 'password'} required minLength={6}
                      autoComplete="new-password" placeholder="Kam az kam 6" value={password}
                      onChange={(e) => setPassword(e.target.value)} />
                    <Field label="Confirm password" icon={Lock} type={showPassword ? 'text' : 'password'} required minLength={6}
                      autoComplete="new-password" placeholder="Dobara likhein" value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)} />
                  </div>
                  <div className="flex items-center gap-1.5">
                    {[1, 2, 3, 4].map((n) => (
                      <span key={n} className={cn('h-1.5 flex-1 rounded-full', n <= strength ? 'bg-primary' : 'bg-white/10')} />
                    ))}
                    <button type="button" onClick={() => setShowPassword(!showPassword)}
                      className="ml-3 flex items-center gap-1.5 text-xs text-white/60 hover:text-primary">
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      {showPassword ? 'Hide' : 'Show'}
                    </button>
                  </div>
                  {confirmPassword && (
                    <p className={cn('text-sm', password === confirmPassword ? 'text-green-400' : 'text-amber-400')}>
                      {password === confirmPassword ? 'Passwords match' : 'Passwords abhi match nahi hue'}
                    </p>
                  )}
                  <label className="flex cursor-pointer items-start gap-3 text-sm leading-6 text-white/70">
                    <input type="checkbox" required checked={termsAccepted} disabled={loading}
                      onChange={(e) => setTermsAccepted(e.target.checked)} className="mt-1 h-4 w-4 shrink-0 accent-primary" />
                    <span>
                      I have read and agree to the Hafash.pk{' '}
                      <Link href="/terms" target="_blank" rel="noopener noreferrer" className="font-bold text-primary underline">Terms &amp; Conditions</Link>.
                    </span>
                  </label>
                </>
              )}

              <div className="flex gap-3 pt-2">
                {step === 2 && (
                  <button type="button" onClick={() => setStep(1)} disabled={loading} aria-label="Back"
                    className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl border border-white/15 hover:border-white/40">
                    <ArrowLeft className="h-5 w-5" />
                  </button>
                )}
                <button type="submit" disabled={loading}
                  className="relative flex h-14 flex-1 items-center justify-center gap-2 overflow-hidden rounded-2xl bg-primary font-bold text-primary-foreground shadow-[0_16px_45px_-15px_hsl(var(--primary))] transition hover:brightness-110 active:scale-[0.98] disabled:opacity-60">
                  <span aria-hidden className="shine absolute inset-y-0 left-0 w-1/4 -skew-x-12 bg-white/30 blur-md" />
                  {loading && <Loader2 className="h-5 w-5 animate-spin" />}
                  {step === 1 ? 'Continue' : loading ? 'Creating account...' : isStudio ? 'Create my studio' : 'Create my account'}
                  {!loading && <ArrowRight className="h-5 w-5" />}
                </button>
              </div>
            </form>

            <p className="mt-8 text-center text-sm text-white/60">
              Already have an account?{' '}
              <Link href="/login" className="font-bold text-primary hover:underline">Log in</Link>
            </p>
          </div>
        </div>
      </section>
    </main>
  );
}