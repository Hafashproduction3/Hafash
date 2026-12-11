"use client";

/**
 * Poore dashboard ka premium animated background.
 * Place: components/layout/VipBackground.tsx
 * Layout ke root div par `relative isolate` hona chahiye (neeche layout.tsx mein hai).
 */
const CSS = `
@keyframes bg-aurora { 0%,100%{transform:translate3d(0,0,0) scale(1)} 50%{transform:translate3d(50px,-30px,0) scale(1.18)} }
@keyframes bg-dust { 0%{transform:translateY(0) scale(.6);opacity:0} 15%{opacity:.9} 100%{transform:translateY(-110vh) scale(1.2);opacity:0} }
@keyframes bg-beam { to { transform: translateX(-50%) rotate(360deg) } }
@keyframes bg-grid { from{background-position:0 0} to{background-position:0 56px} }
.bg-gridlines {
  background-image: linear-gradient(hsl(var(--primary)/.09) 1px,transparent 1px), linear-gradient(90deg,hsl(var(--primary)/.09) 1px,transparent 1px);
  background-size: 56px 56px;
  -webkit-mask-image: radial-gradient(ellipse 70% 60% at 50% 20%,#000 20%,transparent 75%);
  mask-image: radial-gradient(ellipse 70% 60% at 50% 20%,#000 20%,transparent 75%);
  animation: bg-grid 6s linear infinite;
}
@media (prefers-reduced-motion: reduce) { .bg-gridlines, .bg-dust, .bg-beam, .bg-blob { animation: none !important } }
`;

export function VipBackground() {
  const particles = Array.from({ length: 22 }, (_, i) => ({
    left: `${(i * 37 + 11) % 100}%`,
    size: 2 + ((i * 5) % 4),
    delay: `${-((i * 1.7) % 18)}s`,
    dur: `${14 + ((i * 3) % 12)}s`,
  }));

  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
      <style dangerouslySetInnerHTML={{ __html: CSS }} />
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_90%_55%_at_50%_-10%,hsl(var(--primary)/0.22),transparent_60%),radial-gradient(ellipse_60%_40%_at_100%_100%,hsl(var(--primary)/0.10),transparent_60%),linear-gradient(180deg,#14110a_0%,#0b0a08_55%,#070706_100%)]" />
      <div className="bg-gridlines absolute inset-0" />
      <div className="bg-beam absolute left-1/2 top-[-30%] h-[160vmax] w-[160vmax] opacity-[0.07]"
        style={{ background: 'conic-gradient(from 0deg, transparent 0 70%, hsl(var(--primary)) 85%, transparent 100%)', animation: 'bg-beam 60s linear infinite', transform: 'translateX(-50%)' }} />
      <div className="bg-blob absolute -top-32 left-[8%] h-[32rem] w-[32rem] rounded-full bg-primary/20 blur-[130px]" style={{ animation: 'bg-aurora 14s ease-in-out infinite' }} />
      <div className="bg-blob absolute top-[35%] -right-32 h-[30rem] w-[30rem] rounded-full bg-amber-600/15 blur-[130px]" style={{ animation: 'bg-aurora 18s ease-in-out infinite reverse' }} />
      <div className="bg-blob absolute -bottom-32 left-[30%] h-[28rem] w-[28rem] rounded-full bg-primary/10 blur-[130px]" style={{ animation: 'bg-aurora 22s ease-in-out infinite' }} />
      {particles.map((p, i) => (
        <span key={i} className="bg-dust absolute bottom-[-10px] rounded-full bg-primary"
          style={{ left: p.left, width: p.size, height: p.size, boxShadow: '0 0 10px 2px hsl(var(--primary)/.6)', animation: `bg-dust ${p.dur} linear infinite`, animationDelay: p.delay }} />
      ))}
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_55%,rgba(0,0,0,0.55)_100%)]" />
    </div>
  );
}